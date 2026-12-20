/**
 * Seating chart workbook import.
 *
 * Parses seating rows classified from Auto Setup uploads into the workspace's
 * own arrangement records. Rooms are never created or modified here — only the
 * rooms already configured in the workspace are used.
 */

import type { Room, SingleSeater, Student } from '@/types';
import type { ParsedSeatingRow } from '@/services/excel/uploadClassifier';
import { seatLabel } from '@/utils/seating';
import { newId, nowIso } from '@/utils/id';

function norm(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function firstNumber(value: string): number | null {
  const match = value.match(/\d+/);
  if (!match) return null;
  const parsed = Number.parseInt(match[0]!, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Convert a workbook bench label ("3", "B3", "Bench 3") to a 0-based index. */
export function parseBenchIndex(value: string | undefined): number {
  const raw = (value ?? '').trim();
  if (!raw) return 0;
  const num = firstNumber(raw);
  return num === null ? 0 : Math.max(0, num - 1);
}

/** Convert a workbook seat label ("S2", "B3-S2", "2") to a 0-based index. */
export function parseSeatIndex(value: string | undefined): number {
  const raw = (value ?? '').trim();
  if (!raw) return 0;
  const explicit = raw.match(/s\s*[-_.:]?\s*(\d+)/i);
  const num = explicit ? Number.parseInt(explicit[1]!, 10) : firstNumber(raw);
  return num === null ? 0 : Math.max(0, num - 1);
}

function roomMatches(room: Room, row: ParsedSeatingRow): boolean {
  const rowRoom = norm(row.room);
  if (!rowRoom) return false;
  const names = [norm(room.name), norm(room.roomNumber)];
  if (!names.includes(rowRoom)) return false;
  const rowBlock = norm(row.block);
  if (!rowBlock) return true;
  return norm(room.block) === rowBlock;
}

export function findRoomForSeatingRow(rooms: Room[], row: ParsedSeatingRow): Room | undefined {
  return rooms.find((room) => roomMatches(room, row));
}

export interface BuildImportedSeatersInput {
  rows: ParsedSeatingRow[];
  students: Student[];
  rooms: Room[];
  examSessionId: string;
  version: number;
  assignedBy: string;
  assignedAt?: string;
}

function rollKey(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Convert parsed seating rows into `SingleSeater` records. Students already in
 * the dataset are linked by roll number; rows not present in the dataset are
 * still seated using their workbook identity so no chart row is lost. Rows
 * pointing at a room that does not exist in the workspace are skipped.
 */
export function buildImportedSeaters(input: BuildImportedSeatersInput): SingleSeater[] {
  const studentByRoll = new Map<string, Student>();
  for (const student of input.students) {
    const key = rollKey(student.registerNumber);
    if (key && !studentByRoll.has(key)) studentByRoll.set(key, student);
  }

  const usedSeats = new Map<string, Set<number>>();
  const timestamp = input.assignedAt ?? nowIso();
  const seaters: SingleSeater[] = [];

  input.rows.forEach((row, index) => {
    const room = findRoomForSeatingRow(input.rooms, row);
    if (!room) return;

    const bench = parseBenchIndex(row.bench || row.seat);
    const seatSet = usedSeats.get(`${room.id}:${bench}`) ?? new Set<number>();
    let seat = parseSeatIndex(row.seat);
    while (seatSet.has(seat)) seat += 1;
    seatSet.add(seat);
    usedSeats.set(`${room.id}:${bench}`, seatSet);

    const student = studentByRoll.get(rollKey(row.registerNumber));
    seaters.push({
      id: newId(),
      studentId: student?.id ?? `imported-${rollKey(row.registerNumber) || index}`,
      registerNumber: row.registerNumber || student?.registerNumber || '',
      studentName: row.name || student?.name || row.registerNumber,
      className: row.className || student?.className || '',
      department: student?.department,
      semester: student?.semester,
      section: student?.section,
      roomId: room.id,
      roomName: room.name,
      block: room.block,
      bench,
      seat,
      seatNumber: seatLabel(bench, seat),
      examSessionId: input.examSessionId,
      version: input.version,
      assignedAt: timestamp,
      assignedBy: input.assignedBy,
      isManualOverride: true,
    });
  });

  return seaters;
}
