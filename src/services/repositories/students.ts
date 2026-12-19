/**
 * Student + dataset repository.
 *
 * The `students` object store is the single source of truth for student records;
 * datasets only hold metadata about an import batch.
 */

import {
  countByIndex,
  countStore,
  deleteMany,
  getAll,
  getById,
  getByIndex,
  putMany,
  putRecord,
  STORES,
  deleteRecord,
} from '@/services/db';
import type { Student, StudentDataset } from '@/types';
import { newId, nowIso } from '@/utils/id';

export type StudentDraft = Omit<Student, 'id' | 'datasetId' | 'createdAt' | 'updatedAt'>;

export async function listDatasets(): Promise<StudentDataset[]> {
  const datasets = await getAll(STORES.STUDENT_DATASETS);
  return datasets.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

export async function getDataset(id: string): Promise<StudentDataset | undefined> {
  return getById(STORES.STUDENT_DATASETS, id);
}

export async function findDatasetByHash(fileHash: string): Promise<StudentDataset | undefined> {
  const matches = await getByIndex(STORES.STUDENT_DATASETS, 'fileHash', fileHash);
  return matches[0];
}

export interface CreateDatasetInput {
  name: string;
  academicYear: string;
  semester: number;
  fileName: string;
  fileHash: string;
  students: StudentDraft[];
}

/** Persist a validated import batch and all of its student records. */
export async function createDataset(input: CreateDatasetInput): Promise<StudentDataset> {
  const datasetId = newId();
  const timestamp = nowIso();

  const students: Student[] = input.students.map((draft) => ({
    ...draft,
    id: newId(),
    datasetId,
    createdAt: timestamp,
    updatedAt: timestamp,
  }));

  const dataset: StudentDataset = {
    id: datasetId,
    name: input.name,
    academicYear: input.academicYear,
    semester: input.semester,
    totalStudents: students.length,
    departments: [...new Set(students.map((s) => s.department).filter((d): d is string => Boolean(d)))],
    sections: [...new Set(students.map((s) => s.section).filter((d): d is string => Boolean(d)))],
    uploadedAt: timestamp,
    fileName: input.fileName,
    fileHash: input.fileHash,
  };

  // Students first so a failure leaves no dataset pointing at missing records.
  await putMany(STORES.STUDENTS, students);
  await putRecord(STORES.STUDENT_DATASETS, dataset);
  return dataset;
}

export async function deleteDataset(id: string): Promise<void> {
  const students = await getByIndex(STORES.STUDENTS, 'datasetId', id);
  await deleteMany(
    STORES.STUDENTS,
    students.map((student) => student.id)
  );
  await deleteRecord(STORES.STUDENT_DATASETS, id);
}

export interface StudentFilter {
  datasetId?: string;
  className?: string;
  division?: string;
  query?: string;
}

export async function listStudents(
  filter: StudentFilter = {},
  options: { page?: number; pageSize?: number; sortField?: keyof Student; sortDirection?: 'asc' | 'desc' } = {}
): Promise<{ rows: Student[]; total: number }> {
  const source = filter.datasetId
    ? await getByIndex(STORES.STUDENTS, 'datasetId', filter.datasetId)
    : await getAll(STORES.STUDENTS);

  const query = filter.query?.trim().toLowerCase();
  const filtered = source.filter((student) => {
    if (filter.className && student.className !== filter.className) return false;
    if (filter.division && student.division !== filter.division) return false;
    if (query) {
      const haystack = `${student.registerNumber} ${student.name} ${student.className} ${student.division ?? ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  const sortField = options.sortField ?? 'registerNumber';
  const direction = options.sortDirection === 'desc' ? -1 : 1;
  filtered.sort((a, b) => {
    const av = a[sortField] ?? '';
    const bv = b[sortField] ?? '';
    if (av < bv) return -1 * direction;
    if (av > bv) return 1 * direction;
    return 0;
  });

  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 25;
  const start = (page - 1) * pageSize;

  return { rows: filtered.slice(start, start + pageSize), total: filtered.length };
}

export async function getAllStudentsForDataset(datasetId: string): Promise<Student[]> {
  return getByIndex(STORES.STUDENTS, 'datasetId', datasetId);
}

export async function countStudents(datasetId?: string): Promise<number> {
  return datasetId ? countByIndex(STORES.STUDENTS, 'datasetId', datasetId) : countStore(STORES.STUDENTS);
}

export async function createStudent(datasetId: string, draft: StudentDraft): Promise<Student> {
  const timestamp = nowIso();
  const student: Student = { ...draft, id: newId(), datasetId, createdAt: timestamp, updatedAt: timestamp };
  await putRecord(STORES.STUDENTS, student);
  return student;
}

export async function updateStudent(id: string, patch: Partial<StudentDraft>): Promise<Student | undefined> {
  const existing = await getById(STORES.STUDENTS, id);
  if (!existing) return undefined;
  const updated: Student = { ...existing, ...patch, updatedAt: nowIso() };
  await putRecord(STORES.STUDENTS, updated);
  return updated;
}

export async function deleteStudent(id: string): Promise<void> {
  await deleteRecord(STORES.STUDENTS, id);
}

/** Distinct class names present in a dataset (or the whole store). */
export async function listClassNames(datasetId?: string): Promise<string[]> {
  const students = datasetId ? await getByIndex(STORES.STUDENTS, 'datasetId', datasetId) : await getAll(STORES.STUDENTS);
  return [...new Set(students.map((student) => student.className).filter(Boolean))].sort();
}
