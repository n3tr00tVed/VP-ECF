/**
 * XLSX template filling and workbook building.
 *
 * Filling: the uploaded workbook is kept structurally intact: only the cells
 * that carry a mapped placeholder are rewritten, and (optionally) a single
 * template row is repeated once per student with its styling copied across.
 *
 * Building: when no college template is active, `buildXlsxFromRows` produces
 * the sample layout as a real workbook — door copies go through the exact
 * college-format builder (`doorCopy.ts`).
 *
 * ExcelJS stores a plain string value literally — it only emits a formula for a
 * `{ formula }` object — so student names beginning with "=" are written as
 * text and cannot execute. (CSV export, which Excel *does* interpret, is
 * sanitised separately in the engine.)
 */

import ExcelJS from 'exceljs';
import type { DocumentType, TemplateMapping } from '@/types';
import { resolveField, type FieldMeta, type RowContext } from './context';
import { DOCUMENT_TYPE_LABELS } from './fieldMap';
import { buildDoorCopyWorkbook } from './doorCopy';
import { buildAttendanceSheetWorkbook } from './attendanceSheet';
import { formatDate } from '@/utils/format';
import { institutionDocumentHeading } from '@/utils/institution';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const TOKEN_PATTERN_SOURCE = '\\{\\{?\\s*([A-Z_]+)\\s*\\}\\}?';

/**
 * Replace every mapped placeholder in a piece of text. Unmapped tokens are left
 * visible on purpose so a missing mapping is obvious rather than silently blank.
 */
function applyTokens(
  text: string,
  row: RowContext | undefined,
  mapping: TemplateMapping,
  meta: FieldMeta
): string {
  if (!text.includes('{')) return text;
  return text.replace(new RegExp(TOKEN_PATTERN_SOURCE, 'g'), (match: string, token: string) => {
    const key = mapping.fields[token];
    if (!key) return match;
    return resolveField(key, row, meta);
  });
}

interface CapturedCell {
  col: number;
  text: string;
  style: Partial<ExcelJS.Style>;
}

function safeCellText(cell: ExcelJS.Cell): string {
  try {
    const t = cell.text;
    if (t != null) return String(t);
  } catch {
    // fall through
  }
  try {
    const v = cell.value as unknown;
    if (v == null) return '';
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (typeof v === 'object' && v && 'richText' in (v as Record<string, unknown>)) {
      const rt = (v as { richText?: Array<{ text?: string }> }).richText ?? [];
      return rt.map(p => p.text ?? '').join('');
    }
    if (typeof v === 'object' && v && 'text' in (v as Record<string, unknown>)) {
      return String((v as { text?: unknown }).text ?? '');
    }
    if (typeof v === 'object' && v && 'result' in (v as Record<string, unknown>)) {
      const r = (v as { result?: unknown }).result;
      return r == null ? '' : String(r);
    }
    return '';
  } catch {
    return '';
  }
}

function safeStyle(cell: ExcelJS.Cell): Partial<ExcelJS.Style> {
  try {
    return {
      border: cell.border,
      font: cell.font,
      fill: cell.fill,
      alignment: cell.alignment,
      numFmt: cell.numFmt,
      protection: cell.protection,
    };
  } catch {
    return {};
  }
}

function captureRow(row: ExcelJS.Row): CapturedCell[] {
  const cells: CapturedCell[] = [];
  row.eachCell({ includeEmpty: true }, (cell, col) => {
    cells.push({
      col,
      text: safeCellText(cell),
      style: safeStyle(cell),
    });
  });
  return cells;
}

