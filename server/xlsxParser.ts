import ExcelJS from 'exceljs';
import type { CellPrimitive, ParsedSheet } from '../src/types/metabase.ts';

function normalizeCellValue(raw: ExcelJS.CellValue): CellPrimitive {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return raw;
  }
  if (raw instanceof Date) {
    return raw.toISOString().replace('T', ' ').slice(0, 19);
  }
  if (typeof raw === 'object') {
    if ('result' in raw) {
      return normalizeCellValue(raw.result as ExcelJS.CellValue);
    }
    if ('richText' in raw && Array.isArray(raw.richText)) {
      return raw.richText.map((part) => part.text).join('');
    }
    if ('text' in raw && typeof raw.text === 'string') {
      return raw.text;
    }
    if ('error' in raw && typeof raw.error === 'string') {
      return raw.error;
    }
    if ('hyperlink' in raw && typeof raw.hyperlink === 'string') {
      return 'text' in raw && typeof raw.text === 'string' ? raw.text : raw.hyperlink;
    }
  }
  return String(raw);
}

function makeUniqueColumnNames(rawHeaders: CellPrimitive[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((val, idx) => {
    const base =
      val !== null && String(val).trim().length > 0
        ? String(val).trim()
        : `Column ${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function extractWorkbookSheets(workbook: ExcelJS.Workbook): ParsedSheet[] {
  const sheets: ParsedSheet[] = [];

  for (const worksheet of workbook.worksheets) {
    const totalRows = worksheet.rowCount;
    const totalCols = worksheet.columnCount;

    if (totalRows === 0 || totalCols === 0) {
      sheets.push({
        name: worksheet.name,
        rowCount: 0,
        columnCount: 0,
        columns: [],
        rows: [],
      });
      continue;
    }

    // Find first non-empty row to serve as headers
    let headerRowIndex = 1;
    let rawHeaderCells: CellPrimitive[] = [];
    for (let r = 1; r <= totalRows; r++) {
      const row = worksheet.getRow(r);
      const vals: CellPrimitive[] = [];
      for (let c = 1; c <= totalCols; c++) {
        vals.push(normalizeCellValue(row.getCell(c).value));
      }
      if (vals.some((v) => v !== null && String(v).trim() !== '')) {
        headerRowIndex = r;
        rawHeaderCells = vals;
        break;
      }
    }

    // Trim trailing completely-empty columns
    let effectiveColCount = rawHeaderCells.length;
    while (
      effectiveColCount > 0 &&
      (rawHeaderCells[effectiveColCount - 1] === null ||
        String(rawHeaderCells[effectiveColCount - 1]).trim() === '')
    ) {
      let hasDataInCol = false;
      for (let r = headerRowIndex + 1; r <= totalRows; r++) {
        const cellVal = normalizeCellValue(worksheet.getRow(r).getCell(effectiveColCount).value);
        if (cellVal !== null && String(cellVal).trim() !== '') {
          hasDataInCol = true;
          break;
        }
      }
      if (hasDataInCol) break;
      effectiveColCount--;
    }

    const columns = makeUniqueColumnNames(rawHeaderCells.slice(0, effectiveColCount));
    const rows: Record<string, CellPrimitive>[] = [];

    for (let r = headerRowIndex + 1; r <= totalRows; r++) {
      const row = worksheet.getRow(r);
      const record: Record<string, CellPrimitive> = {};
      let rowHasValue = false;

      for (let c = 1; c <= columns.length; c++) {
        const val = normalizeCellValue(row.getCell(c).value);
        if (val !== null && String(val).trim() !== '') {
          rowHasValue = true;
        }
        record[columns[c - 1]] = val;
      }

      if (rowHasValue) {
        rows.push(record);
      }
    }

    sheets.push({
      name: worksheet.name,
      rowCount: rows.length,
      columnCount: columns.length,
      columns,
      rows,
    });
  }

  return sheets;
}

export async function parseXlsxFile(filePath: string): Promise<ParsedSheet[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  return extractWorkbookSheets(workbook);
}

export async function parseXlsxBuffer(buffer: Buffer): Promise<ParsedSheet[]> {
  const workbook = new ExcelJS.Workbook();
  // @ts-expect-error Node 22 Buffer type compatibility with ExcelJS load()
  await workbook.xlsx.load(buffer);
  return extractWorkbookSheets(workbook);
}
