/**
 * Supervisor allocation engine.
 *
 * The college supervision workbook ("Supervision Chart … .xlsx") carries two
 * worksheets:
 *   - Sheet1            — the availability sheet where the changes are made
 *   - a filled chart    — the printed supervision chart with ✓ marks
 *
 * Import parses Sheet1 (preferred — it is authoritative for the faculty
 * master); every other sheet is scanned as a fallback source for faculty rows
 * and as the source of ✓ availability marks when Sheet1 has none. Allocation
 * then assigns faculty to exam rooms based on availability and balances each
 * teacher's total supervisions — deterministically, in workbook order.
 */

import * as XLSX from 'xlsx';
import type { Room, SupervisionDataset, SupervisionDepartmentGroup } from '@/types';
import { newId } from '@/utils/id';
import { inspectZipSafety } from '@/utils/security';

/** Safety bounds: a supervision chart is a handful of departments, not a dataset. */
const MAX_SUPERVISION_ROWS = 5_000;
const MAX_SUPERVISION_COLUMNS = 80;

/** One parsed import, ready for `createSupervisionDataset`. */
export interface ParsedSupervisionWorkbook {
  title: string;
  /** Availability column labels parsed from the header rows (e.g. "21-Sep"). */
  dates: string[];
  departments: SupervisionDepartmentGroup[];
  /** facultyId -> { dateLabel -> available }. Absent entries = not available. */
  availability: Record<string, Record<string, boolean>>;
}

/** Contents of one scanned department block. */
interface ParsedBlock {
  title: string;
  dates: string[];
  rows: ParsedRow[];
}

interface ParsedRow {
  srNo: number;
  name: string;
  department: string;
  marks: Record<string, boolean>;
}

const HEADER_CELL = /^(sr\.?\s*no\.?|name of faculty|deparment|department)$/i;
const TITLE_CELL = /supervision/i;

/** True for non-empty availability marks ("✓", "x", numbers…). */
function isMarked(value: unknown): boolean {
  const text = String(value ?? '').trim();
  return text.length > 0 && text !== '-' && text !== '/';
}

function sameLabel(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Parse one worksheet into blocks (title + header + faculty rows). */
function scanSheet(matrix: string[][]): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let current: ParsedBlock | null = null;
  let dates: string[] = [];

  for (const raw of matrix) {
    const cells = raw.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim());
    if (!cells.some(Boolean)) continue;

    const text = cells.filter(Boolean).join(' ');
    // A title row names the supervision chart; the table header also mentions
    // "Total N.o of Supervisions", so exclude header-shaped rows.
    const isTableHeader = /name of faculty|sr\.?\s*no\.?|total/i.test(text);
    if (TITLE_CELL.test(text) && !isTableHeader) {
      const visible = cells.filter(Boolean);
      // The title may wrap into the next row; keep this row's text.
      current = { title: visible.join(' '), dates: [], rows: [] };
      blocks.push(current);
      continue;
    }
    if (!current) continue;

    if (/name of faculty/i.test(text)) {
      const labels: string[] = [];
      for (const cell of cells) {
        if (!cell) continue;
        if (HEADER_CELL.test(cell)) continue;
        if (/total/i.test(cell)) break;
        labels.push(cell);
      }
      dates = labels;
      current.dates = [...labels];
      continue;
    }

    const [srCell, nameCell, departmentCell, ...rest] = cells;
    const sr = Number.parseInt(srCell, 10);
    if (!Number.isFinite(sr) || sr <= 0) continue;
    if (!nameCell || /^total/i.test(nameCell)) continue;

    const marks: Record<string, boolean> = {};
    for (let index = 0; index < dates.length; index += 1) {
      const label = dates[index];
      if (!label || /total/i.test(label)) break;
      marks[label] = isMarked(rest[index]);
    }
    current.rows.push({ srNo: sr, name: nameCell, department: departmentCell, marks });
  }

  return blocks.filter((block) => block.rows.length > 0);
}

function sheetToMatrix(workbook: XLSX.WorkBook, name: string): string[][] {
  const sheet = workbook.Sheets[name];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: true, defval: '' });
}

