/**
 * Document-generation context.
 *
 * Every printable artefact is derived from the *saved* seating arrangement
 * (`SeatingArrangement.seaters`) — never from a parallel copy of the data.
 * This module turns an arrangement into flat, printable rows and resolves the
 * semantic `TemplateFieldKey` values that templates reference.
 */

import type { AppSettings, ExamSession, SeatingArrangement, Student, TemplateFieldKey } from '@/types';
import { formatDate } from '@/utils/format';

/** Immutable inputs shared by every document renderer. */
export interface DocumentContext {
  exam: ExamSession;
  settings: AppSettings;
  students: Student[];
}

/**
 * One printable student row.
 *
 * `bench` and `seat` are **1-based human numbers** (the numbers printed on the
 * documents); the arrangement stores 0-based indices. `seatNumber` is the
 * arrangement's seat label (e.g. "B3-S2").
 *
 * Seat position (`seat` / `seatNumber`) is kept for ordering only — no
 * document prints a seat column, so values from these fields never reach a
 * printable artefact.
 */
export interface RowContext {
  registerNumber: string;
  studentName: string;
  className: string;
  division?: string;
  block: string;
  room: string;
  roomId: string;
  bench: number;
  seat: number;
  seatNumber: string;
  /** 1-based position within the filtered rows (assigned after sorting). */
  serial?: number;
}

/** Filtering applied before a document is produced. */
export interface RowFilterOptions {
  block?: string;
  blocks?: string[];
  room?: string;
  rooms?: string[];
  className?: string;
  minRollNo?: string;
  maxRollNo?: string;
}

/** Everything `resolveField` needs beyond the row itself. */
export interface FieldMeta {
  exam: ExamSession;
  settings: AppSettings;
  rows: RowContext[];
  block?: string;
  blocks?: string[];
  room?: string;
  rooms?: string[];
  /** 1-based page number, when the renderer knows it (HTML/CSV page counters). */
  page?: number;
  /** Friendly label of the template used, surfaced through `TEMPLATE_LABEL`. */
  templateLabel?: string;
  /** Extra fields entered in the Attendance Sheet form (Form 17). */
  attendance?: {
    subjectName?: string;
    subjectCode?: string;
    supervisorName?: string;
    blockLabel?: string;
  };
}

/** Split a string into digit / non-digit chunks for natural ordering. */
function chunks(value: string): string[] {
  return value.match(/\d+|\D+/g) ?? [];
}

/**
 * Natural comparison so roll numbers order as "2" < "10" < "A100".
 * Never throws and is stable for equal values.
 */
