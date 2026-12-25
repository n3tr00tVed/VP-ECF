/** Shared row resolution for Gate Copy preview and DOCX generation. */

import type { RowContext } from './context';
import type { GateCopyConfig, Room } from '@/types';
import { buildDatasetRows, listDatasetOptions } from './studentDatasetRows';

const norm = (v: string | undefined | null) => String(v ?? '').trim().toLowerCase();

/** Expand selected room tokens to every identifier used by rooms and seating rows. */
export function expandRoomKeys(selected: string[], rooms: Room[]): Set<string> {
  const keys = new Set<string>();
  for (const token of selected) {
    const t = norm(token);
    if (!t) continue;
    keys.add(t);
    const match = rooms.find(
      (r) => norm(r.id) === t || norm(r.name) === t || norm(r.roomNumber) === t
    );
    if (match) {
      for (const v of [match.id, match.name, match.roomNumber]) keys.add(norm(v));
    }
  }
  return keys;
}

export async function resolveGateCopyRows(
  cfg: GateCopyConfig,
  baseRows: RowContext[],
  rooms: Room[]
): Promise<RowContext[]> {
  let rows = baseRows;
  const dept = norm(cfg.department);
  if (dept) rows = rows.filter((r) => norm(r.className).startsWith(dept));

  const blocks = new Set((cfg.blocks && cfg.blocks.length > 0 ? cfg.blocks : cfg.block ? [cfg.block] : []).map(norm).filter(Boolean));
  if (blocks.size > 0) rows = rows.filter((r) => blocks.has(norm(r.block)));

  const roomTokens = (cfg as any).rooms && (cfg as any).rooms.length > 0
    ? (cfg as any).rooms
    : (cfg as any).room ? [(cfg as any).room] : [];
  const roomKeys = expandRoomKeys(roomTokens, rooms);
  if (roomKeys.size > 0) rows = rows.filter((r) => roomKeys.has(norm(r.roomId)) || roomKeys.has(norm(r.room)));

  // If a Student Database is selected, build rows from that dataset instead of the arrangement.
  const datasetId = (cfg as any).studentDatasetTemplateId as string | undefined;
  if (datasetId) {
    const options = await listDatasetOptions();
    const option = options.find((o) => o.key === `template:${datasetId}` || o.key === `dataset:${datasetId}` || o.key === datasetId);
    if (!option) throw new Error('Selected student database was not found. Re-upload or choose another one.');
    const targetRooms = roomKeys.size > 0
      ? rooms.filter((r) => roomKeys.has(norm(r.id)) || roomKeys.has(norm(r.name)) || roomKeys.has(norm(r.roomNumber)))
      : rooms;
    const roomList = targetRooms.length > 0
      ? targetRooms.map((r) => ({ name: r.name || r.roomNumber, id: r.id, block: r.block, capacity: r.capacity || 40 }))
      : [{ name: 'Room', id: 'room', block: '', capacity: 1000 }];
    const byRoom = buildDatasetRows(option.students, roomList, Number(cfg.studentsPerBench ?? 1), cfg.department);
    rows = [...byRoom.values()].flat();
  }

  return rows;
}
