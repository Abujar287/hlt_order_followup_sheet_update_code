import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import type {
  LogEntry,
  ParsedReportResult,
  RunSessionState,
} from './src/types/metabase.ts';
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

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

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

  app.post('/api/runs', async (req: Request, res: Response) => {
    const body = req.body as {
      loginUrl?: string;
      reportUrl?: string;
      downloadPath?: string;
      username?: string;
      password?: string;
      useEnvCredentials?: boolean;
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
