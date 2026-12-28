/**
 * Generated document repository.
 *
 * Documents are immutable records: regeneration adds a new row (higher
 * `documentVersion`) rather than overwriting history. Every document records the
 * seating arrangement version and template version it was produced from.
 */

import { deleteRecord, getAll, getById, getByIndex, putRecord, STORES } from '@/services/db';
import type { DocumentType, GeneratedDocument } from '@/types';
import { newId, nowIso } from '@/utils/id';

export async function listDocuments(examSessionId?: string): Promise<GeneratedDocument[]> {
  const documents = examSessionId
    ? await getByIndex(STORES.DOCUMENTS, 'examSessionId', examSessionId)
    : await getAll(STORES.DOCUMENTS);
  return documents.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
}

export async function getDocument(id: string): Promise<GeneratedDocument | undefined> {
  return getById(STORES.DOCUMENTS, id);
}

export interface DocumentFilter {
  examSessionId?: string;
  type?: DocumentType;
  block?: string;
  room?: string;
  status?: GeneratedDocument['status'];
  query?: string;
}

export async function findDocuments(filter: DocumentFilter = {}): Promise<GeneratedDocument[]> {
  const source = await listDocuments(filter.examSessionId);
  const query = filter.query?.trim().toLowerCase();
  return source.filter((document) => {
    if (filter.type && document.type !== filter.type) return false;
    if (filter.block && document.block !== filter.block) return false;
    if (filter.room && document.room !== filter.room) return false;
    if (filter.status && document.status !== filter.status) return false;
    if (query) {
      const haystack = `${document.fileName} ${document.block ?? ''} ${document.room ?? ''} ${document.className ?? ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export type DocumentDraft = Omit<GeneratedDocument, 'id' | 'generatedAt' | 'status' | 'documentVersion'> & {
  status?: GeneratedDocument['status'];
  documentVersion?: number;
};

/** Determine the next document version for the same examination/type/scope. */
export async function nextDocumentVersion(
  examSessionId: string,
  type: DocumentType,
  scope: { block?: string; room?: string; className?: string } = {}
): Promise<number> {
  const documents = await getByIndex(STORES.DOCUMENTS, 'examSessionId', examSessionId);
  const matching = documents.filter(
    (document) =>
      document.type === type &&
      (document.block ?? '') === (scope.block ?? '') &&
      (document.room ?? '') === (scope.room ?? '') &&
      (document.className ?? '') === (scope.className ?? '')
  );
  return matching.reduce((max, document) => Math.max(max, document.documentVersion), 0) + 1;
}

export async function saveDocument(draft: DocumentDraft): Promise<GeneratedDocument> {
  const document: GeneratedDocument = {
    ...draft,
    id: newId(),
    generatedAt: nowIso(),
    status: draft.status ?? 'current',
    documentVersion: draft.documentVersion ?? 1,
  };
  await putRecord(STORES.DOCUMENTS, document);
  return document;
}

export async function deleteDocument(id: string): Promise<void> {
  const existing = await getById(STORES.DOCUMENTS, id);
  await deleteRecord(STORES.DOCUMENTS, id);
  const storagePath = (existing as any)?.storagePath;
  if (storagePath) {
    try {
      const { deleteFileFromStorage } = await import('@/services/fileStorage');
      await deleteFileFromStorage(storagePath);
    } catch (err) {
      console.warn('[documents] Failed to delete storage blob:', err);
    }
  }
}

/**
 * Flag documents built on an older seating version as outdated. Called whenever
 * a new seating arrangement version is saved.
 */
export async function markDocumentsOutdated(examSessionId: string, currentVersion: number): Promise<void> {
  const documents = await getByIndex(STORES.DOCUMENTS, 'examSessionId', examSessionId);
  const stale = documents.filter(
    (document) => document.sourceSeatingVersion < currentVersion && document.status !== 'outdated'
  );
  for (const document of stale) {
    await putRecord(STORES.DOCUMENTS, { ...document, status: 'outdated' });
  }
}

export async function countOutdated(examSessionId: string): Promise<number> {
  const documents = await getByIndex(STORES.DOCUMENTS, 'examSessionId', examSessionId);
  return documents.filter((document) => document.status === 'outdated').length;
}
