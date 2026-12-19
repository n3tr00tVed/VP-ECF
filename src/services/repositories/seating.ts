/**
 * Seating arrangement repository.
 *
 * Every mutation creates a new immutable version; historical arrangements are
 * never overwritten. When a new version is saved, documents generated from
 * older versions are flagged as outdated.
 */

import { deleteRecord, getAll, getById, getByIndex, putRecord, STORES } from '@/services/db';
import type {
  Room,
  SeatingArrangement,
  SeatingMetadata,
  SeatingStrategy,
  SeatingStrategyConfig,
  SeatingVersion,
  SingleSeater,
  VersionChangeType,
} from '@/types';
import { newId, nowIso } from '@/utils/id';
import { markDocumentsOutdated } from './documents';

/** Derive arrangement statistics from the seaters and the rooms they use. */
export function computeSeatingMetadata(seaters: SingleSeater[], rooms: Room[]): SeatingMetadata {
  const roomMap = new Map(rooms.map((room) => [room.id, room]));
  const perRoom = new Map<string, number>();
  const classDist: Record<string, number> = {};
  const sectionDist: Record<string, number> = {};

  for (const seater of seaters) {
    perRoom.set(seater.roomId, (perRoom.get(seater.roomId) ?? 0) + 1);
    classDist[seater.className] = (classDist[seater.className] ?? 0) + 1;
    if (seater.section) sectionDist[seater.section] = (sectionDist[seater.section] ?? 0) + 1;
  }

  const roomsUsed = [...perRoom.entries()].map(([roomId, assigned]) => {
    const room = roomMap.get(roomId);
    const capacity = room?.capacity ?? assigned;
    return {
      roomId,
      roomName: room?.name ?? roomId,
      block: room?.block ?? '',
      capacity,
      assigned,
      utilization: capacity > 0 ? Math.round((assigned / capacity) * 100) : 0,
    };
  });

  const totalCapacity = roomsUsed.reduce((sum, usage) => sum + usage.capacity, 0);
  return {
    totalStudents: seaters.length,
    totalRooms: roomsUsed.length,
    roomsUsed,
    classNameDistribution: classDist,
    departmentDistribution: classDist,
    sectionDistribution: sectionDist,
    emptySeats: Math.max(0, totalCapacity - seaters.length),
    utilizationPercentage: totalCapacity > 0 ? Math.round((seaters.length / totalCapacity) * 100) : 0,
  };
}

export async function listArrangements(examSessionId: string): Promise<SeatingArrangement[]> {
  const arrangements = await getByIndex(STORES.SEATING_ARRANGEMENTS, 'examSessionId', examSessionId);
  return arrangements.sort((a, b) => b.version - a.version);
}

export async function getLatestArrangement(examSessionId: string): Promise<SeatingArrangement | undefined> {
  const arrangements = await listArrangements(examSessionId);
  return arrangements[0];
}

export async function getArrangement(id: string): Promise<SeatingArrangement | undefined> {
  return getById(STORES.SEATING_ARRANGEMENTS, id);
}

export async function listSeatingVersions(arrangementId: string): Promise<SeatingVersion[]> {
  const versions = await getByIndex(STORES.SEATING_VERSIONS, 'arrangementId', arrangementId);
  return versions.sort((a, b) => b.version - a.version);
}

export interface SaveArrangementInput {
  examSessionId: string;
  seaters: SingleSeater[];
  strategy: SeatingStrategy;
  strategyConfig: SeatingStrategyConfig;
  metadata: SeatingMetadata;
  generatedBy: string;
  changeType: VersionChangeType;
  changeDescription: string;
  locked?: boolean;
}

/**
 * Persist a new arrangement version. Returns the created arrangement and, as a
 * side effect, marks documents built on older versions as outdated.
 */
export async function saveArrangement(input: SaveArrangementInput): Promise<SeatingArrangement> {
  const latest = await getLatestArrangement(input.examSessionId);
  const version = (latest?.version ?? 0) + 1;
  const arrangementId = newId();
  const timestamp = nowIso();

  const arrangement: SeatingArrangement = {
    id: arrangementId,
    examSessionId: input.examSessionId,
    version,
    seaters: input.seaters,
    strategy: input.strategy,
    strategyConfig: input.strategyConfig,
    generatedAt: timestamp,
    generatedBy: input.generatedBy,
    metadata: input.metadata,
    locked: input.locked ?? false,
  };

  const snapshot: SeatingVersion = {
    id: newId(),
    arrangementId,
    version,
    seaters: input.seaters,
    changeType: input.changeType,
    changeDescription: input.changeDescription,
    changedBy: input.generatedBy,
    changedAt: timestamp,
    previousVersion: latest?.version ?? null,
  };

  await putRecord(STORES.SEATING_VERSIONS, snapshot);
  await putRecord(STORES.SEATING_ARRANGEMENTS, arrangement);
  await markDocumentsOutdated(input.examSessionId, version);

  return arrangement;
}

export async function setArrangementLocked(id: string, locked: boolean): Promise<void> {
  const arrangement = await getById(STORES.SEATING_ARRANGEMENTS, id);
  if (!arrangement) return;
  await putRecord(STORES.SEATING_ARRANGEMENTS, { ...arrangement, locked });
}

export async function deleteArrangement(id: string): Promise<void> {
  await deleteRecord(STORES.SEATING_ARRANGEMENTS, id);
}

export async function deleteArrangementsForExam(examSessionId: string): Promise<void> {
  const arrangements = await getByIndex(STORES.SEATING_ARRANGEMENTS, 'examSessionId', examSessionId);
  await Promise.all(arrangements.map((arrangement) => deleteArrangement(arrangement.id)));
}

export async function listAllArrangements(): Promise<SeatingArrangement[]> {
  return getAll(STORES.SEATING_ARRANGEMENTS);
}
