import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type {
  CellPrimitive,
  LogEntry,
  ParsedReportResult,
  RunSessionState,
} from './src/types/metabase.ts';
import { buildChromeExtensionZip } from './server/chromeExtension.ts';
import {
  extractSpreadsheetId,
  getServiceAccountStatus,
  getSheetTabPreview,
  getSpreadsheetDetails,
  listDriveSpreadsheets,
  syncRowsToGoogleSheet,
} from './server/googleSheets.ts';
import {
  createSessionWorkspaceDir,
  findChromiumExecutable,
  runSingleMetabaseDownload,
} from './server/metabaseRunner.ts';
import {
  isValidUuidV4,
  resolveInsideDirectory,
  sanitizeXlsxFilename,
} from './server/security.ts';
import { parseXlsxBuffer } from './server/xlsxParser.ts';

dotenv.config();

interface InternalSession {
  state: RunSessionState;
  sessionDir: string;
  lastTouchedMs: number;
  clients: Set<Response>;
}

const sessions = new Map<string, InternalSession>();
const SESSION_TTL_MS = 30 * 60 * 1000;

function emitSseEvent(session: InternalSession, eventName: string, payload: unknown): void {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of session.clients) {
    try {
      res.write(data);
    } catch {
      session.clients.delete(res);
    }
  }
}

function appendLog(session: InternalSession, entry: LogEntry): void {
  session.lastTouchedMs = Date.now();
  session.state.logs.push(entry);
  emitSseEvent(session, 'log', entry);
}

function cleanupSession(sessionId: string): boolean {
  const session = sessions.get(sessionId);
  if (!session) return false;
  for (const client of session.clients) {
    try {
      client.end();
    } catch {
      // Ignore
    }
  }
  session.clients.clear();
  if (session.sessionDir && fs.existsSync(session.sessionDir)) {
    fs.rmSync(session.sessionDir, { recursive: true, force: true });
  }
  sessions.delete(sessionId);
  return true;
}

setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [id, session] of sessions.entries()) {
    if (session.state.status !== 'running' && session.lastTouchedMs < cutoff) {
      cleanupSession(id);
    }
  }
}, 5 * 60 * 1000).unref();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.use((req: Request, res: Response, next) => {
    if (req.path.toLowerCase().includes('service_account') && req.path.toLowerCase().endsWith('.json')) {
      res.status(404).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      hasEnvCredentials: Boolean(
        process.env.METABASE_USERNAME?.trim() && process.env.METABASE_PASSWORD?.trim()
      ),
      chromiumAvailable: Boolean(findChromiumExecutable()),
      platform: os.platform(),
    });
  });

  app.get('/api/extension/download', (_req: Request, res: Response) => {
    const zipBuffer = buildChromeExtensionZip();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="metabase-sheetflow-extension.zip"'
    );
    res.send(zipBuffer);
  });

  app.post('/api/xlsx/parse', upload.single('file'), async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select an .xlsx file to upload.' });
        return;
      }
      const safeName = sanitizeXlsxFilename(file.originalname || 'report.xlsx');
      if (!file.originalname.toLowerCase().endsWith('.xlsx')) {
        res.status(400).json({ error: 'Only .xlsx files are supported.' });
        return;
      }

      const sheets = await parseXlsxBuffer(file.buffer);
      const report: ParsedReportResult = {
        jobId: `upload-${crypto.randomUUID().slice(0, 8)}`,
        label: safeName,
        targetFilename: safeName,
        savedPath: `Uploaded (${safeName})`,
        fileSizeBytes: file.size,
        downloadedAt: new Date().toISOString(),
        sheets,
        downloadUrl: '',
      };
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to parse .xlsx file.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/sheets/status', async (_req: Request, res: Response) => {
    const status = await getServiceAccountStatus();
    res.json(status);
  });

  app.get('/api/sheets/list', async (_req: Request, res: Response) => {
    try {
      const files = await listDriveSpreadsheets();
      res.json({ files });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to list Google Spreadsheets.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/sheets/:spreadsheetId/info', async (req: Request, res: Response) => {
    try {
      const rawId = decodeURIComponent(String(req.params.spreadsheetId ?? ''));
      const details = await getSpreadsheetDetails(rawId);
      res.json(details);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load spreadsheet details.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/sheets/:spreadsheetId/preview', async (req: Request, res: Response) => {
    try {
      const rawId = decodeURIComponent(String(req.params.spreadsheetId ?? ''));
      const tab = String(req.query.tab ?? '');
      if (!tab.trim()) {
        res.status(400).json({ error: 'Worksheet tab name is required.' });
        return;
      }
      const preview = await getSheetTabPreview(rawId, tab);
      res.json(preview);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load worksheet preview.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/sheets/:spreadsheetId/sync', async (req: Request, res: Response) => {
    try {
      const rawId = decodeURIComponent(String(req.params.spreadsheetId ?? ''));
      const spreadsheetId = extractSpreadsheetId(rawId);
      const body = req.body as {
        tabName?: unknown;
        columns?: unknown;
        rows?: unknown;
        mode?: unknown;
      };

      const tabName = typeof body.tabName === 'string' ? body.tabName.trim() : '';
      if (!tabName) {
        res.status(400).json({ error: 'Target worksheet tab is required.' });
        return;
      }
      if (!Array.isArray(body.columns) || !body.columns.every((c) => typeof c === 'string')) {
        res.status(400).json({ error: 'Invalid columns payload.' });
        return;
      }
      if (!Array.isArray(body.rows)) {
        res.status(400).json({ error: 'Invalid rows payload.' });
        return;
      }

      const mode = body.mode === 'append' ? 'append' : 'replace';
      const result = await syncRowsToGoogleSheet({
        spreadsheetId,
        tabName,
        columns: body.columns,
        rows: body.rows as Record<string, CellPrimitive>[],
        mode,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update Google Sheet.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/runs', async (req: Request, res: Response) => {
    const body = req.body as {
      loginUrl?: string;
      reportUrl?: string;
      downloadPath?: string;
      username?: string;
      password?: string;
      useEnvCredentials?: boolean;
      headless?: boolean;
    };

    const loginUrl = typeof body.loginUrl === 'string' ? body.loginUrl.trim() : '';
    const reportUrl = typeof body.reportUrl === 'string' ? body.reportUrl.trim() : '';
    const downloadPath =
      typeof body.downloadPath === 'string' && body.downloadPath.trim()
        ? body.downloadPath.trim()
        : 'H:\\My Drive\\Python\\Back Office\\website';

    const useEnv = Boolean(body.useEnvCredentials);
    const username = useEnv
      ? (process.env.METABASE_USERNAME ?? '').trim()
      : typeof body.username === 'string'
        ? body.username.trim()
        : '';
    const password = useEnv
      ? (process.env.METABASE_PASSWORD ?? '')
      : typeof body.password === 'string'
        ? body.password
        : '';

    if (!loginUrl) {
      res.status(400).json({ error: '1st Link (Login URL) is required.' });
      return;
    }
    if (!reportUrl) {
      res.status(400).json({ error: '2nd Link (Report URL) is required.' });
      return;
    }
    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const sessionId = crypto.randomUUID();
    const sessionDir = createSessionWorkspaceDir(sessionId);

    const session: InternalSession = {
      state: {
        sessionId,
        status: 'running',
        logs: [],
        report: null,
        createdAt: new Date().toISOString(),
      },
      sessionDir,
      lastTouchedMs: Date.now(),
      clients: new Set(),
    };
    sessions.set(sessionId, session);

    appendLog(session, {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'info',
      step: 'Start',
      message: 'Starting Metabase login & download run...',
    });

    res.status(202).json({ sessionId });

    void (async () => {
      try {
        await runSingleMetabaseDownload(
          {
            sessionId,
            sessionDir,
            loginUrl,
            reportUrl,
            downloadPath,
            username,
            password,
            ...(typeof body.headless === 'boolean' ? { headless: body.headless } : {}),
          },
          {
            onLog: (entry) => appendLog(session, entry),
            onReportParsed: (report: ParsedReportResult) => {
              session.lastTouchedMs = Date.now();
              session.state.report = report;
              emitSseEvent(session, 'report', report);
            },
          }
        );

        session.state.status = 'completed';
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        session.state.status = 'failed';
        session.state.error = errorMessage;
        appendLog(session, {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          level: 'error',
          step: 'Error',
          message: errorMessage,
        });
      } finally {
        session.lastTouchedMs = Date.now();
        emitSseEvent(session, 'status', {
          status: session.state.status,
          error: session.state.error,
        });
      }
    })();
  });

  app.get('/api/runs/:sessionId/events', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId ?? '');
    if (!isValidUuidV4(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID format.' });
      return;
    }
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found or expired.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    session.clients.add(res);
    session.lastTouchedMs = Date.now();
    res.write(`event: snapshot\ndata: ${JSON.stringify(session.state)}\n\n`);

    req.on('close', () => {
      session.clients.delete(res);
    });
  });

  app.get('/api/runs/:sessionId', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId ?? '');
    if (!isValidUuidV4(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID format.' });
      return;
    }
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found or expired.' });
      return;
    }
    session.lastTouchedMs = Date.now();
    res.json(session.state);
  });

  app.get('/api/sessions/:sessionId/download/:filename', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId ?? '');
    const rawFilename = String(req.params.filename ?? '');
    if (!isValidUuidV4(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID format.' });
      return;
    }
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found or expired.' });
      return;
    }

    const safeFilename = sanitizeXlsxFilename(rawFilename);
    const outputDir = resolveInsideDirectory(session.sessionDir, 'output');
    const resolvedFile = resolveInsideDirectory(outputDir, safeFilename);

    if (!fs.existsSync(resolvedFile)) {
      res.status(404).json({ error: 'Downloaded .xlsx file not found.' });
      return;
    }

    session.lastTouchedMs = Date.now();
    res.download(resolvedFile, safeFilename);
  });

  app.delete('/api/sessions/:sessionId', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId ?? '');
    if (!isValidUuidV4(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID format.' });
      return;
    }
    const removed = cleanupSession(sessionId);
    res.json({ ok: true, removed });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*splat', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Metabase SheetFlow server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
