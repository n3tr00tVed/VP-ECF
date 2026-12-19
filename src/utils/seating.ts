/**
 * Pure seating helpers shared by the seating engine, the visual chart and the
 * document engine. Kept free of persistence so they are trivially testable.
 *
 * Seat positions (bench + seat indices and their derived seat labels) are
 * internal bookkeeping only: the workspace UI surfaces bench numbers, never
 * seat numbers or seat labels.
 */

import type { Room } from '@/types';

/** Number of usable seats in a room. */
export function roomCapacity(room: Pick<Room, 'benches' | 'seatsPerBench' | 'capacity'>): number {
  const derived = Math.max(0, room.benches) * Math.max(0, room.seatsPerBench);
  return Math.min(derived > 0 ? derived : room.capacity, room.capacity > 0 ? room.capacity : derived);
}

/** Human-readable bench number (1-indexed). */
export function benchLabel(benchIndex: number): string {
  return String(benchIndex + 1);
}

/** Serial seat number within a room (1-indexed across all benches). */
export function serialSeatNumber(benchIndex: number, seatIndex: number, seatsPerBench: number): number {
  return benchIndex * seatsPerBench + seatIndex + 1;
}

/**
 * Stable, human-readable seat label, e.g. "B3-S2" (both 1-indexed).
 *
 * Internal bookkeeping only — it feeds `SingleSeater.seatNumber` for the
 * engine, validation and audit records. The workspace UI never renders it;
 * user-facing positions are described with `benchLabel` instead.
 */
export function seatLabel(benchIndex: number, seatIndex: number): string {
  return `B${benchIndex + 1}-S${seatIndex + 1}`;
}

export interface GridSeat {
  bench: number;
  seat: number;
  seatNumber: string;
  serial: number;
}

/** Build the ordered list of physical seat positions for a room. */
export function buildSeatPositions(room: Pick<Room, 'benches' | 'seatsPerBench'>): GridSeat[] {
  const positions: GridSeat[] = [];
  for (let bench = 0; bench < room.benches; bench++) {
    for (let seat = 0; seat < room.seatsPerBench; seat++) {
      positions.push({
        bench,
        seat,
        seatNumber: seatLabel(bench, seat),
        serial: serialSeatNumber(bench, seat, room.seatsPerBench),
      });
    }
  }
  return positions;
}

/**
 * Detect duplicate seat assignments (same room + bench + seat, or same student
 * assigned twice) within a set of seaters.
 */
export function findDuplicateAssignments(
  seaters: Array<{ studentId: string; roomId: string; bench: number; seat: number }>
): { duplicateSeats: string[]; duplicateStudents: string[] } {
  const seatKeys = new Map<string, number>();
  const studentKeys = new Map<string, number>();
  const duplicateSeats = new Set<string>();
  const duplicateStudents = new Set<string>();

  for (const seater of seaters) {
    const seatKey = `${seater.roomId}:${seater.bench}:${seater.seat}`;
    seatKeys.set(seatKey, (seatKeys.get(seatKey) ?? 0) + 1);
    studentKeys.set(seater.studentId, (studentKeys.get(seater.studentId) ?? 0) + 1);
  }
  for (const [key, count] of seatKeys) if (count > 1) duplicateSeats.add(key);
  for (const [key, count] of studentKeys) if (count > 1) duplicateStudents.add(key);

  return { duplicateSeats: [...duplicateSeats], duplicateStudents: [...duplicateStudents] };
}

/** Deterministic 32-bit hash used to seed reproducible shuffles. */
export function hashSeed(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Small deterministic PRNG (mulberry32) for reproducible seating. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleDeterministic<T>(items: T[], seed: number): T[] {
  const rng = createRng(seed);
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}
