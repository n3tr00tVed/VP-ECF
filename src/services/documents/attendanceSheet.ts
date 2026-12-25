/**
 * College-format Attendance Sheet generation.
 *
 * Matches the "CO Attendence sheet" workbook layout:
 *   - MSBTE header + institute/exam/room metadata
 *   - Table: Sr No | Exam Seat No | Main Answer Book | Suppliments | Signature
 *   - One worksheet per requested group (class or room).
 *
 * Driven purely by the saved seating arrangement or a selected student dataset.
 */

import ExcelJS from 'exceljs';
import type { FieldMeta, RowContext } from './context';
import { sanitizeSpreadsheetValue } from '@/utils/security';
import { formatDate, to12Hour } from '@/utils/format';
import { institutionDisplayName } from '@/utils/institution';
import { applyAcademicYearToWorkbook } from './workbookYear';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const THIN = { style: 'thin' as const };
const allBorders = () => ({ top: THIN, left: THIN, bottom: THIN, right: THIN });

function setCell(
  sheet: ExcelJS.Worksheet,
  row: number,
  col: number,
  value: string | number,
  opts: { bold?: boolean; size?: number; center?: boolean; wrap?: boolean; border?: boolean } = {}
): ExcelJS.Cell {
  const cell = sheet.getCell(row, col);
  cell.value = sanitizeSpreadsheetValue(value) as string | number;
  cell.font = { name: 'Aptos Narrow', size: opts.size ?? 12, bold: opts.bold ?? false };
  cell.alignment = {
    horizontal: opts.center ? 'center' : 'left',
    vertical: 'middle',
    wrapText: opts.wrap ?? false,
  };
  if (opts.border) cell.border = allBorders();
  return cell;
}

export interface AttendanceSheetGroup {
  sheetName: string;
  students: RowContext[];
  blockLabel: string;
  courseLabel: string;
}

/** Cell dimensions (Excel units) extracted from an uploaded format, if available. */
export interface AttendanceCellSizes {
  columnWidths?: number[];
  headerRowHeight?: number;
  dataRowHeight?: number;
}

/** Build one workbook with one Form 17 worksheet per group (room or class). */
export async function buildAttendanceSheetGroupsWorkbook(
  groups: AttendanceSheetGroup[],
  meta: FieldMeta,
  sizes?: AttendanceCellSizes
): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  const instName = institutionDisplayName(meta.settings.institutionName);
  const instCode = meta.settings.institutionCode?.trim() ?? '';
  const examName = meta.exam.name;
  const dateStr = formatDate(meta.exam.date);
  const timeStr = meta.exam.startTime ? to12Hour(meta.exam.startTime) : '';

  for (const group of groups) {
    const sheetName = sanitizeSpreadsheetValue(group.sheetName).replace(/[\\/*?:[\]]/g, '-').slice(0, 31) || 'Attendance';
    const sheet = workbook.addWorksheet(sheetName);

    // Column widths (match format or uploaded copy)
    const widths = sizes?.columnWidths ?? [8, 16, 18, 20, 22];
    for (let c = 1; c <= 5; c++) sheet.getColumn(c).width = widths[c - 1] ?? [8, 16, 18, 20, 22][c - 1];

    // Row 2: Board title
    sheet.mergeCells(2, 1, 2, 5);
    setCell(sheet, 2, 1, 'Maharashtra State Board of Technical Education, Mumbai', { center: true, size: 12 });

    // Row 3: Report title
    sheet.mergeCells(3, 1, 3, 5);
    setCell(sheet, 3, 1, 'Format for Attendance Report', { center: true, bold: true, size: 12, border: true });

    // Row 4
    setCell(sheet, 4, 1, `Name of Institute: ${instName}`);
    setCell(sheet, 4, 4, `Institute Code No.: ${instCode}`);

    // Row 5
    setCell(sheet, 5, 1, `Examination: ${examName}`);
    setCell(sheet, 5, 4, 'Year-Course-Master: ');
    setCell(sheet, 5, 5, group.courseLabel);

    // Row 6
    const dateTime = timeStr ? `Date: ${dateStr}  Time: ${timeStr}` : `Date: ${dateStr}  Time: `;
    setCell(sheet, 6, 1, dateTime);
    setCell(sheet, 6, 4, 'Examination Block No:');
    setCell(sheet, 6, 5, group.blockLabel || '-');

    // Row 7
    setCell(sheet, 7, 1, `Name of Subject: ${meta.attendance?.subjectName ?? ''}`);
    setCell(sheet, 7, 4, `Subject Code No.: ${meta.attendance?.subjectCode ?? ''}`);

    // Row 8
    setCell(sheet, 8, 1, `Name of Supervisor: ${meta.attendance?.supervisorName ?? ''}`);

    // Row 9 headers
    const headers = ['Sr. \nNo.', 'Exam. \nSeat No.', 'Sr. No. of Main \nAnswer Book', 'Sr. No. of  \nSuppliments Issued', 'Signature of the\nCandidate'];
    headers.forEach((h, i) => {
      setCell(sheet, 9, i + 1, h, { center: true, bold: false, size: 12, border: true, wrap: true });
    });
    sheet.getRow(9).height = sizes?.headerRowHeight ?? 28;

    // Data rows: at least 40 slots (as per format), or more if needed
    const slotCount = Math.max(40, group.students.length);
    for (let i = 0; i < slotCount; i++) {
      const r = 10 + i;
      const student = group.students[i];
      setCell(sheet, r, 1, i + 1, { center: true, border: true });
      setCell(sheet, r, 2, student?.registerNumber ?? '', { center: true, border: true });
      setCell(sheet, r, 3, '', { center: true, border: true });
      setCell(sheet, r, 4, '', { center: true, border: true });
      setCell(sheet, r, 5, '', { center: true, border: true });
      sheet.getRow(r).height = sizes?.dataRowHeight ?? 18;
    }

    const footerStart = 10 + slotCount;
    setCell(sheet, footerStart, 1, 'No. of Main Answer Books Used:');
    setCell(sheet, footerStart, 4, 'No. of Suppliments Used:');
    setCell(sheet, footerStart + 2, 1, 'Signature of Block Supervisor');
    setCell(sheet, footerStart + 2, 4, 'Signature of Office-In-Charge');

    sheet.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
  }

  applyAcademicYearToWorkbook(workbook, (meta.settings as any).defaultAcademicYear);
  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

/** Group rows by class and build one worksheet per class (engine default). */
export async function buildAttendanceSheetWorkbook(rows: RowContext[], meta: FieldMeta): Promise<Blob> {
  const groups = new Map<string, RowContext[]>();
  for (const row of rows) {
    const key = row.className?.trim() || 'Unassigned';
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return buildAttendanceSheetGroupsWorkbook(
    [...groups.entries()].map(([className, students]) => ({
      sheetName: className,
      students,
      courseLabel: className,
      blockLabel: meta.attendance?.blockLabel ?? [...new Set(students.map((s) => s.room).filter(Boolean))].join(', '),
    })),
    meta
  );
}
