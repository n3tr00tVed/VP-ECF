/**
 * Auto-classification for Auto Setup Wizard uploads.
 *
 * A single upload step accepts every data workbook the college has:
 *   - student lists            -> Students module (dataset)
 *   - seating chart workbooks  -> Seating Chart module (arrangement)
 *   - supervision workbooks    -> Supervision module (dataset + allocation)
 *
 * Detection is content-first (file names are a hint only):
 *   1. A supervision workbook is recognised by the supervision parser
 *      ("Supervision" title + "Name of Faculty" header + faculty rows).
 *   2. A seating chart is recognised by its row columns: Roll No + Bench plus
 *      Room/Block (the same columns the Seating page exports).
 *   3. Everything else is treated as a student list and validated with the
 *      normal column auto-mapping.
 */

import { readWorkbook, readSheetRows } from './parser';
import { autoMapColumns } from './mapping';
import { validateImportRows } from './validation';
import type { StudentDraft } from '@/services/repositories/students';
import { parseSupervisionWorkbook, type ParsedSupervisionWorkbook } from '@/services/supervision/engine';
import { sha256HexOfBuffer } from '@/services/security/crypto';

export type UploadKind = 'students' | 'seating' | 'supervision';

export interface UploadedSheet {
  /** Worksheet name as shown in the Sheets step. */
  name: string;
  headers: string[];
  rows: Record<string, string>[];
}

export interface ParsedSeatingRow {
  registerNumber: string;
  name: string;
  className: string;
  block: string;
  room: string;
  /** Raw bench label from the workbook (e.g. "3" or "B3"). */
  bench: string;
  /** Optional raw seat label. */
  seat?: string;
}

export interface UploadedWorkbook {
  file: File;
  kind: UploadKind;
  /** SHA-256 of the source bytes (duplicate-import detection). */
  fileHash: string;
  /** Student sheets (kind === 'students'). */
  sheets: UploadedSheet[];
  /** Parsed supervision workbook (kind === 'supervision'). */
  supervision?: ParsedSupervisionWorkbook;
  /** Parsed seating rows (kind === 'seating'). */
  seating?: ParsedSeatingRow[];
  /** Valid student drafts detected (kind === 'students'), for previews. */
  studentDrafts?: StudentDraft[];
}

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

interface SeatingColumns {
  roll?: string;
  name?: string;
  className?: string;
  block?: string;
  room?: string;
  bench?: string;
  seat?: string;
}

function detectSeatingColumns(headers: string[]): SeatingColumns | null {
  const cols: SeatingColumns = {};
  for (const header of headers) {
    const key = normalizeHeader(header);
    if (!key) continue;
    if (!cols.roll && (key === 'roll' || key === 'rollno' || key === 'rollnumber' || key === 'registernumber' || key === 'registerno' || key === 'regno' || key === 'enrollmentno' || key === 'enrollmentnumber')) {
      cols.roll = header;
      continue;
    }
    if (!cols.name && (key === 'name' || key === 'studentname' || key === 'candidatename' || key === 'fullname' || key === 'nameofstudent')) {
      cols.name = header;
      continue;
    }
    if (!cols.className && (key === 'class' || key === 'classname' || key === 'division' || key === 'section' || key === 'semester')) {
      cols.className = header;
      continue;
    }
    if (!cols.block && (key === 'block' || key === 'blockno' || key === 'blockname' || key === 'building')) {
      cols.block = header;
      continue;
    }
    if (!cols.room && (key === 'room' || key === 'roomno' || key === 'roomnumber' || key === 'roomname')) {
      cols.room = header;
      continue;
    }
    if (!cols.bench && (key === 'bench' || key === 'benchno' || key === 'benchnumber' || key === 'benchnum')) {
      cols.bench = header;
      continue;
    }
    if (!cols.seat && (key === 'seat' || key === 'seatno' || key === 'seatnumber' || key === 'seatlabel')) {
      cols.seat = header;
    }
  }
  const hasRoll = Boolean(cols.roll);
  const hasPosition = Boolean(cols.bench) || Boolean(cols.seat);
  const hasPlace = Boolean(cols.room) || Boolean(cols.block);
  return hasRoll && hasPosition && hasPlace ? cols : null;
}

