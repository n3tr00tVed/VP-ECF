import { getAll, getById, putRecord, deleteRecord, STORES } from '@/services/db';
import type { Timetable, TimetableEntry } from '@/types';
import { newId, nowIso } from '@/utils/id';

export async function listTimetables(): Promise<Timetable[]> {
  const all = await getAll(STORES.TIMETABLES);
  return [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getTimetable(id: string): Promise<Timetable | undefined> {
  return getById(STORES.TIMETABLES, id);
}

export async function saveTimetable(input: Omit<Timetable, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<Timetable> {
  const now = nowIso();
  const existing = input.id ? await getById(STORES.TIMETABLES, input.id) : undefined;
  const record: Timetable = {
    id: input.id ?? newId(),
    title: input.title.trim(),
    department: input.department.trim(),
    semester: input.semester,
    division: input.division.trim(),
    classLabel: input.classLabel.trim(),
    termType: input.termType,
    academicYear: input.academicYear?.trim() || undefined,
    rows: (input.rows ?? []).map((r) => ({
      id: r.id || newId(),
      date: r.date ?? '',
      time: r.time ?? '',
      courseCode: r.courseCode ?? '',
      courseName: r.courseName ?? '',
    })),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    createdBy: input.createdBy ?? existing?.createdBy,
  };
  await putRecord(STORES.TIMETABLES, record);
  return record;
}

export async function deleteTimetable(id: string): Promise<void> {
  await deleteRecord(STORES.TIMETABLES, id);
}

export function makeEmptyRow(): TimetableEntry {
  return { id: newId(), date: '', time: '', courseCode: '', courseName: '' };
}