/** Group parsed rows by the department column, preserving workbook order. */
function groupByDepartment(
  blocks: ParsedBlock[]
): { departments: SupervisionDepartmentGroup[]; rows: ParsedRow[] } {
  const departments: SupervisionDepartmentGroup[] = [];
  const rows: ParsedRow[] = [];
  // The college sheet repeats one block per department (TE, IF, CO …), each
  // with its own title + header row — merge them all, in sheet order.
  for (const block of blocks) {
    for (const row of block.rows) {
      rows.push(row);
      const code = row.department || 'General';
      let group = departments.find((entry) => sameLabel(entry.department, code));
      if (!group) {
        group = { department: code, faculties: [] };
        departments.push(group);
      }
      group.faculties.push({
        id: newId(),
        srNo: row.srNo,
        name: row.name,
        department: code,
      });
    }
  }
  return { departments, rows };
}

/** Detect the ZIP magic bytes that identify an `.xlsx` container. */
function isZipContainer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const bytes = new Uint8Array(buffer, 0, 4);
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

/**
 * Read the supervision workbook.
 *
 * Throws a descriptive error when the college structure is not recognisable.
 */
export function parseSupervisionWorkbook(buffer: ArrayBuffer): ParsedSupervisionWorkbook {
  // `.xlsx` is a ZIP container; reject smuggled macros and ZIP bombs before
  // SheetJS inflates any member. Legacy `.xls` uploads are refused upstream.
  if (isZipContainer(buffer)) {
    const zip = inspectZipSafety(buffer);
    if (!zip.ok) throw new Error(zip.error);
  }

  const workbook = XLSX.read(buffer, { type: 'array', cellFormula: false });
  if (workbook.SheetNames.length === 0) {
    throw new Error('That workbook has no worksheets to import.');
  }
  if (workbook.vbaraw) {
    throw new Error('This workbook contains VBA macros and cannot be imported.');
  }

  for (const name of workbook.SheetNames) {
    const reference = workbook.Sheets[name]?.['!ref'];
    if (!reference) continue;
    const range = XLSX.utils.decode_range(reference);
    if (range.e.r - range.s.r + 1 > MAX_SUPERVISION_ROWS || range.e.c - range.s.c + 1 > MAX_SUPERVISION_COLUMNS) {
      throw new Error(
        `The "${name}" sheet is larger than a supervision chart should be. Import the college supervision workbook, not a student list.`
      );
    }
  }

  const scans = workbook.SheetNames.map((name) => ({ name, blocks: scanSheet(sheetToMatrix(workbook, name)) })).filter(
    (scan) => scan.blocks.length > 0
  );

  if (scans.length === 0) {
    throw new Error(
      'No faculty blocks were found. The workbook must follow the college format for supervision: a title row containing "Supervision" above "Sr. No. | Name of Faculty | Deparment | dates".'
    );
  }

  // Sheet1 is the worksheet where changes are made — prefer it as the master.
  const master =
    scans.find((scan) => /^sheet\s*1$/i.test(scan.name)) ??
    scans.slice().sort((a, b) => b.blocks.length - a.blocks.length)[0];

  const parsed = groupByDepartment(master.blocks);

  // Availability: union of ✓ marks across ALL sheets. Sheet1's own marks are
  // authoritative when present; other sheets fill in what Sheet1 omits.
  const availability: Record<string, Record<string, boolean>> = {};
  const idByFaculty = new Map<string, string>();
  for (const group of parsed.departments) {
    for (const faculty of group.faculties) {
      idByFaculty.set(keyOf(faculty.department, faculty.name), faculty.id);
      availability[faculty.id] = {};
    }
  }

  for (const scan of scans) {
    for (const block of scan.blocks) {
      for (const row of block.rows) {
        if (!Object.values(row.marks).some(Boolean)) continue;
        const facultyId = idByFaculty.get(keyOf(row.department, row.name));
        if (!facultyId) continue;
        for (const [label, marked] of Object.entries(row.marks)) {
          if (marked) availability[facultyId]![label] = true;
        }
      }
    }
  }

  const title = master.blocks[0]!.title;
  const dates = [...new Set(master.blocks.flatMap((block) => block.dates))];

  return { title, dates, departments: parsed.departments, availability };
}

function keyOf(department: string, name: string): string {
  return `${department.toLowerCase()}|${normaliseName(name)}`;
}

/**
 * Match faculty names across the two worksheets. The workbook spells the same
 * name differently per sheet ("Ms.Kirthi Gupta" / "Ms. Kirthi Gupta"), so
 * matching strips punctuation and whitespace, not just case.
 */