/** Parse a sheet that follows the seating-chart export columns. */
export function parseSeatingRows(
  headers: string[],
  rows: Record<string, string>[]
): ParsedSeatingRow[] | null {
  const cols = detectSeatingColumns(headers);
  if (!cols) return null;

  const parsed: ParsedSeatingRow[] = [];
  for (const row of rows) {
    const read = (column: string | undefined) => (column ? String(row[column] ?? '').trim() : '');
    const registerNumber = read(cols.roll);
    const bench = read(cols.bench) || read(cols.seat);
    const room = read(cols.room);
    const block = read(cols.block);
    if (!registerNumber && !read(cols.name)) continue;
    if (!bench && !read(cols.seat)) continue;
    if (!room && !block) continue;
    parsed.push({
      registerNumber,
      name: read(cols.name),
      className: read(cols.className),
      block,
      room: room || block,
      bench,
      seat: read(cols.seat) || undefined,
    });
  }
  return parsed.length > 0 ? parsed : null;
}

function supervisionFacultyCount(parsed: ParsedSupervisionWorkbook): number {
  return parsed.departments.reduce((sum, group) => sum + group.faculties.length, 0);
}

/**
 * Parse + classify one uploaded `.xlsx` workbook.
 *
 * Never throws for an unrecognised layout: anything that is not supervision
 * or seating data is returned as a student workbook (the Sheets step then
 * shows the validation results and lets the user pick/confirm the mapping).
 * Invalid files (non-xlsx, macro-enabled, oversized) throw a readable error.
 */
export async function classifyWorkbook(file: File): Promise<UploadedWorkbook> {
  const parsedWorkbook = await readWorkbook(file);
  const buffer = await file.arrayBuffer();
  const fileHash = await sha256HexOfBuffer(buffer);

  const sheetData: UploadedSheet[] = parsedWorkbook.sheets.map((sheet) => ({
    name: sheet.name,
    headers: sheet.headers,
    rows: readSheetRows(parsedWorkbook.workbook, sheet.name),
  }));

  const lowerName = file.name.toLowerCase();
  const nameHintsSupervision = /supervis/.test(lowerName);
  const nameHintsSeating = /seating/.test(lowerName);

  // 1. Supervision workbook (college "Supervision Chart …" layout).
  try {
    const supervision = parseSupervisionWorkbook(buffer);
    if (supervisionFacultyCount(supervision) > 0) {
      return { file, kind: 'supervision', fileHash, sheets: [], supervision };
    }
  } catch (caught) {
    if (nameHintsSupervision) {
      const message = caught instanceof Error ? caught.message : String(caught);
      throw new Error(`Could not read supervision workbook "${file.name}": ${message}`);
    }
  }

  // 2. Seating chart workbook (Roll No + Bench + Room/Block).
  const seatingRows: ParsedSeatingRow[] = [];
  for (const sheet of sheetData) {
    const rows = parseSeatingRows(sheet.headers, sheet.rows);
    if (rows) seatingRows.push(...rows);
  }
  if (seatingRows.length > 0) {
    return { file, kind: 'seating', fileHash, sheets: [], seating: seatingRows };
  }
  if (nameHintsSeating) {
    throw new Error(
      `Could not read seating chart "${file.name}". Expected columns: Roll No, Name, Class, Block, Room, Bench.`
    );
  }

  // 3. Student list workbook(s).
  const studentDrafts: StudentDraft[] = [];
  for (const sheet of sheetData) {
    const mapping = autoMapColumns(sheet.headers);
    const result = validateImportRows(sheet.rows, mapping, [], { skipDuplicates: true });
    studentDrafts.push(...result.students);
  }
  if (sheetData.every((sheet) => sheet.headers.length === 0)) {
    throw new Error(`No worksheet found in "${file.name}".`);
  }
  return {
    file,
    kind: 'students',
    fileHash,
    sheets: sheetData,
    studentDrafts,
  };
}
