/** Examination repository. */

import { deleteRecord, getAll, getById, getByIndex, putRecord, STORES } from '@/services/db';
import type { ExamSession, ExamSessionStatus } from '@/types';
import { newId, nowIso } from '@/utils/id';

export type ExamDraft = Omit<ExamSession, 'id' | 'createdAt' | 'updatedAt'>;

export async function listExamSessions(): Promise<ExamSession[]> {
  const sessions = await getAll(STORES.EXAM_SESSIONS);
  return sessions.sort((a, b) => b.date.localeCompare(a.date));
}

export async function getExamSession(id: string): Promise<ExamSession | undefined> {
  return getById(STORES.EXAM_SESSIONS, id);
}

export async function listExamSessionsByStatus(status: ExamSessionStatus): Promise<ExamSession[]> {
  return getByIndex(STORES.EXAM_SESSIONS, 'status', status);
}

export async function createExamSession(draft: ExamDraft): Promise<ExamSession> {
  const timestamp = nowIso();
  const session: ExamSession = { ...draft, id: newId(), createdAt: timestamp, updatedAt: timestamp };
  await putRecord(STORES.EXAM_SESSIONS, session);
  return session;
}

export async function updateExamSession(id: string, patch: Partial<ExamDraft>): Promise<ExamSession | undefined> {
  const existing = await getById(STORES.EXAM_SESSIONS, id);
  if (!existing) return undefined;
  const updated: ExamSession = { ...existing, ...patch, updatedAt: nowIso() };
  await putRecord(STORES.EXAM_SESSIONS, updated);
  return updated;
}

export async function deleteExamSession(id: string): Promise<void> {
  await deleteRecord(STORES.EXAM_SESSIONS, id);
}

/**
 * Duplicate an examination's configuration only.
 *
 * Seating arrangements, generated documents and the student dataset are
 * deliberately NOT copied — the duplicate requires its own student data.
 */
export async function duplicateExamSession(id: string): Promise<ExamSession | undefined> {
  const existing = await getById(STORES.EXAM_SESSIONS, id);
  if (!existing) return undefined;
  return createExamSession({
    name: `${existing.name} (Copy)`,
    academicYear: existing.academicYear,
    semester: existing.semester,
    examType: existing.examType,
    date: existing.date,
    session: existing.session,
    startTime: existing.startTime,
    endTime: existing.endTime,
    durationMinutes: existing.durationMinutes,
    datasetId: '',
    rooms: [...existing.rooms],
    status: 'draft',
  });
}

export async function setExamStatus(id: string, status: ExamSessionStatus): Promise<ExamSession | undefined> {
  return updateExamSession(id, { status });
}
