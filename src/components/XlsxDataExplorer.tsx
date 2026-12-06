import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  X,
} from 'lucide-react';
import type { CellPrimitive, ParsedReportResult } from '../types/metabase';

interface XlsxDataExplorerProps {
  report: ParsedReportResult | null;
}

function isNumericValue(val: CellPrimitive): boolean {
  if (typeof val === 'number') return true;
  if (typeof val === 'string' && val.trim() !== '') {
    return !Number.isNaN(Number(val.replace(/,/g, '')));
  }
  return false;
}

export const XlsxDataExplorer: React.FC<XlsxDataExplorerProps> = ({ report }) => {
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const sheets = report?.sheets ?? [];
  const safeSheetIdx = selectedSheetIdx < sheets.length ? selectedSheetIdx : 0;
  const activeSheet = sheets[safeSheetIdx];

  const handleSort = (col: string) => {
    setPage(1);
    if (sortColumn === col) {
      if (sortDir === 'asc') {
        setSortDir('desc');
      } else {
        setSortColumn(null);
      }
    } else {
      setSortColumn(col);
      setSortDir('asc');
    }
  };

  const filteredAndSortedRows = useMemo(() => {
    if (!activeSheet) return [];
    const query = searchQuery.trim().toLowerCase();
    let rows = activeSheet.rows;

    if (query) {
      rows = rows.filter((row) =>
        activeSheet.columns.some((col) => {
          const v = row[col];
          return v !== null && v !== undefined && String(v).toLowerCase().includes(query);
        })
      );
    }

    if (sortColumn) {
      const dir = sortDir === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const va = a[sortColumn];
        const vb = b[sortColumn];
        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;
        if (typeof va === 'number' && typeof vb === 'number') {
          return (va - vb) * dir;
        }
        return String(va).localeCompare(String(vb), undefined, { numeric: true }) * dir;
      });
    }

    return rows;
  }, [activeSheet, searchQuery, sortColumn, sortDir]);

  const numericColumns = useMemo(() => {
    const set = new Set<string>();
    if (!activeSheet) return set;
    const sample = activeSheet.rows.slice(0, 25);
    for (const col of activeSheet.columns) {
      const nonEmpty = sample
        .map((r) => r[col])
        .filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
      if (nonEmpty.length > 0 && nonEmpty.every(isNumericValue)) {
        set.add(col);
      }
    }
    return set;
  }, [activeSheet]);

  if (!report || !activeSheet) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredAndSortedRows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-100">{report.targetFilename}</h2>
          <div className="text-xs text-slate-400 tabular-nums flex flex-wrap items-center gap-2">
            <span>{activeSheet.rowCount.toLocaleString()} rows</span>
            <span aria-hidden="true">·</span>
            <span>{activeSheet.columnCount} columns</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-300">{report.savedPath}</span>
          </div>
        </div>

        {report.downloadUrl && (
          <a
            href={report.downloadUrl}
            download={report.targetFilename}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download .xlsx</span>
          </a>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1 rounded-lg border border-slate-800">
          {sheets.map((sheet, idx) => (
            <button
              key={sheet.name}
              type="button"
              onClick={() => {
                setSelectedSheetIdx(idx);
                setSearchQuery('');
                setSortColumn(null);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                idx === safeSheetIdx
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {sheet.name} ({sheet.rowCount.toLocaleString()})
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Filter rows..."
            className="w-full pl-9 pr-8 py-2 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setPage(1);
              }}
              aria-label="Clear filter"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="border border-slate-800 rounded-lg overflow-hidden bg-slate-950">
        <div className="max-h-[480px] overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800">
              <tr>
                <th className="px-3.5 py-2.5 font-medium text-slate-400 tabular-nums border-r border-slate-800/80 w-12 text-right">
                  #
                </th>
                {activeSheet.columns.map((col) => {
                  const isSorted = sortColumn === col;
                  const isNumeric = numericColumns.has(col);
                  return (
                    <th
                      key={col}
                      className={`px-3.5 py-2.5 font-medium text-slate-300 border-r border-slate-800/60 last:border-r-0 whitespace-nowrap ${
                        isNumeric ? 'text-right' : 'text-left'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort(col)}
                        className={`inline-flex items-center gap-1.5 hover:text-sky-300 transition-colors cursor-pointer ${
                          isNumeric ? 'flex-row-reverse' : ''
                        }`}
                      >
                        <span>{col}</span>
                        {isSorted ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="w-3 h-3 text-sky-400 shrink-0" />
                          ) : (
                            <ArrowDown className="w-3 h-3 text-sky-400 shrink-0" />
                          )
                        ) : (
                          <ArrowUpDown className="w-3 h-3 text-slate-600 shrink-0" />
                        )}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {pageRows.map((row, rIdx) => {
                const rowNum = (currentPage - 1) * pageSize + rIdx + 1;
                return (
                  <tr key={rowNum} className="hover:bg-slate-900/90 transition-colors">
                    <td className="px-3.5 py-2 text-slate-500 font-mono tabular-nums border-r border-slate-800/60 text-right">
                      {rowNum}
                    </td>
                    {activeSheet.columns.map((col) => {
                      const cell = row[col];
                      const isNumeric = numericColumns.has(col);
                      return (
                        <td
                          key={col}
                          className={`px-3.5 py-2 text-slate-200 border-r border-slate-800/40 last:border-r-0 max-w-[300px] truncate ${
                            isNumeric ? 'text-right font-mono tabular-nums' : 'text-left'
                          }`}
                          title={cell === null || cell === undefined ? '' : String(cell)}
                        >
                          {cell === null || cell === undefined || cell === '' ? (
                            <span className="text-slate-600">—</span>
                          ) : (
                            String(cell)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between px-4 py-2.5 bg-slate-900 border-t border-slate-800 text-xs text-slate-400 tabular-nums">
          <span>
            Showing {filteredAndSortedRows.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}–
            {Math.min(currentPage * pageSize, filteredAndSortedRows.length)} of{' '}
            {filteredAndSortedRows.length.toLocaleString()} row(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800 text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <span>
              Page {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800 text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