function normaliseName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// ---------------------------------------------------------------------------
// Allocation
// ---------------------------------------------------------------------------

export interface SupervisionCandidate {
  facultyId: string;
  name: string;
  department: string;
  /** Workbook position: department order, then Sr. No. */
  order: number;
  /** Supervisions already carried (latest allocation per exam session). */
  load: number;
}

export interface SupervisionAssignPlan {
  /** One faculty per room, in room order. */
  roomAssignments: { facultyId: string; roomId: string; roomName: string; block: string }[];
  /** Available faculty who were not given a room (relief duty). */
  relief: { facultyId: string; name: string; department: string }[];
}

/**
 * Choose supervisors for one exam session.
 *
 * Rules:
 *   1. only faculty marked available for `dateLabel` may be assigned;
 *   2. `supervisorsPerRoom` supervisors per room (1–10), or `customPerRoom[room.id]`
 *      when overridden per room/class, rooms taken in the exam's room order;
 *   3. least-loaded first (already-assigned supervisions), workbook order as
 *      the deterministic tie-break.
 */
export function allocateSupervisors(
  dataset: SupervisionDataset,
  rooms: Room[],
  dateLabel: string,
  existingLoad: Record<string, number> = {},
  supervisorsPerRoom = 1,
  customPerRoom?: Record<string, number>,
  departmentFilter?: string,
  allocationMode: 'balanced' | 'random' = 'random'
): SupervisionAssignPlan {
  const clampCount = (value: number) =>
    Math.min(10, Math.max(1, Number.isFinite(value) ? Math.floor(value) : 1));
  const defaultPerRoom = clampCount(supervisorsPerRoom);
  const countForRoom = (roomId: string) =>
    customPerRoom && customPerRoom[roomId] !== undefined ? clampCount(customPerRoom[roomId]) : defaultPerRoom;
  const deptNeedle = departmentFilter?.trim().toLowerCase();
  const available = dataset.departments
    .flatMap((group, groupIndex) =>
      group.faculties
        .filter((faculty) => !deptNeedle || (faculty.department || group.department || '').trim().toLowerCase() === deptNeedle || (group.department || '').trim().toLowerCase() === deptNeedle)
        .map((faculty) => ({
        facultyId: faculty.id,
        name: faculty.name,
        department: faculty.department || group.department,
        order: groupIndex * 1000 + faculty.srNo,
        load: existingLoad[faculty.id] ?? 0,
        available: Boolean(dataset.availability[faculty.id]?.[dateLabel]),
      }))
    )
    .filter((candidate) => candidate.available);

  if (available.length === 0) {
    throw new Error(`No faculty member is marked available on "${dateLabel}"${deptNeedle ? ` for department "${departmentFilter}".` : '.'}`);
  }
  if (rooms.length === 0) {
    throw new Error('The selected examination has no rooms to supervise.');
  }
  const needed = rooms.reduce((sum, room) => sum + countForRoom(room.id), 0);
  if (available.length < needed) {
    throw new Error(
      `${needed} supervisor slot(s) are needed across ${rooms.length} room(s) but only ${available.length} faculty member(s) are available on "${dateLabel}".`
    );
  }

  if (allocationMode === 'random') {
    for (let i = available.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = available[i]!;
      available[i] = available[j]!;
      available[j] = tmp;
    }
  } else {
    available.sort((a, b) => a.load - b.load || a.order - b.order);
  }

  const roomAssignments: { facultyId: string; roomId: string; roomName: string; block: string }[] = [];
  const assigned = new Set<string>();
  for (const room of rooms) {
    const roomSlots = countForRoom(room.id);
    for (let slot = 0; slot < roomSlots; slot += 1) {
      const candidate = available.find((c) => !assigned.has(c.facultyId));
      if (!candidate) break;
      assigned.add(candidate.facultyId);
      roomAssignments.push({
        facultyId: candidate.facultyId,
        roomId: room.id,
        roomName: room.name,
        block: room.block,
      });
    }
  }

  const relief = available
    .filter((candidate) => !assigned.has(candidate.facultyId))
    .map((candidate) => ({ facultyId: candidate.facultyId, name: candidate.name, department: candidate.department }));

  return { roomAssignments, relief };
}
