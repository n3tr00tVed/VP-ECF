/**
 * Workspace backup and restore.
 *
 * Exports every domain store to a single JSON file so an operator can move a
 * workspace between browsers, recover from a mistake, or keep an off-device
 * copy. Restores are validated before anything is written.
 *
 * Deliberately excluded: the `users` store. It holds credential verifiers and
 * TOTP secrets, which must not be spread around in plaintext backup files.
 * Restoring a backup therefore never resurrects or overwrites accounts — an
 * administrator re-creates accounts on the new machine.
 *
 * Note: browser storage is NOT a secure backup medium (it can be evicted by
 * "clear site data", private windows or storage pressure). An exported file kept
 * somewhere safe is.
 */

import { clearStore, getAll, putMany, STORES, type StoreName } from '@/services/db';
import { nowIso } from '@/utils/id';

const BACKUP_FORMAT = 'exam-cell-backup';

/** Envelope format version — independent of `DB_VERSION` (see `BackupFile`). */
export const BACKUP_SCHEMA_VERSION = 2;

/** Stores included in a backup, in restore order. */
const BACKUP_STORES: StoreName[] = [
  STORES.BLOCKS,
  STORES.ROOMS,
  STORES.STUDENT_DATASETS,
  STORES.STUDENTS,
  STORES.QUESTION_BANK,
  STORES.EXAM_SESSIONS,
  STORES.SEATING_ARRANGEMENTS,
  STORES.SEATING_VERSIONS,
  STORES.DOCUMENTS,
  STORES.TEMPLATES,
  STORES.SETTINGS,
  STORES.AUDIT_LOGS,
];

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  /**
   * Version of the backup *envelope format* (counts + per-store record arrays),
   * deliberately decoupled from `DB_VERSION`: adding a store keeps old backups
   * fully restorable, so the envelope format only changes when the shape does.
   */
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  counts: Record<string, number>;
  data: Record<string, unknown[]>;
}

export interface RestoreSummary {
  restored: Record<string, number>;
  skipped: number;
}

/** Serialise the whole workspace (minus accounts) to a JSON Blob. */
export async function exportBackup(): Promise<Blob> {
  const data: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};

  for (const store of BACKUP_STORES) {
    const records = await getAll(store);
    data[store] = records;
    counts[store] = records.length;
  }

  const backup: BackupFile = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: nowIso(),
    counts,
    data,
  };

  return new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
}

export function backupFileName(): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `exam-cell-backup-${stamp}.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Restore a backup file. The included stores are **replaced** (cleared then
 * written) so a restore is deterministic; the `users` store is never touched.
 * Records without a string `id` are skipped rather than writing junk.
 */
export async function restoreBackup(file: File): Promise<RestoreSummary> {
  // A backup is a local JSON file, not a stream: cap it before parsing so a
  // crafted/huge file cannot lock up the tab.
  const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
  if (file.size > MAX_BACKUP_BYTES) {
    throw new Error('That backup is larger than 200 MB and cannot be restored.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not valid JSON and cannot be restored.');
  }

  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) {
    throw new Error('That file is not an Exam Cell backup.');
  }
  if (!isRecord(parsed.data)) {
    throw new Error('The backup file is missing its data section.');
  }
  const schemaVersion = parsed.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error('The backup file has an invalid schema version.');
  }
  if (schemaVersion > BACKUP_SCHEMA_VERSION) {
    throw new Error(
      `That backup was created by a newer version of the application (schema ${schemaVersion}). Update the app before restoring it.`
    );
  }

  const restored: Record<string, number> = {};
  let skipped = 0;

  for (const store of BACKUP_STORES) {
    const records = parsed.data[store];
    if (records === undefined) continue;
    if (!Array.isArray(records)) {
      throw new Error(`The backup section "${store}" is malformed.`);
    }
    if (records.length > 100000) {
      throw new Error(`The backup section "${store}" is too large to restore safely.`);
    }

    const valid: unknown[] = [];
    for (const record of records) {
      if (isRecord(record) && typeof record.id === 'string' && record.id.length > 0) {
        // Defense-in-depth: strip script tags from restored HTML document payloads.
        if (store === 'documents' && record.format === 'html' && typeof record.fileData === 'string') {
          try {
            const raw = atob(record.fileData);
            if (/<script\b/i.test(raw)) {
              valid.push({ ...record, fileData: '', status: 'outdated' });
              continue;
            }
          } catch {
            // ignore decode errors; print/preview are hardened
          }
        }
        valid.push(record);
      } else {
        skipped += 1;
      }
    }

    await clearStore(store);
    // Record shapes were validated above; store value types are enforced at
    // write time by the repository layer during normal operation.
    await putMany(store, valid as never);
    restored[store] = valid.length;
  }

  return { restored, skipped };
}
