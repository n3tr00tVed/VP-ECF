/** Block and room repository. Rooms are the capacity source for seating. */

import { deleteRecord, getAll, getById, getByIndex, putRecord, STORES } from '@/services/db';
import type { Block, Room } from '@/types';
import { newId, nowIso } from '@/utils/id';

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export async function listBlocks(): Promise<Block[]> {
  const blocks = await getAll(STORES.BLOCKS);
  return blocks.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createBlock(name: string, description?: string): Promise<Block> {
  const timestamp = nowIso();
  const block: Block = { id: newId(), name, description, createdAt: timestamp, updatedAt: timestamp };
  await putRecord(STORES.BLOCKS, block);
  return block;
}

export async function deleteBlock(id: string): Promise<void> {
  await deleteRecord(STORES.BLOCKS, id);
}

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

export type RoomDraft = Omit<Room, 'id' | 'createdAt' | 'updatedAt'>;

export async function listRooms(): Promise<Room[]> {
  const rooms = await getAll(STORES.ROOMS);
  return rooms.sort((a, b) => `${a.block}${a.roomNumber}`.localeCompare(`${b.block}${b.roomNumber}`));
}

export async function listActiveRooms(): Promise<Room[]> {
  // Booleans are not valid IndexedDB keys, so availability is filtered in memory.
  const rooms = await getAll(STORES.ROOMS);
  return rooms.filter((room) => room.isActive);
}

export async function listRoomsByBlock(block: string): Promise<Room[]> {
  return getByIndex(STORES.ROOMS, 'block', block);
}

export async function getRoom(id: string): Promise<Room | undefined> {
  return getById(STORES.ROOMS, id);
}

export async function createRoom(draft: RoomDraft): Promise<Room> {
  const timestamp = nowIso();
  const room: Room = { ...draft, id: newId(), createdAt: timestamp, updatedAt: timestamp };
  await putRecord(STORES.ROOMS, room);
  return room;
}

export async function updateRoom(id: string, patch: Partial<RoomDraft>): Promise<Room | undefined> {
  const existing = await getById(STORES.ROOMS, id);
  if (!existing) return undefined;
  const updated: Room = { ...existing, ...patch, updatedAt: nowIso() };
  await putRecord(STORES.ROOMS, updated);
  return updated;
}

export async function deleteRoom(id: string): Promise<void> {
  await deleteRecord(STORES.ROOMS, id);
}

export async function getRoomsByIds(ids: string[]): Promise<Room[]> {
  const rooms = await Promise.all(ids.map((id) => getRoom(id)));
  return rooms.filter((room): room is Room => Boolean(room));
}
