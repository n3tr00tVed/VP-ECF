/**
 * College-format Door Copy generation.
 *
 * Reproduces the official "26 27 DOOR COPY.xlsx" workbook layout cell for cell,
 * driven purely by the saved seating arrangement — no sample data is ever
 * carried over:
 *
 *     <Institution name> (<institution code>)
 *     SEATING ARRANGEMENT FOR <examination> (<academic year>)
 *
 *     V201 (CO3K-A)
 *     BENCH   COURSE    ROLL NO     BENCH   COURSE   ROLL NO    BENCH   COURSE  ROLL NO
 *     1       CO3K-A    25203A0001  13      …        …          25      …       …
 *     …                (12 rows per column group, benches numbered 1…N)
 *
 * One worksheet per room. The BENCH column is a per-student serial (1…N),
 * exactly as the college file prints it; COURSE is the student's class.
 */

import ExcelJS from 'exceljs';
import type { FieldMeta, RowContext } from './context';
import { sanitizeSpreadsheetValue } from '@/utils/security';
import { institutionDocumentHeading } from '@/utils/institution';
import { applyAcademicYearToWorkbook } from './workbookYear';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Rows per column group in the college layout. */
const ROWS_PER_GROUP = 12;
/** First data column of group 0 (column B — the college sheet starts at A but keeps it empty). */
const FIRST_COLUMN = 2;

/** "<CO3K-A/IF3K-B>" classes of a room, in natural order. */
function classesOf(rows: RowContext[]): string {
  const classes = [...new Set(rows.map((row) => row.className))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );
  return classes.join('/');
}

const thinBorders = (cell: ExcelJS.Cell): void => {
  cell.border = {
    top: { style: 'thin' },
    left: { style: 'thin' },
    bottom: { style: 'thin' },
    right: { style: 'thin' },
  };
};

function titleRow(sheet: ExcelJS.Worksheet, row: number, text: string, lastColumn: number): void {
  const cell = sheet.getCell(row, FIRST_COLUMN);
  cell.value = sanitizeSpreadsheetValue(text);
  cell.font = { bold: true, size: 12 };
  cell.alignment = { horizontal: 'left', vertical: 'middle' };
  if (lastColumn > FIRST_COLUMN) sheet.mergeCells(row, FIRST_COLUMN, row, lastColumn);
}

/**
 * Build the Door Copy in the exact college format.
 *
 * `rows` must be the already-filtered, room-ordered seaters (buildRows output).
 */
export async function buildDoorCopyWorkbook(rows: RowContext[], meta: FieldMeta): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();

  // Group the seaters per room (order preserved).
  const rooms = new Map<string, { roomName: string; block: string; students: RowContext[] }>();
  for (const row of rows) {
    let room = rooms.get(row.room);
    if (!room) {
      room = { roomName: row.room, block: row.block, students: [] };
      rooms.set(row.room, room);
    }
    room.students.push(row);
  }

  for (const room of rooms.values()) {
    const groups = Math.max(3, Math.ceil(room.students.length / ROWS_PER_GROUP));
    // Columns: group g occupies (2 + g*3 … 2 + g*3 + 2) → BENCH COURSE ROLL NO.
    const lastColumn = FIRST_COLUMN + groups * 3 - 1;
    const sheetName = sanitizeSpreadsheetValue(`${room.roomName}`).replace(/[\\/*?:[\]]/g, '-').slice(0, 31);
    const sheet = workbook.addWorksheet(sheetName || 'Door Copy');

    // Column widths per the college sheet.
    sheet.getColumn(1).width = 6;
    for (let group = 0; group < groups; group += 1) {
      sheet.getColumn(FIRST_COLUMN + group * 3).width = 9; // BENCH
      sheet.getColumn(FIRST_COLUMN + group * 3 + 1).width = 12; // COURSE
      sheet.getColumn(FIRST_COLUMN + group * 3 + 2).width = 16; // ROLL NO
    }

    // Title block.
    titleRow(sheet, 1, institutionDocumentHeading(meta.settings), lastColumn);
    titleRow(
      sheet,
      2,
      `SEATING ARRANGEMENT FOR ${meta.exam.name.toUpperCase()} (${(meta.settings as any)?.defaultAcademicYear || meta.exam.academicYear || ''})`,
      lastColumn
    );

    // Room header: "<room> (<classes>)".
    const roomRow = 4;
    titleRow(sheet, roomRow, `${room.roomName} (${classesOf(room.students)})`, lastColumn);

    // Column headers.
    const headerRow = sheet.getRow(5);
    for (let group = 0; group < groups; group += 1) {
      const base = FIRST_COLUMN + group * 3;
      ['BENCH', 'COURSE', 'ROLL NO'].forEach((label, offset) => {
        const cell = headerRow.getCell(base + offset);
        cell.value = label;
        cell.font = { bold: true, size: 10 };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        thinBorders(cell);
      });
    }

    // Student ladder: benches 1…N across column groups of twelve rows.
    for (let index = 0; index < room.students.length; index += 1) {
      const student = room.students[index]!;
      const group = Math.floor(index / ROWS_PER_GROUP);
      const excelRow = 6 + (index % ROWS_PER_GROUP);
      const base = FIRST_COLUMN + group * 3;

      const values = [String(index + 1), sanitizeSpreadsheetValue(student.className), sanitizeSpreadsheetValue(student.registerNumber)];
      values.forEach((value, offset) => {
        const cell = sheet.getRow(excelRow).getCell(base + offset);
        cell.value = value;
        cell.font = { size: 10 };
        thinBorders(cell);
        cell.alignment = {
          horizontal: offset === 1 ? 'left' : 'center',
          vertical: 'middle',
        };
      });
    }
  }

  applyAcademicYearToWorkbook(workbook, (meta.settings as any).defaultAcademicYear);
  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}
