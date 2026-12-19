/**
 * Supervisor allocation repository.
 *
 * Owns two stores:
 *   - supervisionDatasets   — workbook imports (faculty master + availability)
 *   - supervisionAllocations— immutable allocation versions (one per save)
 *
 * Immutability rule mirrors seating: saving an allocation writes a NEW version;
 * restoring/regenerating never mutates an existing row.
 */

import { deleteRecord, getAll, getById, getByIndex, putRecord, STORES } from '@/services/db';
import type { SupervisionAllocation, SupervisionDataset } from '@/types';
import { newId, nowIso } from '@/utils/id';

// ---------------------------------------------------------------------------
// Datasets (imports)
// ---------------------------------------------------------------------------

export interface SupervisionDatasetMeta {
  title: string;
  dates: string[];
  departments: SupervisionDataset['departments'];
  availability: Record<string, Record<string, boolean>>;
  sourceFileName: string;
  fileHash: string;
}

export async function listSupervisionDatasets(): Promise<SupervisionDataset[]> {
  const datasets = await getAll(STORES.SUPERVISION_DATASETS);
  return datasets.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}

export async function getSupervisionDataset(id: string): Promise<SupervisionDataset | undefined> {
  return getById(STORES.SUPERVISION_DATASETS, id);
}

export async function createSupervisionDataset(meta: SupervisionDatasetMeta): Promise<SupervisionDataset> {
  const timestamp = nowIso();
  const dataset: SupervisionDataset = {
    ...meta,
    id: newId(),
    importedAt: timestamp,
    updatedAt: timestamp,
  };
  await putRecord(STORES.SUPERVISION_DATASETS, dataset);
  return dataset;
}

export async function updateSupervisionDataset(
  id: string,
  patch: Partial<SupervisionDataset>
): Promise<SupervisionDataset | undefined> {
  const existing = await getById(STORES.SUPERVISION_DATASETS, id);
  if (!existing) return undefined;
  const updated: SupervisionDataset = { ...existing, ...patch, updatedAt: nowIso() };
  await putRecord(STORES.SUPERVISION_DATASETS, updated);
  return updated;
}

export async function deleteSupervisionDataset(id: string): Promise<void> {
  await deleteRecord(STORES.SUPERVISION_DATASETS, id);
}

// ---------------------------------------------------------------------------
// Allocations (immutable versions)
// ---------------------------------------------------------------------------

export interface SupervisionAllocationDraft {
  datasetId: string;
  examSessionId: string;
  date: string;
  session: string;
  dateLabel: string;
  assignments: SupervisionAllocation['assignments'];
  createdBy: string;
}

export async function listAllocations(datasetId: string, examSessionId?: string): Promise<SupervisionAllocation[]> {
  const rows = examSessionId
    ? await getByIndex(STORES.SUPERVISION_ALLOCATIONS, 'examSessionId', examSessionId)
    : await getByIndex(STORES.SUPERVISION_ALLOCATIONS, 'datasetId', datasetId);
  const scoped = rows.filter((row) => row.datasetId === datasetId);
  return scoped.sort(
    (a, b) => b.date.localeCompare(a.date) || b.version - a.version
  );
}

/** The newest allocation for a dataset + exam pair (or `undefined`). */
export async function getLatestAllocation(
  datasetId: string,
  examSessionId: string
): Promise<SupervisionAllocation | undefined> {
  const rows = await listAllocations(datasetId, examSessionId);
  return rows[0];
}

/** Highest version saved so far for a dataset + exam pair (0 = none). */
export async function nextAllocationVersion(datasetId: string, examSessionId: string): Promise<number> {
  const rows = await listAllocations(datasetId, examSessionId);
  return rows.reduce((max, row) => Math.max(max, row.version), 0) + 1;
}

/** Saves an allocation as a NEW version (never mutates an existing row). */
export async function saveAllocation(draft: SupervisionAllocationDraft): Promise<SupervisionAllocation> {
  const timestamp = nowIso();
  const version = await nextAllocationVersion(draft.datasetId, draft.examSessionId);
  const allocation: SupervisionAllocation = {
    id: newId(),
    datasetId: draft.datasetId,
    examSessionId: draft.examSessionId,
    date: draft.date,
    session: draft.session,
    dateLabel: draft.dateLabel,
    assignments: draft.assignments,
    version,
    createdAt: timestamp,
    createdBy: draft.createdBy,
    updatedAt: timestamp,
  };
  await putRecord(STORES.SUPERVISION_ALLOCATIONS, allocation);
  return allocation;
}

export async function deleteAllocation(id: string): Promise<void> {
  await deleteRecord(STORES.SUPERVISION_ALLOCATIONS, id);
}

/**
 * How many supervisions each faculty member already carries across the dataset
 * (every saved allocation version counts; balancing uses the latest snapshot).
 */
export async function supervisionCounts(datasetId: string, examSessionId?: string): Promise<Record<string, number>> {
  const rows = await listAllocations(datasetId, examSessionId);
  // Only the latest version of each exam session counts towards balance.
  const latestByExam = new Map<string, SupervisionAllocation>();
  for (const row of rows) {
    const current = latestByExam.get(row.examSessionId);
    if (!current || row.version > current.version) latestByExam.set(row.examSessionId, row);
  }
  const counts: Record<string, number> = {};
  for (const allocation of latestByExam.values()) {
    for (const assignment of allocation.assignments) {
      counts[assignment.facultyId] = (counts[assignment.facultyId] ?? 0) + 1;
    }
  }
  return counts;
}
