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

function normBlock(v: string | undefined | null) {
  return norm(v).replace(/\s*block\s*/g, ' ').replace(/[^a-z0-9]/g, '').trim();
}
function blockMatches(rowBlock: string | undefined, selected: Set<string>) {
  const rb = norm(rowBlock);
  if (selected.has(rb)) return true;
  const rbn = normBlock(rowBlock);
  for (const s of selected) {
    if (normBlock(s) === rbn && rbn) return true;
    // also allow "V" matching "V Block" / "V-Block"
    if (rbn && (rbn === normBlock(s) || rb.startsWith(norm(s)) || norm(s).startsWith(rb))) return true;
  }
  return false;
}

export async function resolveGateCopyRows(
  cfg: GateCopyConfig,
  baseRows: RowContext[],
  rooms: Room[]
): Promise<RowContext[]> {
  let rows = baseRows;
  const dept = norm(cfg.department);
  if (dept) {
    const byDept = rows.filter((r) => norm(r.className).startsWith(dept));
    // only apply if it narrows (keeps safety) or if there are matching rows
    if (byDept.length > 0 || rows.length === 0) rows = byDept;
  }

  const blockTokens = (cfg.blocks && cfg.blocks.length > 0 ? cfg.blocks : cfg.block ? [cfg.block] : []).map(String).filter(Boolean);
  const blocks = new Set(blockTokens.map(norm).filter(Boolean));
  if (blocks.size > 0) {
    const byBlock = rows.filter((r) => blockMatches(r.block, blocks));
    // If strict block filter yields nothing but room filter may be more specific, defer to room filter.
    if (byBlock.length > 0) rows = byBlock;
    else {
      // try matching block via room records
      const blockRoomNames = new Set<string>();
      for (const rm of rooms) {
        if (blockMatches(rm.block, blocks)) {
          for (const v of [rm.id, rm.name, rm.roomNumber]) { const n = norm(v); if (n) blockRoomNames.add(n); }
        }
      }
      if (blockRoomNames.size > 0) {
        const byBlockRooms = rows.filter((r) => blockRoomNames.has(norm(r.roomId)) || blockRoomNames.has(norm(r.room)));
        if (byBlockRooms.length > 0) rows = byBlockRooms;
        // else keep rows as-is; room filter below may narrow correctly
      }
    }
  }

  const roomTokens = (cfg as any).rooms && (cfg as any).rooms.length > 0
    ? (cfg as any).rooms
    : (cfg as any).room ? [(cfg as any).room] : [];
  const roomKeys = expandRoomKeys(roomTokens, rooms);
  if (roomKeys.size > 0) {
    const byRoom = rows.filter((r) => roomKeys.has(norm(r.roomId)) || roomKeys.has(norm(r.room)));
    if (byRoom.length > 0) {
      rows = byRoom;
    } else {
      // last-resort loose room match (ignore spaces/case)
      const loose = (v: string) => norm(v).replace(/[^a-z0-9]/g, '');
      const looseKeys = new Set(roomTokens.map((t: string) => loose(t)).filter(Boolean));
      const byLoose = rows.filter((r) => looseKeys.has(loose(r.room)) || looseKeys.has(loose(r.roomId)));
      if (byLoose.length > 0) rows = byLoose;
      else rows = byRoom; // empty, will surface error
    }
  }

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
