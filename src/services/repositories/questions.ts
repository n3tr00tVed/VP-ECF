/**
 * Question bank repository.
 *
 * The `questionBank` object store is the single source of truth for master
 * questions. Questions are workspace-global: an examination paper selects from
 * the bank, it never owns the records. Text search is an in-memory filter over
 * the store (booleans are not valid IndexedDB keys); `subject`/`className`
 * indexes narrow the read when a filter is present.
 */

import {
  countByIndex,
  countStore,
  deleteRecord,
  getAll,
  getByIndex,
  getById,
  putRecord,
  STORES,
} from '@/services/db';
import type { QuestionBankDifficulty, QuestionBankItem, QuestionBankType } from '@/types';
import { newId, nowIso } from '@/utils/id';

export type QuestionDraft = {
  subject: string;
  className?: string;
  type: QuestionBankType;
  difficulty: QuestionBankDifficulty;
  marks: number;
  questionText: string;
  answerText?: string;
};

export interface QuestionFilter {
  subject?: string;
  className?: string;
  type?: QuestionBankType;
  difficulty?: QuestionBankDifficulty;
  /** Free-text search across question text, answer key and subject. */
  query?: string;
}

export type QuestionSortField = 'subject' | 'marks' | 'difficulty' | 'updatedAt' | 'createdAt';

export interface QuestionListOptions {
  page?: number;
  pageSize?: number;
  sortField?: QuestionSortField;
  sortDirection?: 'asc' | 'desc';
}

/** Reads only the pages needed for the current filter, keeping large banks cheap. */
async function loadFiltered(filter: QuestionFilter): Promise<QuestionBankItem[]> {
  const source = filter.subject
    ? await getByIndex(STORES.QUESTION_BANK, 'subject', filter.subject)
    : await getAll(STORES.QUESTION_BANK);

  const query = filter.query?.trim().toLowerCase();
  return source.filter((question) => {
    if (filter.className && question.className !== filter.className) return false;
    if (filter.type && question.type !== filter.type) return false;
    if (filter.difficulty && question.difficulty !== filter.difficulty) return false;
    if (query) {
      const haystack =
        `${question.questionText} ${question.answerText ?? ''} ${question.subject} ${question.className ?? ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export async function listQuestions(
  filter: QuestionFilter = {},
  options: QuestionListOptions = {}
): Promise<{ rows: QuestionBankItem[]; total: number }> {
  const filtered = await loadFiltered(filter);

  const sortField = options.sortField ?? 'updatedAt';
  const direction = options.sortDirection === 'asc' ? 1 : -1;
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

/** Distinct subject names present in the bank (drives the subject filter). */
export async function listQuestionSubjects(): Promise<string[]> {
  const questions = await getAll(STORES.QUESTION_BANK);
  return [...new Set(questions.map((question) => question.subject))].sort();
}

export async function countQuestions(): Promise<number> {
  return countStore(STORES.QUESTION_BANK);
}

export async function countQuestionsBySubject(subject: string): Promise<number> {
  return countByIndex(STORES.QUESTION_BANK, 'subject', subject);
}

export async function getQuestion(id: string): Promise<QuestionBankItem | undefined> {
  return getById(STORES.QUESTION_BANK, id);
}

export async function createQuestion(draft: QuestionDraft): Promise<QuestionBankItem> {
  const timestamp = nowIso();
  const question: QuestionBankItem = {
    ...draft,
    subject: draft.subject.trim(),
    questionText: draft.questionText,
    id: newId(),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await putRecord(STORES.QUESTION_BANK, question);
  return question;
}

export async function updateQuestion(
  id: string,
  patch: Partial<QuestionDraft>
): Promise<QuestionBankItem | undefined> {
  const existing = await getById(STORES.QUESTION_BANK, id);
  if (!existing) return undefined;
  const updated: QuestionBankItem = {
    ...existing,
    ...patch,
    subject: patch.subject?.trim() ?? existing.subject,
    updatedAt: nowIso(),
  };
  await putRecord(STORES.QUESTION_BANK, updated);
  return updated;
}

export async function deleteQuestion(id: string): Promise<void> {
  await deleteRecord(STORES.QUESTION_BANK, id);
}
