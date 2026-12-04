export interface ReportJobConfig {
  id: string;
  label: string;
  url: string;
  urlPart: string;
  targetFilename: string;
}

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  step: string;
  message: string;
}

export type CellPrimitive = string | number | boolean | null;

export interface ParsedSheet {
  name: string;
  rowCount: number;
  columnCount: number;
  columns: string[];
  rows: Record<string, CellPrimitive>[];
}

export interface ParsedReportResult {
  jobId: string;
  label: string;
  targetFilename: string;
  savedPath: string;
  fileSizeBytes: number;
  downloadedAt: string;
  sheets: ParsedSheet[];
  downloadUrl: string;
}

export type RunStatus = 'idle' | 'running' | 'completed' | 'failed';

export interface RunSessionState {
  sessionId: string;
  status: RunStatus;
  logs: LogEntry[];
  report: ParsedReportResult | null;
  error?: string;
  createdAt: string;
}

export interface HealthInfo {
  ok: boolean;
  hasEnvCredentials: boolean;
  chromiumAvailable: boolean;
  platform: string;
}