/** Replace the template row with one row per student, copying its styling. */
function fillRepeatingRows(
  sheet: ExcelJS.Worksheet,
  startRow: number,
  rows: RowContext[],
  mapping: TemplateMapping,
  meta: FieldMeta
): void {
  const captured = captureRow(sheet.getRow(startRow));
  if (captured.length === 0) return;

  const values = rows.map((row) =>
    captured.map((cell) => applyTokens(cell.text, row, mapping, meta) || '')
  );

  sheet.spliceRows(startRow, 1, ...values);

  for (let offset = 0; offset < rows.length; offset += 1) {
    const target = sheet.getRow(startRow + offset);
    for (const cell of captured) {
      try {
        target.getCell(cell.col).style = cell.style as ExcelJS.Style;
      } catch {
        // Keep value even if style copy fails for a cell.
      }
    }
  }
}

/** Walk the whole sheet and resolve any remaining mapped placeholders. */
function fillScalarCells(sheet: ExcelJS.Worksheet, mapping: TemplateMapping, meta: FieldMeta): void {
  sheet.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      const text = safeCellText(cell);
      if (!text.includes('{')) return;
      const replaced = applyTokens(text, undefined, mapping, meta);
      if (replaced !== text) cell.value = replaced;
    });
  });
}

/**
 * Fill an .xlsx template with the printable rows. `mapping.sheetName` selects
 * the worksheet (default: the first one) and `mapping.repeatingRow` the
 * 1-based row repeated for every student.
 */
export async function fillXlsxTemplate(
  arrayBuffer: ArrayBuffer,
  rows: RowContext[],
  mapping: TemplateMapping,
  meta: FieldMeta
): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);

  const sheet = mapping.sheetName
    ? workbook.getWorksheet(mapping.sheetName)
    : workbook.worksheets[0];

  if (!sheet) {
    throw new Error('The uploaded workbook has no worksheet to fill.');
  }

  const repeatingRow = mapping.repeatingRow;
  if (typeof repeatingRow === 'number' && repeatingRow > 0) {
    fillRepeatingRows(sheet, repeatingRow, rows, mapping, meta);
  }

  fillScalarCells(sheet, mapping, meta);

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

// ---------------------------------------------------------------------------
// Provisional .xlsx — the sample layout as a real workbook (no template)
// ---------------------------------------------------------------------------

function bordered(grid: ExcelJS.Worksheet, row: number, columns: number, centerCols: Set<number>, values: (string | number)[]): void {
  for (let index = 1; index <= columns; index += 1) {
    const cell = grid.getRow(row).getCell(index);
    cell.value = values[index - 1] ?? '';
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
    cell.font = { size: 10 };
    cell.alignment = { horizontal: centerCols.has(index) ? 'center' : 'left', vertical: 'middle', wrapText: false };
  }
}

/**
 * Build the sample-layout workbook when no college template is active.
 *
 * Door copies delegate to the exact college-format builder; the other document
 * types get the same tables as the sample PDF, without any seat column.
 */
