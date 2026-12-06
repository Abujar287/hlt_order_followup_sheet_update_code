import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';
import type {
  CellPrimitive,
  DriveSpreadsheetItem,
  GoogleSheetSyncResult,
  GoogleSheetsStatus,
  GoogleSpreadsheetDetails,
} from '../src/types/metabase.ts';

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive',
];

const SPREADSHEET_ID_REGEX = /^[a-zA-Z0-9-_]{10,128}$/;

interface ServiceAccountJson {
  type?: string;
  project_id?: string;
  private_key?: string;
  client_email?: string;
}

interface LoadedCredentials {
  credentials: ServiceAccountJson;
  source: 'env' | 'file';
}

function loadServiceAccountCredentials(): LoadedCredentials | null {
  const inlineEnv = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineEnv) {
    const parsed = JSON.parse(inlineEnv) as ServiceAccountJson;
    if (parsed.client_email && parsed.private_key) {
      return { credentials: parsed, source: 'env' };
    }
  }

  const candidatePaths: string[] = [];
  const envFile = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (envFile) {
    candidatePaths.push(path.resolve(envFile));
  }
  candidatePaths.push(path.resolve(process.cwd(), 'server', 'credentials', 'service_account.json'));
  if (process.platform === 'win32') {
    candidatePaths.push('C:\\python_code\\service_account.json');
  }

  for (const filePath of candidatePaths) {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as ServiceAccountJson;
      if (parsed.client_email && parsed.private_key) {
        return {
          credentials: parsed,
          source: envFile && path.resolve(envFile) === filePath ? 'env' : 'file',
        };
      }
    }
  }

  return null;
}

function getGoogleClients() {
  const loaded = loadServiceAccountCredentials();
  if (!loaded) {
    throw new Error(
      'Google Service Account credentials not found. Set GOOGLE_SERVICE_ACCOUNT_JSON or place service_account.json in server/credentials/.'
    );
  }

  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: loaded.credentials.client_email,
      private_key: loaded.credentials.private_key,
    },
    projectId: loaded.credentials.project_id,
    scopes: GOOGLE_SCOPES,
  });

  return {
    auth,
    loaded,
    sheets: google.sheets({ version: 'v4', auth }),
    drive: google.drive({ version: 'v3', auth }),
  };
}

export function extractSpreadsheetId(rawInput: string): string {
  const trimmed = rawInput.trim();
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const candidate = urlMatch ? urlMatch[1] : trimmed;
  if (!SPREADSHEET_ID_REGEX.test(candidate)) {
    throw new Error('Invalid Google Spreadsheet ID or URL.');
  }
  return candidate;
}

function formatA1SheetName(tabName: string): string {
  const clean = tabName.trim();
  if (!clean || clean.length > 100) {
    throw new Error('Worksheet tab name must be between 1 and 100 characters.');
  }
  return `'${clean.replace(/'/g, "''")}'`;
}

