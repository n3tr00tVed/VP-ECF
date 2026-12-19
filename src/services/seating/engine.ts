/**
 * Deterministic seating engine.
 *
 * The engine is deliberately pure: given a set of students, a set of rooms and
 * a strategy configuration it produces a fully reproducible set of seat
 * assignments. Persistence, versioning and audit live in
 * `@/services/repositories/seating`; this module never touches storage, which
 * keeps it trivially unit-testable and safe to call during previews.
 *
 * Rules that must never be broken:
 *   - A student is never silently dropped: anything that does not fit is
 *     returned in `unassigned`.
 *   - The same inputs always produce the same output (only `mixed_class`
 *     shuffles, and it is seeded deterministically).
 */

import type { Room, SeatingStrategyConfig, SingleSeater, Student } from '@/types';
import type { GridSeat } from '@/utils/seating';
import {
  buildSeatPositions,
  findDuplicateAssignments,
  hashSeed,
  roomCapacity,
  seatLabel,
  shuffleDeterministic,
} from '@/utils/seating';
import { newId, nowIso } from '@/utils/id';

// ---------------------------------------------------------------------------
// Public contracts
// ---------------------------------------------------------------------------

export interface GenerateSeatingInput {
  students: Student[];
  rooms: Room[];
  config: SeatingStrategyConfig;
  examSessionId: string;
  assignedBy: string;
  version: number;
}

export interface GenerateSeatingResult {
  seaters: SingleSeater[];
  unassigned: Student[];
  overflow: number;
  usedRooms: Room[];
}

export interface SeatingValidation {
  errors: string[];
  warnings: string[];
  unassignedStudents: Student[];
  duplicateSeats: string[];
  duplicateStudents: string[];
  capacityOverflow: number;
  availableSeats: number;
  eligibleStudents: number;
  assignedStudents: number;
}

export interface RoomSelection {
  rooms: Room[];
  capacity: number;
}

/** A physical seat, used by the chart to remember the currently focused seat. */
export interface SeatSelection {
  roomId: string;
  bench: number;
  seat: number;
  seatNumber: string;
}

/**
 * Payload emitted when a seat cell of the visual chart is activated. Carries the
 * occupant (when there is one) so the page can decide between select / move /
 * swap without re-deriving the seat from the room geometry.
 */
export interface SeatCellSelection {
  bench: number;
  seat: number;
  seatNumber: string;
  serial: number;
  seater?: SingleSeater;
}

export interface MoveStudentTarget {
  roomId: string;
  bench: number;
  seat: number;
}

export interface MoveStudentMeta {
  /** Denormalised room name for the new seater row. */
  roomName: string;
  /** Denormalised block for the new seater row. */
  block: string;
  assignedBy: string;
  /** Next arrangement version this edit will be saved as. */
  version: number;
  /** ISO timestamp override; defaults to `nowIso()`. */
  assignedAt?: string;
  /** Free-text audit reason for the move. */
  reason?: string;
}

export interface MoveStudentResult {
  seaters: SingleSeater[];
  error?: string;
}

/** Fallback bucket for students whose class attribute is missing. */
const NO_CLASS = 'Unassigned class';

// ---------------------------------------------------------------------------
// Room selection
// ---------------------------------------------------------------------------

function compareNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function compareRooms(a: Room, b: Room): number {
  const byBlock = compareNatural(a.block, b.block);
  if (byBlock !== 0) return byBlock;
  const byNumber = compareNatural(a.roomNumber, b.roomNumber);
  if (byNumber !== 0) return byNumber;
  return a.id.localeCompare(b.id);
}

/** Seats a single room may contribute, honouring an optional per-room cap. */
export function effectiveRoomCapacity(room: Room, maxPerRoom?: number): number {
  const capacity = roomCapacity(room);
  if (maxPerRoom !== undefined && maxPerRoom > 0) return Math.min(maxPerRoom, capacity);
  return capacity;
}

/**
 * Pick the active rooms that will host the students, in a deterministic order
 * (block, then room number). Rooms are added until the collected capacity can
 * seat every student — `maxPerRoom` lowers the contribution of each room and
 * therefore spreads students across more rooms.
 */
