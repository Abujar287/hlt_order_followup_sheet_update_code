import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  RefreshCw,
  Upload,
  AlertCircle,
} from 'lucide-react';
import type {
  DriveSpreadsheetItem,
  GoogleSheetSyncResult,
  GoogleSheetsStatus,
  GoogleSpreadsheetDetails,
  ParsedReportResult,
} from '../types/metabase';

interface GoogleSheetsPanelProps {
  parsedReport: ParsedReportResult | null;
  onReportLoaded: (report: ParsedReportResult) => void;
}

export const GoogleSheetsPanel: React.FC<GoogleSheetsPanelProps> = ({
  parsedReport,
  onReportLoaded,
}) => {
  const [status, setStatus] = useState<GoogleSheetsStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const [spreadsheets, setSpreadsheets] = useState<DriveSpreadsheetItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [selectedSpreadsheetId, setSelectedSpreadsheetId] = useState('');
  const [customSheetInput, setCustomSheetInput] = useState('');

  const [sheetDetails, setSheetDetails] = useState<GoogleSpreadsheetDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [selectedTargetTab, setSelectedTargetTab] = useState('');
  const [selectedSourceSheetIdx, setSelectedSourceSheetIdx] = useState(0);
  const [syncMode, setSyncMode] = useState<'replace' | 'append'>('replace');

  const [uploadingXlsx, setUploadingXlsx] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<GoogleSheetSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [previewData, setPreviewData] = useState<{
    columns: string[];
    rows: string[][];
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const loadSpreadsheetDetails = useCallback(async (idOrUrl: string) => {
    const trimmed = idOrUrl.trim();
    if (!trimmed) return;
    setDetailsLoading(true);
    setError(null);
    setPreviewData(null);
    try {
      const res = await fetch(`/api/sheets/${encodeURIComponent(trimmed)}/info`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load spreadsheet details.');
      }
      const details = data as GoogleSpreadsheetDetails;
      setSheetDetails(details);
      setSelectedSpreadsheetId(details.spreadsheetId);
      setSelectedTargetTab(details.tabs[0]?.title ?? '');
    } catch (err) {
      setSheetDetails(null);
      setError(err instanceof Error ? err.message : 'Failed to load spreadsheet details.');
    } finally {
      setDetailsLoading(false);
    }
  }, []);

  const loadSpreadsheetsList = useCallback(async () => {
    setListLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/sheets/list');
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to list Google Spreadsheets.');
      }
      const files = (data.files ?? []) as DriveSpreadsheetItem[];
      setSpreadsheets(files);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to list Google Spreadsheets.');
    } finally {
      setListLoading(false);
    }
  }, []);

  const checkStatusAndLoad = useCallback(async () => {
    setStatusLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/sheets/status');
      const data = (await res.json()) as GoogleSheetsStatus;
      setStatus(data);
      if (data.connected) {
        await loadSpreadsheetsList();
      } else if (data.error) {
        setError(data.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check Google Sheets status.');
    } finally {
      setStatusLoading(false);
    }
  }, [loadSpreadsheetsList]);

  useEffect(() => {
    void checkStatusAndLoad();
  }, [checkStatusAndLoad]);

  const handleCopyEmail = async () => {
    if (!status?.clientEmail) return;
    try {
      await navigator.clipboard.writeText(status.clientEmail);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleXlsxUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploadingXlsx(true);
    setError(null);
    setSyncResult(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/xlsx/parse', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to parse .xlsx file.');
      }
      setSelectedSourceSheetIdx(0);
      onReportLoaded(data as ParsedReportResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload .xlsx file.');
    } finally {
      setUploadingXlsx(false);
    }
  };

  const handleLoadPreview = async () => {
    if (!sheetDetails || !selectedTargetTab) return;
    setPreviewLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/sheets/${encodeURIComponent(sheetDetails.spreadsheetId)}/preview?tab=${encodeURIComponent(selectedTargetTab)}`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load Google Sheet preview.');
      }
      setPreviewData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to preview Google Sheet tab.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSyncToSheet = async () => {
    if (!sheetDetails || !selectedTargetTab || !parsedReport) return;
    const sourceSheet = parsedReport.sheets[selectedSourceSheetIdx] ?? parsedReport.sheets[0];
    if (!sourceSheet || sourceSheet.columns.length === 0) {
      setError('Selected .xlsx sheet has no columns to sync.');
      return;
    }

    setSyncing(true);
    setError(null);
    setSyncResult(null);

    try {
      const res = await fetch(
        `/api/sheets/${encodeURIComponent(sheetDetails.spreadsheetId)}/sync`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tabName: selectedTargetTab,
            columns: sourceSheet.columns,
            rows: sourceSheet.rows,
            mode: syncMode,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update Google Sheet.');
      }
      setSyncResult(data as GoogleSheetSyncResult);
      setPreviewData(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Google Sheet.');
    } finally {
      setSyncing(false);
    }
  };

  const sourceSheets = parsedReport?.sheets ?? [];
  const activeSourceSheet = sourceSheets[selectedSourceSheetIdx] ?? sourceSheets[0];

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
        <div className="flex items-center gap-2.5">
          <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
          <h2 className="text-base font-semibold text-slate-100">
            Google Sheets &amp; Drive Sync
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {statusLoading ? (
            <span className="text-xs text-slate-400">Checking service account...</span>
          ) : status?.connected ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Service Account Connected</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400">
              <AlertCircle className="w-3.5 h-3.5" />
              <span>Not Connected</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => void checkStatusAndLoad()}
            disabled={statusLoading || listLoading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${listLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {status?.clientEmail && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-slate-400">Service Account:</span>
            <span className="font-mono text-slate-200 truncate">{status.clientEmail}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyEmail()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors cursor-pointer shrink-0"
          >
            {copiedEmail ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy Email</span>
              </>
            )}
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg border border-rose-800/70 bg-rose-950/40 text-xs text-rose-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{error}</span>
        </div>
      )}

      {/* Spreadsheet selection */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label
            htmlFor="google-sheet-select"
            className="block text-xs font-medium text-slate-300"
          >
            Shared Google Spreadsheet (Drive)
          </label>
          <select
            id="google-sheet-select"
            value={selectedSpreadsheetId}
            onChange={(e) => {
              const val = e.target.value;
              if (!val) {
                setSelectedSpreadsheetId('');
                setSheetDetails(null);
                setSelectedTargetTab('');
                setPreviewData(null);
                return;
              }
              void loadSpreadsheetDetails(val);
            }}
            disabled={!status?.connected || listLoading}
            className="w-full px-3 py-2.5 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors disabled:opacity-50"
          >
            <option value="">
              {listLoading
                ? 'Loading Drive spreadsheets...'
                : spreadsheets.length === 0
                  ? 'No shared spreadsheets found'
                  : '-- Select a Google Spreadsheet --'}
            </option>
            {spreadsheets.map((file) => (
              <option key={file.id} value={file.id}>
                {file.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="custom-sheet-id"
            className="block text-xs font-medium text-slate-300"
          >
            Or Paste Google Sheet URL / ID
          </label>
          <div className="flex gap-2">
            <input
              id="custom-sheet-id"
              type="text"
              value={customSheetInput}
              onChange={(e) => setCustomSheetInput(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors"
            />
            <button
              type="button"
              onClick={() => void loadSpreadsheetDetails(customSheetInput)}
              disabled={!customSheetInput.trim() || detailsLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Load</span>
            </button>
          </div>
        </div>
      </div>

      {/* Worksheet tab & sync mode */}
      {sheetDetails && (
        <div className="p-4 rounded-lg bg-slate-950 border border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-100">{sheetDetails.title}</div>
              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                {sheetDetails.spreadsheetId}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleLoadPreview()}
                disabled={previewLoading || !selectedTargetTab}
                className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {previewLoading ? 'Loading...' : 'Preview Tab'}
              </button>
              <a
                href={sheetDetails.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
              >
                <span>Open Sheet</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="target-worksheet-tab"
                className="block text-xs font-medium text-slate-300"
              >
                Target Worksheet Tab
              </label>
              <select
                id="target-worksheet-tab"
                value={selectedTargetTab}
                onChange={(e) => {
                  setSelectedTargetTab(e.target.value);
                  setPreviewData(null);
                }}
                className="w-full px-3 py-2 text-xs bg-slate-900 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors"
              >
                {sheetDetails.tabs.map((tab) => (
                  <option key={tab.sheetId} value={tab.title}>
                    {tab.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sync-mode-select"
                className="block text-xs font-medium text-slate-300"
              >
                Update Mode
              </label>
              <select
                id="sync-mode-select"
                value={syncMode}
                onChange={(e) => setSyncMode(e.target.value === 'append' ? 'append' : 'replace')}
                className="w-full px-3 py-2 text-xs bg-slate-900 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors"
              >
                <option value="replace">Replace tab data (clear &amp; write all rows)</option>
                <option value="append">Append rows to bottom</option>
              </select>
            </div>
          </div>

          {previewData && (
            <div className="border border-slate-800 rounded-lg overflow-hidden bg-slate-900">
              <div className="px-3 py-2 border-b border-slate-800 text-[11px] text-slate-400 flex justify-between">
                <span>Current Tab Preview: {selectedTargetTab}</span>
                <span>Showing up to 25 rows</span>
              </div>
              {previewData.columns.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">Worksheet tab is currently empty.</div>
              ) : (
                <div className="max-h-56 overflow-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-slate-950 border-b border-slate-800">
                      <tr>
                        {previewData.columns.map((col, idx) => (
                          <th
                            key={`${col}-${idx}`}
                            className="px-3 py-2 font-medium text-slate-300 whitespace-nowrap border-r border-slate-800/60 last:border-r-0"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {previewData.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-3 py-1.5 text-slate-300 max-w-[220px] truncate border-r border-slate-800/40 last:border-r-0"
                            >
                              {cell || <span className="text-slate-600">—</span>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Upload .xlsx & Sync Bar */}
      <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploadingXlsx ? 'Parsing .xlsx...' : 'Upload .xlsx Report'}</span>
            <input
              type="file"
              accept=".xlsx"
              onChange={(e) => void handleXlsxUpload(e)}
              disabled={uploadingXlsx}
              className="sr-only"
            />
          </label>

          {activeSourceSheet && (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span className="font-mono text-slate-200">{parsedReport?.targetFilename}</span>
              <span>·</span>
              <span className="tabular-nums">
                {activeSourceSheet.rowCount.toLocaleString()} rows
              </span>
              {sourceSheets.length > 1 && (
                <select
                  aria-label="Source .xlsx sheet"
                  value={selectedSourceSheetIdx}
                  onChange={(e) => setSelectedSourceSheetIdx(Number(e.target.value))}
                  className="px-2 py-1 text-xs bg-slate-950 border border-slate-800 rounded text-slate-200"
                >
                  {sourceSheets.map((s, idx) => (
                    <option key={s.name} value={idx}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleSyncToSheet()}
          disabled={
            syncing ||
            !status?.connected ||
            !sheetDetails ||
            !selectedTargetTab ||
            !activeSourceSheet
          }
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          <span>{syncing ? 'Updating Sheet...' : 'Update Google Sheet'}</span>
        </button>
      </div>

      {syncResult && (
        <div className="p-3 rounded-lg border border-emerald-800/70 bg-emerald-950/30 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Updated <strong>{syncResult.writtenRows.toLocaleString()}</strong> row(s) in{' '}
              <span className="font-mono">{syncResult.updatedRange}</span>
            </span>
          </div>
          <a
            href={syncResult.spreadsheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 font-medium"
          >
            <span>View in Google Sheets</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </section>
  );
};