function safeSheetName(name: string, used: Set<string>): string {
  const base = (name || 'Sheet').replace(/[\\/*?:[\]]/g, '-').trim().slice(0, 31) || 'Sheet';
  let candidate = base;
  let i = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = `-${i++}`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function writeGateSeatingSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  rows: RowContext[],
  meta: FieldMeta,
  type: DocumentType,
  extraTitle?: string
): void {
  const used = new Set<string>();
  for (const ws of workbook.worksheets) used.add(ws.name.toLowerCase());
  const sheet = workbook.addWorksheet(safeSheetName(sheetName, used));
  const titles = [
    institutionDocumentHeading(meta.settings),
    `${DOCUMENT_TYPE_LABELS[type]} — ${meta.exam.name}`,
    `${formatDate(meta.exam.date)}  ·  Session ${meta.exam.session}  ·  ${meta.exam.academicYear || meta.settings.defaultAcademicYear || ''}`,
    extraTitle ?? '',
    meta.block ? `Block ${meta.block}` : '',
    meta.room ? `Room ${meta.room}` : '',
  ].filter(Boolean);

  titles.forEach((title, index) => {
    const cell = sheet.getRow(index + 1).getCell(1);
    cell.value = title;
    cell.font = { bold: index === 0 || index === 1, size: index === 0 ? 12 : 10 };
  });

  let cursor = titles.length + 2;
  const head = ['Block', 'Room', 'Bench', 'Roll No', 'Student Name', 'Class'];
  head.forEach((label, index) => {
    const cell = sheet.getRow(cursor).getCell(index + 1);
    cell.value = label;
    cell.font = { bold: true, size: 10 };
  });
  cursor += 1;

  rows.forEach((row) => {
    bordered(sheet, cursor, head.length, new Set([1, 2, 3]), [
      row.block,
      row.room,
      row.bench,
      row.registerNumber,
      row.studentName,
      row.className,
    ]);
    cursor += 1;
  });

  for (let index = 1; index <= head.length; index += 1) {
    sheet.getColumn(index).width = index === 4 ? 18 : index === 5 ? 28 : 14;
  }
}

export async function buildXlsxFromRows(type: DocumentType, rows: RowContext[], meta: FieldMeta): Promise<Blob> {
  if (type === 'door_copy') return buildDoorCopyWorkbook(rows, meta);
  if (type === 'attendance_sheet') return buildAttendanceSheetWorkbook(rows, meta);

  const workbook = new ExcelJS.Workbook();

  if (type === 'gate_copy' || type === 'seating_chart') {
    // Separate sheets per block and per room (e.g. V201, V202), plus an All sheet.
    writeGateSeatingSheet(workbook, 'All', rows, meta, type, 'All rooms');

    const byBlock = new Map<string, RowContext[]>();
    const byRoom = new Map<string, RowContext[]>();
    for (const row of rows) {
      const block = row.block || 'Block';
      const room = row.room || 'Room';
      byBlock.set(block, [...(byBlock.get(block) ?? []), row]);
      byRoom.set(`${block}__${room}`, [...(byRoom.get(`${block}__${room}`) ?? []), row]);
    }

    for (const [block, blockRows] of [...byBlock.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
      writeGateSeatingSheet(workbook, block, blockRows, meta, type, `Block: ${block}`);
    }

    for (const [key, roomRows] of [...byRoom.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
      const [, room] = key.split('__');
      const block = roomRows[0]?.block ?? '';
      writeGateSeatingSheet(workbook, room || key, roomRows, meta, type, `Block: ${block}  Room: ${room}`);
    }
  } else {
    const sheet = workbook.addWorksheet(DOCUMENT_TYPE_LABELS[type].replace(/[\/\\?*[\]]/g, ' ').slice(0, 31));
    const titles = [
      institutionDocumentHeading(meta.settings),
      `${DOCUMENT_TYPE_LABELS[type]} — ${meta.exam.name}`,
      `${formatDate(meta.exam.date)}  ·  Session ${meta.exam.session}  ·  ${meta.exam.academicYear || meta.settings.defaultAcademicYear || ''}`,
      meta.block ? `Block ${meta.block}` : '',
      meta.room ? `Room ${meta.room}` : '',
    ].filter(Boolean);

    titles.forEach((title, index) => {
      const cell = sheet.getRow(index + 1).getCell(1);
      cell.value = title;
      cell.font = { bold: index === 0 || index === 1, size: index === 0 ? 12 : 10 };
    });

    let cursor = titles.length + 2;
    const head = ['S.No', 'Roll No', 'Student Name', 'Class', 'Block', 'Room', 'Bench'];
    head.forEach((label, index) => {
      const cell = sheet.getRow(cursor).getCell(index + 1);
      cell.value = label;
      cell.font = { bold: true, size: 10 };
    });
    cursor += 1;

    rows.forEach((row, index) => {
      bordered(sheet, cursor, head.length, new Set([1, 5, 6, 7]), [
        index + 1,
        row.registerNumber,
        row.studentName,
        row.className,
        row.block,
        row.room,
        row.bench,
      ]);
      cursor += 1;
    });

    const columnCount = (sheet.getRow(titles.length + 3)?.cellCount ?? 7) || 7;
    for (let index = 1; index <= columnCount; index += 1) {
      sheet.getColumn(index).width = index === 4 ? 34 : 16;
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}