export async function getServiceAccountStatus(): Promise<GoogleSheetsStatus> {
  try {
    const loaded = loadServiceAccountCredentials();
    if (!loaded) {
      return {
        connected: false,
        clientEmail: null,
        projectId: null,
        source: 'none',
        error: 'Service account credentials not configured.',
      };
    }

    const { auth } = getGoogleClients();
    await auth.getAccessToken();

    return {
      connected: true,
      clientEmail: loaded.credentials.client_email ?? null,
      projectId: loaded.credentials.project_id ?? null,
      source: loaded.source,
    };
  } catch (err) {
    const loaded = (() => {
      try {
        return loadServiceAccountCredentials();
      } catch {
        return null;
      }
    })();
    return {
      connected: false,
      clientEmail: loaded?.credentials.client_email ?? null,
      projectId: loaded?.credentials.project_id ?? null,
      source: loaded?.source ?? 'none',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listDriveSpreadsheets(): Promise<DriveSpreadsheetItem[]> {
  const { drive } = getGoogleClients();
  const response = await drive.files.list({
    q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
    fields: 'files(id, name, modifiedTime, webViewLink)',
    orderBy: 'modifiedTime desc',
    pageSize: 50,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  const files = response.data.files ?? [];
  return files
    .filter((file): file is { id: string; name: string; modifiedTime?: string | null; webViewLink?: string | null } =>
      Boolean(file.id && file.name)
    )
    .map((file) => ({
      id: file.id,
      name: file.name,
      modifiedTime: file.modifiedTime ?? null,
      webViewLink: file.webViewLink ?? `https://docs.google.com/spreadsheets/d/${file.id}/edit`,
    }));
}

export async function getSpreadsheetDetails(rawSpreadsheetId: string): Promise<GoogleSpreadsheetDetails> {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  const { sheets } = getGoogleClients();
  const response = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title,gridProperties)',
  });

  const data = response.data;
  const tabs = (data.sheets ?? []).map((sheet) => ({
    sheetId: sheet.properties?.sheetId ?? 0,
    title: sheet.properties?.title ?? 'Sheet1',
    rowCount: sheet.properties?.gridProperties?.rowCount ?? 0,
    columnCount: sheet.properties?.gridProperties?.columnCount ?? 0,
  }));

  return {
    spreadsheetId: data.spreadsheetId ?? spreadsheetId,
    title: data.properties?.title ?? 'Untitled Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    tabs,
  };
}

export async function getSheetTabPreview(
  rawSpreadsheetId: string,
  tabName: string,
  maxRows = 25
): Promise<{ columns: string[]; rows: string[][] }> {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  const quotedTab = formatA1SheetName(tabName);
  const { sheets } = getGoogleClients();

  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${quotedTab}!A1:ZZ${Math.max(2, Math.min(maxRows + 1, 100))}`,
  });

  const values = (response.data.values ?? []) as string[][];
  if (values.length === 0) {
    return { columns: [], rows: [] };
  }

  const columns = values[0].map((col, idx) =>
    String(col ?? '').trim() || `Column ${idx + 1}`
  );
  const rows = values.slice(1).map((row) =>
    columns.map((_, idx) => (row[idx] !== undefined && row[idx] !== null ? String(row[idx]) : ''))
  );

  return { columns, rows };
}

export interface SyncRowsInput {
  spreadsheetId: string;
  tabName: string;
  columns: string[];
  rows: Record<string, CellPrimitive>[];
  mode: 'replace' | 'append';
}

export async function syncRowsToGoogleSheet(input: SyncRowsInput): Promise<GoogleSheetSyncResult> {
  const spreadsheetId = extractSpreadsheetId(input.spreadsheetId);
  const quotedTab = formatA1SheetName(input.tabName);
  const { sheets } = getGoogleClients();

  if (!Array.isArray(input.columns) || input.columns.length === 0) {
    throw new Error('At least one column is required to update Google Sheets.');
  }
  if (!Array.isArray(input.rows)) {
    throw new Error('Rows payload must be an array.');
  }

  const serializeCell = (val: CellPrimitive | undefined): string | number | boolean => {
    if (val === null || val === undefined) return '';
    return val;
  };

  const dataMatrix = input.rows.map((row) =>
    input.columns.map((col) => serializeCell(row[col]))
  );

  if (input.mode === 'replace') {
    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: quotedTab,
    });

    const values = [input.columns, ...dataMatrix];
    const updateRes = await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${quotedTab}!A1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values },
    });

    return {
      spreadsheetId,
      tabName: input.tabName,
      mode: 'replace',
      writtenRows: dataMatrix.length,
      updatedRange: updateRes.data.updatedRange ?? `${quotedTab}!A1`,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    };
  }

  const headerCheck = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${quotedTab}!1:1`,
  });
  const hasExistingHeader = Boolean(
    headerCheck.data.values &&
      headerCheck.data.values.length > 0 &&
      headerCheck.data.values[0].some((cell) => String(cell ?? '').trim() !== '')
  );

  const valuesToAppend = hasExistingHeader ? dataMatrix : [input.columns, ...dataMatrix];
  if (valuesToAppend.length === 0) {
    return {
      spreadsheetId,
      tabName: input.tabName,
      mode: 'append',
      writtenRows: 0,
      updatedRange: `${quotedTab}!A1`,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    };
  }

  const appendRes = await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${quotedTab}!A1`,
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: valuesToAppend },
  });

  return {
    spreadsheetId,
    tabName: input.tabName,
    mode: 'append',
    writtenRows: dataMatrix.length,
    updatedRange: appendRes.data.updates?.updatedRange ?? `${quotedTab}!A1`,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}