export function naturalCompare(a: string, b: string): number {
  const left = chunks(a);
  const right = chunks(b);
  const length = Math.min(left.length, right.length);

  for (let index = 0; index < length; index += 1) {
    const l = left[index] ?? '';
    const r = right[index] ?? '';
    const lNumeric = /^\d+$/.test(l);
    const rNumeric = /^\d+$/.test(r);

    if (lNumeric && rNumeric) {
      const diff = Number(l) - Number(r);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else {
      const diff = l.localeCompare(r, undefined, { sensitivity: 'base' });
      if (diff !== 0) return diff < 0 ? -1 : 1;
    }
  }

  return left.length - right.length;
}

function withinRollRange(value: string, min?: string, max?: string): boolean {
  const candidate = value.trim();
  if (min && naturalCompare(candidate, min) < 0) return false;
  if (max && naturalCompare(candidate, max) > 0) return false;
  return true;
}

/**
 * Flatten the arrangement into printable rows, filtered and ordered by room →
 * bench → seat so every document type shares one canonical ordering.
 */
export function buildRows(arrangement: SeatingArrangement, options: RowFilterOptions = {}): RowContext[] {
  const norm = (v: string | undefined | null) => String(v ?? '').trim().toLowerCase();
  const normLoose = (v: string | undefined | null) => norm(v).replace(/[^a-z0-9]/g, '');
  const block = options.block?.trim();
  const blocks = (options.blocks || []).map((b) => b.trim()).filter(Boolean);
  const room = options.room?.trim();
  const rooms = (options.rooms || []).map((r) => r.trim()).filter(Boolean);
  const className = options.className?.trim();
  const minRollNo = options.minRollNo?.trim();
  const maxRollNo = options.maxRollNo?.trim();
  const blockSet = new Set(blocks.map(norm));
  const roomSet = new Set(rooms.map(norm));
  const roomLooseSet = new Set(rooms.map(normLoose).filter(Boolean));

  const rows: RowContext[] = [];
  for (const seater of arrangement.seaters) {
    if (blocks.length > 0) {
      const sb = norm(seater.block);
      const ok = blockSet.has(sb) || [...blockSet].some((b) => normLoose(b) === normLoose(sb) || (normLoose(sb) && (sb.startsWith(b) || b.startsWith(sb))));
      if (!ok) continue;
    } else if (block) {
      const sb = norm(seater.block); const b = norm(block);
      if (!(sb === b || normLoose(sb) === normLoose(b))) continue;
    }
    if (rooms.length > 0) {
      const ok = roomSet.has(norm(seater.roomId)) || roomSet.has(norm(seater.roomName)) || roomLooseSet.has(normLoose(seater.roomId)) || roomLooseSet.has(normLoose(seater.roomName));
      if (!ok) continue;
    } else if (room) {
      const r = norm(room);
      const ok = norm(seater.roomId) === r || norm(seater.roomName) === r || normLoose(seater.roomId) === normLoose(room) || normLoose(seater.roomName) === normLoose(room);
      if (!ok) continue;
    }
    if (className) {
      const deptCode = className.toUpperCase();
      const isDept = deptCode === 'IF' || deptCode === 'CO' || deptCode === 'TE';
      const matches = isDept
        ? seater.className.toUpperCase().startsWith(deptCode)
        : seater.className.toUpperCase() === deptCode;
      if (!matches) continue;
    }
    if ((minRollNo || maxRollNo) && !withinRollRange(seater.registerNumber, minRollNo, maxRollNo)) continue;

    rows.push({
      registerNumber: seater.registerNumber,
      studentName: seater.studentName,
      className: seater.className,
      division: seater.section,
      block: seater.block,
      room: seater.roomName,
      roomId: seater.roomId,
      bench: seater.bench + 1,
      seat: seater.seat + 1,
      seatNumber: seater.seatNumber,
    });
  }

  rows.sort((a, b) => {
    const byRoom = naturalCompare(a.room, b.room);
    if (byRoom !== 0) return byRoom;
    if (a.bench !== b.bench) return a.bench - b.bench;
    if (a.seat !== b.seat) return a.seat - b.seat;
    return naturalCompare(a.registerNumber, b.registerNumber);
  });

  for (let index = 0; index < rows.length; index += 1) {
    rows[index]!.serial = index + 1;
  }

  return rows;
}

/** Distinct, alphabetically sorted class names present in the rows. */
export function uniqueClassNames(rows: RowContext[]): string[] {
  return [...new Set(rows.map((row) => row.className).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** Group printable rows per room, preserving the canonical (room → bench → seat) order. */
export interface RowRoomGroup {
  roomId: string;
  room: string;
  block: string;
  rows: RowContext[];
}

export function groupByRoom(rows: RowContext[]): RowRoomGroup[] {
  const groups = new Map<string, RowRoomGroup>();
  for (const row of rows) {
    const existing = groups.get(row.roomId);
    if (existing) existing.rows.push(row);
    else groups.set(row.roomId, { roomId: row.roomId, room: row.room, block: row.block, rows: [row] });
  }
  return [...groups.values()];
}

/**
 * Excel worksheet names are limited to 31 characters and reject
 * `\ / ? * [ ]` (plus a leading/trailing apostrophe). Builds a trimmed,
 * sanitised name that is unique within `taken` (which callers should seed with
 * the names already used and add the result to).
 */
export function sanitizedSheetName(name: string, taken: Set<string>): string {
  const base = name.replace(/[\\/?*[\]:'"]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let candidate = base;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${base.slice(0, Math.max(1, 31 - String(suffix).length - 2))} ${suffix}`;
    suffix += 1;
  }
  taken.add(candidate);
  return candidate;
}

function extremeRoll(rows: RowContext[], mode: 'min' | 'max'): string {
  const values = rows.map((row) => row.registerNumber).filter(Boolean);
  if (values.length === 0) return '';
  return values.reduce((best, value) => {
    const comparison = naturalCompare(value, best);
    if (mode === 'min') return comparison < 0 ? value : best;
    return comparison > 0 ? value : best;
  });
}

/**
 * Resolve a semantic template field. Student-scoped values come from the row
 * when one is supplied, otherwise from the document scope (`meta`).
 */
export function resolveField(key: TemplateFieldKey, row: RowContext | undefined, meta: FieldMeta): string {
  switch (key) {
    case 'COLLEGE_NAME':
      return meta.settings.institutionName ?? '';
    case 'COLLEGE_CODE':
      return meta.settings.institutionCode ?? '';
    case 'EXAMINATION_NAME':
      return meta.exam.name;
    case 'EXAM_DATE':
      return formatDate(meta.exam.date);
    case 'SESSION':
      return meta.exam.session;
    case 'ACADEMIC_YEAR':
      return meta.settings.defaultAcademicYear || meta.exam.academicYear || '';
    case 'SEMESTER':
      return String(meta.exam.semester);
    case 'CLASS':
      return row ? row.className : uniqueClassNames(meta.rows).join(', ');
    case 'DIVISION':
      return row?.division ?? '';
    case 'ROLL_NO':
      return row?.registerNumber ?? '';
    case 'STUDENT_NAME':
      return row?.studentName ?? '';
    case 'MIN_ROLL_NO':
      return extremeRoll(meta.rows, 'min');
    case 'MAX_ROLL_NO':
      return extremeRoll(meta.rows, 'max');
    case 'BLOCK_NO':
      return row ? row.block : (meta.block ?? '');
    case 'ROOM_NO':
      return row ? row.room : (meta.room ?? '');
    case 'BENCH_NO':
      return row ? String(row.bench) : '';
    case 'TOTAL_STUDENTS':
      return String(meta.rows.length);
    case 'PAGE_NUMBER':
      return meta.page === undefined ? '' : String(meta.page);
    case 'TEMPLATE_LABEL':
      return meta.templateLabel ?? '';
    case 'S_NO':
      return row?.serial === undefined ? '' : String(row.serial);
    default:
      return '';
  }
}

export interface ScopeRoom {
  id: string;
  name: string;
  block: string;
}

export interface DocumentScope {
  blocks: string[];
  rooms: ScopeRoom[];
  classes: string[];
}

/** Filter options derived from the arrangement actually in use. */
export function collectScope(arrangement: SeatingArrangement): DocumentScope {
  const blocks = new Set<string>();
  const classes = new Set<string>();
  const rooms = new Map<string, ScopeRoom>();

  for (const seater of arrangement.seaters) {
    if (seater.block) blocks.add(seater.block);
    if (seater.className) classes.add(seater.className);
    if (!rooms.has(seater.roomId)) {
      rooms.set(seater.roomId, { id: seater.roomId, name: seater.roomName, block: seater.block });
    }
  }

  return {
    blocks: [...blocks].sort((a, b) => a.localeCompare(b)),
    rooms: [...rooms.values()].sort((a, b) => `${a.block}${a.name}`.localeCompare(`${b.block}${b.name}`)),
    classes: [...classes].sort((a, b) => a.localeCompare(b)),
  };
}
