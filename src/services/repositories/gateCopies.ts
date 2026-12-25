import { getAll, getById, putRecord, deleteRecord, STORES } from '@/services/db';
import type { GateCopyConfig } from '@/types';
import { newId, nowIso } from '@/utils/id';

export async function listGateCopyConfigs(): Promise<GateCopyConfig[]> {
  const all = await getAll(STORES.GATE_COPY_CONFIGS);
  return [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getGateCopyConfig(id: string): Promise<GateCopyConfig | undefined> {
  return getById(STORES.GATE_COPY_CONFIGS, id);
}

export async function saveGateCopyConfig(
  input: Omit<GateCopyConfig, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<GateCopyConfig> {
  const now = nowIso();
  const existing = input.id ? await getById(STORES.GATE_COPY_CONFIGS, input.id) : undefined;
  const record: GateCopyConfig = {
    id: input.id ?? newId(),
    name: (input.name || '').trim() || 'Gate Copy',
    department: input.department,
    term: input.term ?? existing?.term ?? 'WINTER',
    studentsPerBench: (input.studentsPerBench === 2 ? 2 : 1),
    courseYear: (input.courseYear || '').trim() || undefined,
    block: (input.block || '').trim() || undefined,
    blocks: Array.isArray((input as any).blocks) ? (input as any).blocks.filter(Boolean) : undefined,
    room: ((input as any).room || '').trim() || undefined,
    rooms: Array.isArray((input as any).rooms) ? (input as any).rooms.filter(Boolean) : undefined,
    date: input.date || '',
    fromTime: input.fromTime || '',
    toTime: input.toTime || '',
    academicYear: input.academicYear?.trim() || undefined,
    studentDatasetTemplateId: ((input as any).studentDatasetTemplateId || (existing as any)?.studentDatasetTemplateId || '').trim() || undefined,
    dataRows: Array.isArray((input as any).dataRows) ? (input as any).dataRows : (existing as any)?.dataRows,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    createdBy: input.createdBy ?? existing?.createdBy,
  };
  await putRecord(STORES.GATE_COPY_CONFIGS, record);
  return record;
}

export async function deleteGateCopyConfig(id: string): Promise<void> {
  await deleteRecord(STORES.GATE_COPY_CONFIGS, id);
}
