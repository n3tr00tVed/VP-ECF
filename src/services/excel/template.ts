/**
 * Excel templates and exports.
 *
 * Both the blank import template and dataset exports use the same column
 * layout so a round-trip (download template -> fill -> upload) is lossless.
 * Every exported cell is passed through `sanitizeSpreadsheetValue` to neutralise
 * formula injection.
 */

import * as XLSX from 'xlsx';
import type { Student } from '@/types';
import { sanitizeSpreadsheetValue } from '@/utils/security';

/** Canonical import/export header row. */
export const TEMPLATE_HEADERS = ['Roll No', 'Student Name', 'Class', 'Division', 'Subject'] as const;

const COLUMN_WIDTHS = [16, 34, 20, 14, 26];

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Build a blank `.xlsx` template with a single header row and no data rows. */
export function buildBlankTemplate(): Blob {
  const rows: string[][] = [[...TEMPLATE_HEADERS]];
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  worksheet['!cols'] = COLUMN_WIDTHS.map((wch) => ({ wch }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Students');

  return workbookToBlob(workbook);
}

/** Export an array of students to a downloadable `.xlsx` workbook. */
export function exportStudentsToWorkbook(students: Student[], sheetName = 'Students'): Blob {
  const rows = students.map((student) => [
    sanitizeSpreadsheetValue(student.registerNumber),
    sanitizeSpreadsheetValue(student.name),
    sanitizeSpreadsheetValue(student.className),
    sanitizeSpreadsheetValue(student.division ?? ''),
    sanitizeSpreadsheetValue(student.subject ?? ''),
  ]);

  const aoa: string[][] = [[...TEMPLATE_HEADERS], ...rows];
  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  worksheet['!cols'] = COLUMN_WIDTHS.map((wch) => ({ wch }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName(sheetName));

  return workbookToBlob(workbook);
}

function workbookToBlob(workbook: XLSX.WorkBook): Blob {
  const data = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Blob([data], { type: XLSX_MIME });
}

/** Excel sheet names are limited to 31 characters and a small character set. */
function safeSheetName(name: string): string {
  const cleaned = name.replace(/[\\/:*?[\]]/g, ' ').trim().slice(0, 31);
  return cleaned || 'Students';
}