export function selectRoomsForStudents(
  students: Student[],
  rooms: Room[],
  config: SeatingStrategyConfig
): RoomSelection {
  const available = rooms
    .filter((room) => room.isActive)
    .slice()
    .sort(compareRooms);

  const selected: Room[] = [];
  let capacity = 0;

  for (const room of available) {
    if (capacity >= students.length) break;
    const seats = effectiveRoomCapacity(room, config.maxPerRoom);
    if (seats <= 0) continue;
    selected.push(room);
    capacity += seats;
  }

  return { rooms: selected, capacity };
}

// ---------------------------------------------------------------------------
// Student ordering
// ---------------------------------------------------------------------------

function classRank(className: string, classOrder?: string[]): number {
  if (!classOrder || classOrder.length === 0) return Number.MAX_SAFE_INTEGER;
  const index = classOrder.indexOf(className);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

/** Group students by class, ordering the groups by `classOrder` then name. */
function buildClassGroups(students: Student[], classOrder?: string[]): Array<[string, Student[]]> {
  const groups = new Map<string, Student[]>();
  for (const student of students) {
    const key = student.className && student.className.trim() ? student.className : NO_CLASS;
    const bucket = groups.get(key);
    if (bucket) bucket.push(student);
    else groups.set(key, [student]);
  }

  return [...groups.entries()].sort((left, right) => {
    const rankLeft = classRank(left[0], classOrder);
    const rankRight = classRank(right[0], classOrder);
    if (rankLeft !== rankRight) return rankLeft - rankRight;
    return compareNatural(left[0], right[0]);
  });
}

/** Keep every class contiguous (used by `keepClassesTogether`). */
function groupByClass(students: Student[], classOrder?: string[]): Student[] {
  return buildClassGroups(students, classOrder).flatMap(([, group]) => group);
}

/** Round-robin across class groups so neighbouring seats differ in class. */
function interleaveByClass(students: Student[], classOrder?: string[]): Student[] {
  const groups = buildClassGroups(students, classOrder).map(([, group]) => group);
  const longest = groups.reduce((max, group) => Math.max(max, group.length), 0);
  const result: Student[] = [];

  for (let index = 0; index < longest; index++) {
    for (const group of groups) {
      const student = group[index];
      if (student) result.push(student);
    }
  }

  return result;
}

function orderStudents(students: Student[], config: SeatingStrategyConfig, examSessionId: string): Student[] {
  const base = students.slice();
  let ordered: Student[];

  switch (config.strategy) {
    case 'register_number':
      ordered = base.slice().sort((left, right) => {
        const byRegister = compareNatural(left.registerNumber, right.registerNumber);
        if (byRegister !== 0) return byRegister;
        const byName = compareNatural(left.name, right.name);
        if (byName !== 0) return byName;
        return left.id.localeCompare(right.id);
      });
      break;

    case 'mixed_class':
      ordered = shuffleDeterministic(base, config.seed ?? hashSeed(examSessionId));
      break;

    case 'alternate_class':
      ordered = config.keepClassesTogether
        ? groupByClass(base, config.classOrder)
        : interleaveByClass(base, config.classOrder);
      break;

    case 'sequential':
    case 'custom':
    default:
      ordered = base;
      break;
  }

  if (config.keepClassesTogether && config.strategy !== 'alternate_class') {
    return groupByClass(ordered, config.classOrder);
  }

  return ordered;
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

function createSeater(
  student: Student,
  room: Room,
  position: GridSeat,
  input: Pick<GenerateSeatingInput, 'examSessionId' | 'assignedBy' | 'version'>
): SingleSeater {
  return {
    id: newId(),
    studentId: student.id,
    registerNumber: student.registerNumber,
    studentName: student.name,
    className: student.className,
    department: student.department,
    semester: student.semester,
    section: student.section,
    roomId: room.id,
    roomName: room.name,
    block: room.block,
    bench: position.bench,
    seat: position.seat,
    seatNumber: seatLabel(position.bench, position.seat),
    examSessionId: input.examSessionId,
    version: input.version,
    assignedAt: nowIso(),
    assignedBy: input.assignedBy,
    isManualOverride: false,
  };
}

/**
 * Build a complete seating plan. Seats are filled room by room, bench by bench,
 * seat by seat using the canonical `buildSeatPositions` order.
 */
export function generateSeating(input: GenerateSeatingInput): GenerateSeatingResult {
  const { students, rooms, config, examSessionId, assignedBy, version } = input;

  const ordered = orderStudents(students, config, examSessionId);

  const plan = selectRoomsForStudents(students, rooms, config)
    .rooms.map((room) => ({
      room,
      positions: buildSeatPositions(room).slice(0, effectiveRoomCapacity(room, config.maxPerRoom)),
    }))
    .filter((entry) => entry.positions.length > 0);

  const totalSlots = plan.reduce((sum, entry) => sum + entry.positions.length, 0);

  const seaters: SingleSeater[] = [];
  const usedRooms: Room[] = [];
  let cursor = 0;
  let consumed = 0;

  for (const { room, positions } of plan) {
    let roomUsed = false;

    for (let index = 0; index < positions.length; index++) {
      if (cursor >= ordered.length) break;

      const remainingStudents = ordered.length - cursor;
      const seatsAfterThis = totalSlots - consumed - 1;
      // Only leave a gap when there is spare capacity to do so.
      const skip = config.skipEmptySeats === true && index % 2 === 1 && seatsAfterThis >= remainingStudents;
      consumed++;

      if (skip) continue;

      const student = ordered[cursor]!;
      const position = positions[index]!;
      cursor++;
      seaters.push(createSeater(student, room, position, { examSessionId, assignedBy, version }));
      roomUsed = true;
    }

    if (roomUsed) usedRooms.push(room);
  }

  const unassigned = ordered.slice(cursor);

  return { seaters, unassigned, overflow: unassigned.length, usedRooms };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Independently validate any set of seaters against the student dataset and the
 * room definitions. Used both after generation and after manual edits, and by
 * the audit trail to prove a stored version is coherent.
 */
export function validateSeating(seaters: SingleSeater[], students: Student[], rooms: Room[]): SeatingValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  const { duplicateSeats, duplicateStudents } = findDuplicateAssignments(seaters);
  const roomMap = new Map(rooms.map((room) => [room.id, room]));
  const studentIds = new Set(students.map((student) => student.id));
  const seatedStudentIds = new Set(seaters.map((seater) => seater.studentId));

  for (const key of duplicateSeats) {
    const [roomId, bench, seat] = key.split(':');
    const room = roomMap.get(roomId ?? '');
    const label = seatLabel(Number(bench), Number(seat));
    errors.push(`Seat ${label} in ${room?.name ?? roomId ?? 'an unknown room'} is assigned to more than one student.`);
  }

  for (const studentId of duplicateStudents) {
    const seater = seaters.find((item) => item.studentId === studentId);
    errors.push(`${seater?.studentName ?? studentId} appears more than once in the arrangement.`);
  }

  const flaggedRooms = new Set<string>();

  for (const seater of seaters) {
    if (!studentIds.has(seater.studentId)) {
      errors.push(
        `${seater.studentName} (${seater.registerNumber}) is seated but is not part of this examination's dataset.`
      );
    }

    const room = roomMap.get(seater.roomId);
    if (!room) {
      errors.push(`${seater.studentName} is assigned to a room that no longer exists.`);
      continue;
    }

    if (!room.isActive && !flaggedRooms.has(room.id)) {
      flaggedRooms.add(room.id);
      warnings.push(`Room ${room.name} is inactive but still has students assigned.`);
    }

    const seatsPerBench = Math.max(1, room.seatsPerBench);
    const serial = seater.bench * seatsPerBench + seater.seat;
    const capacity = roomCapacity(room);
    const outsideGrid =
      seater.bench < 0 || seater.bench >= room.benches || seater.seat < 0 || seater.seat >= room.seatsPerBench;

    if (outsideGrid || serial >= capacity) {
      errors.push(
        `${seater.studentName} is placed at ${seater.seatNumber}, which is outside the capacity of ${room.name}.`
      );
    }
  }

  const unassignedStudents = students.filter((student) => !seatedStudentIds.has(student.id));
  const eligibleStudents = students.length;
  const assignedStudents = seaters.length;

  const activeRooms = rooms.filter((room) => room.isActive);
  const availableSeats = activeRooms.reduce((sum, room) => sum + roomCapacity(room), 0);
  const capacityOverflow = Math.max(0, eligibleStudents - availableSeats);

  if (eligibleStudents > 0 && activeRooms.length === 0) {
    errors.push('No active rooms are available to seat this examination.');
  }
  if (assignedStudents === 0 && eligibleStudents > 0) {
    warnings.push('No students have been seated yet.');
  }
  if (unassignedStudents.length > 0) {
    warnings.push(
      `${unassignedStudents.length} student${unassignedStudents.length === 1 ? '' : 's'} could not be seated.`
    );
  }
  const missingClass = students.filter((student) => !student.className || !student.className.trim()).length;
  if (missingClass > 0) {
    warnings.push(`${missingClass} student${missingClass === 1 ? '' : 's'} have no class assigned.`);
  }
  if (eligibleStudents > 0 && availableSeats > eligibleStudents) {
    warnings.push(
      `${availableSeats - eligibleStudents} seat${availableSeats - eligibleStudents === 1 ? '' : 's'} will remain empty.`
    );
  }

  return {
    errors,
    warnings,
    unassignedStudents,
    duplicateSeats,
    duplicateStudents,
    capacityOverflow,
    availableSeats,
    eligibleStudents,
    assignedStudents,
  };
}

// ---------------------------------------------------------------------------
// Manual edits (always return a new array — saved arrangements are immutable)
// ---------------------------------------------------------------------------

function findSeatOccupant(seaters: SingleSeater[], target: MoveStudentTarget): SingleSeater | undefined {
  return seaters.find(
    (seater) =>
      seater.roomId === target.roomId && seater.bench === target.bench && seater.seat === target.seat
  );
}

/**
 * Move a seated student to another seat. Returns a new array; the original is
 * never mutated. The moved row is flagged as a manual override so the audit
 * trail can distinguish it from generated placements.
 */
export function moveStudent(
  seaters: SingleSeater[],
  seaterId: string,
  target: MoveStudentTarget,
  meta: MoveStudentMeta
): MoveStudentResult {
  const index = seaters.findIndex((seater) => seater.id === seaterId);
  if (index === -1) {
    return { seaters, error: 'That student is no longer seated in this arrangement.' };
  }

  const current = seaters[index]!;
  const occupant = findSeatOccupant(seaters, target);
  if (occupant && occupant.id !== current.id) {
    return { seaters, error: `${occupant.studentName} already occupies ${seatLabel(target.bench, target.seat)}.` };
  }
  if (occupant && occupant.id === current.id) {
    return { seaters, error: `${current.studentName} is already seated at ${seatLabel(target.bench, target.seat)}.` };
  }

  const moved: SingleSeater = {
    ...current,
    roomId: target.roomId,
    roomName: meta.roomName,
    block: meta.block,
    bench: target.bench,
    seat: target.seat,
    seatNumber: seatLabel(target.bench, target.seat),
    version: meta.version,
    assignedAt: meta.assignedAt ?? nowIso(),
    assignedBy: meta.assignedBy,
    isManualOverride: true,
  };

  const next = seaters.slice();
  next[index] = moved;
  return { seaters: next };
}

/** Swap the seat locations of two seated students, returning a new array. */
export function swapSeaters(seaters: SingleSeater[], aId: string, bId: string): SingleSeater[] {
  const indexA = seaters.findIndex((seater) => seater.id === aId);
  const indexB = seaters.findIndex((seater) => seater.id === bId);
  if (indexA === -1 || indexB === -1 || indexA === indexB) return seaters.slice();

  const a = seaters[indexA]!;
  const b = seaters[indexB]!;

  const next = seaters.slice();
  next[indexA] = {
    ...a,
    roomId: b.roomId,
    roomName: b.roomName,
    block: b.block,
    bench: b.bench,
    seat: b.seat,
    seatNumber: b.seatNumber,
    isManualOverride: true,
  };
  next[indexB] = {
    ...b,
    roomId: a.roomId,
    roomName: a.roomName,
    block: a.block,
    bench: a.bench,
    seat: a.seat,
    seatNumber: a.seatNumber,
    isManualOverride: true,
  };
  return next;
}
