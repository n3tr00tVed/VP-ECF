/**
 * Attendance Sheet generation that preserves **everything** from an uploaded
 * format: all column widths, row heights, merged cells, fonts, borders, fills,
 * alignments and print setup. Only the values are filled per chosen room.
 */

import ExcelJS from 'exceljs';
import type { FieldMeta } from './context';
import { formatDate, to12Hour } from '@/utils/format';
import { institutionDisplayName } from '@/utils/institution';
import type { AttendanceSheetGroup } from './attendanceSheet';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function stripDataUrl(base64: string): string {
  return base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(stripDataUrl(base64));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function copyCellStyle(src: ExcelJS.Cell, dst: ExcelJS.Cell): void {
  if (src.font) dst.font = { ...src.font };
  if (src.border) dst.border = JSON.parse(JSON.stringify(src.border));
  if (src.fill) dst.fill = JSON.parse(JSON.stringify(src.fill));
  if (src.alignment) dst.alignment = { ...src.alignment };
  if (src.numFmt) dst.numFmt = src.numFmt;
  if (src.protection) dst.protection = { ...src.protection };
}

function cloneWorksheet(src: ExcelJS.Worksheet, dest: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
  const sheet = dest.addWorksheet(name);
  for (let c = 1; c <= Math.max(src.columnCount, 12); c++) {
    const col = src.getColumn(c);
    const dstCol = sheet.getColumn(c);
    if (col.width) dstCol.width = col.width;
    if (col.hidden) dstCol.hidden = col.hidden;
  }
  for (let r = 1; r <= src.rowCount; r++) {
    const row = src.getRow(r);
    const dstRow = sheet.getRow(r);
    if (row.height) dstRow.height = row.height;
    if (row.hidden) dstRow.hidden = row.hidden;
    for (let c = 1; c <= Math.max(row.cellCount, src.columnCount); c++) {
      const cell = row.getCell(c);
      const dstCell = dstRow.getCell(c);
      if (cell.value != null) dstCell.value = JSON.parse(JSON.stringify(cell.value));
      copyCellStyle(cell, dstCell);
    }
  }
  for (const merge of src.model.merges ?? []) sheet.mergeCells(merge);
  if (src.pageSetup) sheet.pageSetup = { ...src.pageSetup };
  sheet.views = JSON.parse(JSON.stringify(src.views ?? []));
  return sheet;
}

function textOf(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    if ('richText' in value) return (value as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('');
    if ('text' in value) return String((value as ExcelJS.CellHyperlinkValue).text ?? '');
    if ('result' in value) return String((value as ExcelJS.CellFormulaValue).result ?? '');
  }
  return String(value);
}

function findLabelRow(sheet: ExcelJS.Worksheet, label: string): { row: number; col: number; text: string } | undefined {
  const needle = label.toLowerCase();
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    for (let c = 1; c <= row.cellCount; c++) {
      const txt = textOf(row.getCell(c).value).trim();
      if (txt.toLowerCase().includes(needle)) return { row: r, col: c, text: txt };
    }
  }
  return undefined;
}

function setLabelValue(sheet: ExcelJS.Worksheet, label: string, value: string): void {
  const found = findLabelRow(sheet, label);
  if (!found) return;
  const cell = sheet.getRow(found.row).getCell(found.col);
  // If the label already includes a value after ":", replace the whole label line.
  if (found.text.includes(':')) {
    cell.value = `${found.text.split(':')[0].trim()}: ${value}`;
  } else {
    cell.value = `${found.text} ${value}`;
  }
}

