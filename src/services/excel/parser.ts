/**
 * Workbook parsing (read-only) built on SheetJS.
 *
 * The parser is deliberately defensive:
 *  - macro-enabled formats are rejected (filename and embedded VBA),
 *  - every value is coerced to a trimmed string,
 *  - row order (and therefore spreadsheet line numbers) is preserved so that
 *    validation can report errors against the original file.
 */

import * as XLSX from 'xlsx';
import type { WorksheetInfo } from '@/types';
import { inspectZipSafety, isMacroEnabledFormat } from '@/utils/security';

export interface ParsedWorkbook {
  /** Metadata + preview for every worksheet in the workbook. */
  sheets: WorksheetInfo[];
  /** The live workbook handle, reused to read full sheets without re-parsing. */
  workbook: XLSX.WorkBook;
}

/**
 * Upper bounds on workbook shape. They keep a pathological sheet from
 * exhausting memory while still leaving room for every realistic college
 * student list (a few thousand rows).
 */
export const MAX_IMPORT_ROWS = 20_000;
export const MAX_IMPORT_COLUMNS = 100;
export const MAX_WORKSHEETS = 50;

/** Read an uploaded `.xls` / `.xlsx` file into a SheetJS workbook. */
export async function readWorkbook(file: File): Promise<ParsedWorkbook> {
  if (isMacroEnabledFormat(file.name)) {
    throw new Error('Macro-enabled workbooks are not accepted. Save the file as .xlsx and try again.');
  }
  // Legacy .xls (OLE) cannot be safely preflighted for macros/zip-bombs here.
  // Require the safer OOXML .xlsx container.
  if (/\.xls$/i.test(file.name) && !/\.xlsx$/i.test(file.name)) {
    throw new Error('Legacy .xls files are not supported. Save the workbook as .xlsx and try again.');
  }

  const buffer = await file.arrayBuffer();

  // `.xlsx` is a ZIP container: inspect it for smuggled macros and ZIP bombs
  // before SheetJS inflates anything.
  if (/\.xlsx$/i.test(file.name)) {
    const zip = inspectZipSafety(buffer);
    if (!zip.ok) throw new Error(zip.error);
  } else {
    throw new Error('Only .xlsx workbooks are supported.');
  }

  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellDates: false,
    cellFormula: false,
    dense: false,
  });

  // Defence in depth: reject workbooks that smuggle a VBA project.
  if (workbook.vbaraw) {
    throw new Error('This workbook contains VBA macros and cannot be imported.');
  }
  assertWorkbookBounds(workbook);

  const sheets = workbook.SheetNames.map((name) => buildWorksheetInfo(workbook, name));
  return { sheets, workbook };
}

/** Reject workbooks whose declared used range is unreasonably large. */
export function assertWorkbookBounds(workbook: XLSX.WorkBook): void {
  if (workbook.SheetNames.length > MAX_WORKSHEETS) {
    throw new Error(
      `This workbook has ${workbook.SheetNames.length} worksheets; the limit is ${MAX_WORKSHEETS}. Split the file into smaller workbooks.`
    );
  }
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const reference = sheet?.['!ref'];
    if (!sheet || !reference) continue;
    const range = XLSX.utils.decode_range(reference);
    const rows = range.e.r - range.s.r + 1;
    const columns = range.e.c - range.s.c + 1;
    if (rows > MAX_IMPORT_ROWS) {
      throw new Error(
        `The "${name}" sheet declares ${rows.toLocaleString()} rows; the limit is ${MAX_IMPORT_ROWS.toLocaleString()}. Split the file into smaller batches.`
      );
    }
    if (columns > MAX_IMPORT_COLUMNS) {
      throw new Error(
        `The "${name}" sheet declares ${columns} columns; the limit is ${MAX_IMPORT_COLUMNS}. Remove empty/extra columns and retry.`
      );
    }
  }
}

/** Read every row of a single sheet, keyed by its header row. */
export function readSheetRows(workbook: XLSX.WorkBook, sheetName: string): Record<string, string>[] {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return [];

  const matrix = sheetToMatrix(sheet);
  const headers = buildHeaders(matrix[0] ?? []);

  // Rows are kept in document order (including blank rows) so that the index
  // of a row matches its spreadsheet line number.
  return matrix.slice(1).map((row) => rowToRecord(headers, row));
}

function buildWorksheetInfo(workbook: XLSX.WorkBook, name: string): WorksheetInfo {
  const sheet = workbook.Sheets[name];
  const matrix = sheet ? sheetToMatrix(sheet) : [];
  const headers = buildHeaders(matrix[0] ?? []);

  const dataRows = matrix.slice(1).filter((row) => row.some((cell) => cell.trim() !== ''));
  const sampleData = dataRows.slice(0, 5).map((row) => rowToRecord(headers, row));

  return {
    name,
    rowCount: dataRows.length,
    columnCount: headers.length,
    headers,
    sampleData,
  };
}

/** Convert a worksheet to a dense string matrix (all values coerced). */
function sheetToMatrix(sheet: XLSX.WorkSheet): string[][] {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: true,
  });
  return rows.map((row) => row.map((cell) => stringifyCell(cell)));
}

/** Coerce a single cell into a trimmed string; never emits `undefined`. */
function stringifyCell(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  return String(cell).trim();
}

/**
 * Build unique, human-readable header names. Empty headers become
 * `Column N` and duplicates are suffixed so no data column is lost.
 */
function buildHeaders(headerRow: string[]): string[] {
  const seen = new Map<string, number>();
  return headerRow.map((cell, index) => {
    const base = cell.trim() || `Column ${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function rowToRecord(headers: string[], row: string[]): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((header, index) => {
    record[header] = stringifyCell(row[index]);
  });
  return record;
}