function findDataStart(sheet: ExcelJS.Worksheet): { srCol: number; rollCol: number; startRow: number } {
  let headerRow = 9;
  for (let r = 1; r <= Math.min(sheet.rowCount, 20); r++) {
    const row = sheet.getRow(r);
    let hasSr = false;
    let hasSeat = false;
    for (let c = 1; c <= row.cellCount; c++) {
      const txt = textOf(row.getCell(c).value).toLowerCase().replace(/\s+/g, ' ');
      if (txt.includes('sr') && txt.includes('no')) hasSr = true;
      if (txt.includes('seat') || txt.includes('roll')) hasSeat = true;
    }
    if (hasSr && hasSeat) { headerRow = r; break; }
  }
  // Determine columns from header row
  const hdr = sheet.getRow(headerRow);
  let srCol = 1;
  let rollCol = 2;
  for (let c = 1; c <= hdr.cellCount; c++) {
    const txt = textOf(hdr.getCell(c).value).toLowerCase();
    if (txt.includes('sr')) srCol = c;
    else if (txt.includes('seat') || txt.includes('roll')) rollCol = c;
  }
  return { srCol, rollCol, startRow: headerRow + 1 };
}

/** Build one workbook with one worksheet per room, cloning the uploaded format cell-for-cell. */
export async function buildAttendanceFromUploadedFormat(
  templateBase64: string,
  groups: AttendanceSheetGroup[],
  meta: FieldMeta
): Promise<Blob> {
  const templateWb = new ExcelJS.Workbook();
  await templateWb.xlsx.load(base64ToArrayBuffer(templateBase64));
  const base = templateWb.worksheets[0];
  if (!base) throw new Error('The uploaded attendance format has no worksheet.');
  const output = new ExcelJS.Workbook();
  const instName = institutionDisplayName(meta.settings.institutionName);
  const instCode = meta.settings.institutionCode?.trim() ?? '';
  const dateStr = formatDate(meta.exam.date);
  const timeStr = meta.exam.startTime ? to12Hour(meta.exam.startTime) : '';

  for (const group of groups) {
    const name = group.sheetName.replace(/[\\/*?:[\]]/g, '-').slice(0, 31) || 'Attendance';
    const sheet = cloneWorksheet(base, output, name);
    const { srCol, rollCol, startRow } = findDataStart(base);

    setLabelValue(sheet, 'Name of Institute', instName);
    setLabelValue(sheet, 'Institute Code', instCode);
    setLabelValue(sheet, 'Examination:', meta.exam.name);
    setLabelValue(sheet, 'Year-Course-Master', group.courseLabel);
    setLabelValue(sheet, 'Date:', `${dateStr}${timeStr ? `  Time: ${timeStr}` : ''}`);
    setLabelValue(sheet, 'Examination Block No', group.blockLabel || '-');
    setLabelValue(sheet, 'Name of Subject', meta.attendance?.subjectName ?? '');
    setLabelValue(sheet, 'Subject Code', meta.attendance?.subjectCode ?? '');
    setLabelValue(sheet, 'Name of Supervisor', meta.attendance?.supervisorName ?? '');

    // Clone style of first data row for extra rows if needed
    const sampleStyles = Array.from({ length: Math.max(base.columnCount, 5) }, (_, i) => base.getRow(startRow).getCell(i + 1));
    const needed = Math.max(40, group.students.length);
    for (let i = 0; i < needed; i++) {
      const r = startRow + i;
      if (r > base.rowCount) {
        sheet.getRow(r).height = base.getRow(startRow).height;
        for (let c = 1; c <= sampleStyles.length; c++) copyCellStyle(sampleStyles[c - 1], sheet.getRow(r).getCell(c));
      }
      const row = sheet.getRow(r);
      const student = group.students[i];
      row.getCell(srCol).value = i + 1;
      row.getCell(rollCol).value = student?.registerNumber ?? '';
      // Clear manual-entry columns while keeping their styles
      for (let c = 1; c <= Math.max(base.columnCount, 5); c++) {
        if (c !== srCol && c !== rollCol && r >= startRow) {
          const cell = row.getCell(c);
          const label = textOf(base.getRow(headerRowGuess(base)).getCell(c).value).toLowerCase();
          if (label.includes('answer') || label.includes('suppli') || label.includes('sign')) cell.value = '';
        }
      }
    }
  }

  const buffer = await output.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

function headerRowGuess(sheet: ExcelJS.Worksheet): number {
  return findDataStart(sheet).startRow - 1;
}
