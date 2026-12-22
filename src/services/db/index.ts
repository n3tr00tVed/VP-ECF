/**
 * Workspace data service.
 *
 * Workspace records are stored in Supabase (`app_records`) as AES-GCM
 * ciphertext (decrypted in memory with the unlocked workspace key). User
 * accounts and per-user settings are stored in Supabase (`app_users`) via
 * `src/services/supabaseUsers.ts`.
 *
 * No IndexedDB is used. When Supabase is not configured (tests/local dev
 * without env vars), an in-memory fallback is used (non-persistent).
 */

import {
  SETTINGS_ID,
  STORES,
  defaultSettings,
  storeSchemas,
} from './schema';
import type { AppSettings } from '@/types';
import { decryptString, encryptString } from '@/services/security/crypto';
import { getSupabase } from '@/services/supabase';
import { getWorkspaceKey } from '@/services/workspaceKey';

export { STORES, DB_NAME, DB_VERSION, SETTINGS_ID } from './schema';
/**
 * `keyof ExamCellDB` widens to `string | number` because `DBSchema` carries a
 * string index signature, so the concrete store names are derived from STORES.
 */
export type StoreName = (typeof STORES)[keyof typeof STORES];

// ---------------------------------------------------------------------------
// In-memory fallback (no IndexedDB). Used only when Supabase is not configured.
// ---------------------------------------------------------------------------
type MemStore = Map<string, unknown>;
const memoryDb = new Map<StoreName, MemStore>();

function memStore(store: StoreName): MemStore {
  let s = memoryDb.get(store);
  if (!s) {
    s = new Map();
    memoryDb.set(store, s);
  }
  return s;
}

function ensureMemoryDefaults(): void {
  const settings = memStore(STORES.SETTINGS);
  if (!settings.has(SETTINGS_ID)) {
    settings.set(SETTINGS_ID, { ...defaultSettings, id: SETTINGS_ID, key: SETTINGS_ID });
  }
}

export async function initDB(): Promise<void> {
  ensureMemoryDefaults();
}

export async function getDB(): Promise<void> {
  ensureMemoryDefaults();
}

export function closeDB(): void {
  // no-op (no IndexedDB connection)
}

// ---------------------------------------------------------------------------
// Supabase encrypted-records backend
// ---------------------------------------------------------------------------
function useSupabaseRecords(store: StoreName): boolean {
  // Users/accounts are handled by supabaseUsers.ts; settings are per-user on Supabase.
  if (store === STORES.USERS || store === STORES.SETTINGS) return false;
  return Boolean(getSupabase());
}

function requireWorkspaceKey(): Uint8Array {
  const key = getWorkspaceKey();
  if (!key) throw new Error('Workspace is locked. Sign in to access stored data.');
  return key;
}

interface EncryptedRecordRow {
  id: string;
  store: string;
  payload: string;
  iv: string;
}

async function requireOwnerId(): Promise<string> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Workspace database is not configured.');
  const { data, error } = await supabase.auth.getSession();
  const id = data?.session?.user?.id;
  if (error || !id) throw new Error('Sign in with Supabase to access workspace data.');
  return id;
}

async function fetchSupabaseRecords<T>(store: StoreName): Promise<T[]> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Workspace database is not configured.');
  const ownerId = await requireOwnerId();
  const key = requireWorkspaceKey();
  const { data, error } = await supabase
    .from('app_records')
    .select('id,payload,iv')
    .eq('owner_id', ownerId)
    .eq('store', store);
  if (error) throw new Error(`Could not reach the workspace database: ${error.message}`);
  return Promise.all(
    ((data ?? []) as EncryptedRecordRow[]).map(async row => {
      const text = await decryptString({ iv: row.iv, ciphertext: row.payload }, key);
      return JSON.parse(text) as T;
    })
  );
}

async function fetchSupabaseRecord<T>(store: StoreName, id: string): Promise<T | undefined> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Workspace database is not configured.');
  const ownerId = await requireOwnerId();
  const key = requireWorkspaceKey();
  const { data, error } = await supabase
    .from('app_records')
    .select('id,payload,iv')
    .eq('owner_id', ownerId)
    .eq('store', store)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`Could not reach the workspace database: ${error.message}`);
  if (!data) return undefined;
  const row = data as EncryptedRecordRow;
  const text = await decryptString({ iv: row.iv, ciphertext: row.payload }, key);
  return JSON.parse(text) as T;
}

const UPSERT_BATCH_SIZE = 100;

async function putSupabaseRecord(store: StoreName, value: unknown): Promise<string> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Workspace database is not configured.');
  const ownerId = await requireOwnerId();
  const key = requireWorkspaceKey();
  const id = String((value as { id: string }).id ?? '').trim();
  if (!id) throw new Error('Record is missing a valid id.');
  const { iv, ciphertext } = await encryptString(JSON.stringify(value), key);
  const { error } = await supabase
    .from('app_records')
    .upsert(
      { owner_id: ownerId, store, id, payload: ciphertext, iv, updated_at: new Date().toISOString() },
      { onConflict: 'owner_id,store,id' }
    );
  if (error) throw new Error(`Could not save the record: ${error.message}`);
  return id;
}

async function putSupabaseMany(store: StoreName, values: unknown[]): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Workspace database is not configured.');
  const ownerId = await requireOwnerId();
  const key = requireWorkspaceKey();
  const now = new Date().toISOString();

  const rows = await Promise.all(
    values.map(async (value) => {
      const id = String((value as { id: string }).id ?? '').trim();
      if (!id) throw new Error('Record is missing a valid id.');
      const { iv, ciphertext } = await encryptString(JSON.stringify(value), key);
      return { owner_id: ownerId, store, id, payload: ciphertext, iv, updated_at: now };
    })
  );

  for (let i = 0; i < rows.length; i += UPSERT_BATCH_SIZE) {
    const chunk = rows.slice(i, i + UPSERT_BATCH_SIZE);
    const { error } = await supabase
      .from('app_records')
      .upsert(chunk, { onConflict: 'owner_id,store,id' });
    if (error) throw new Error(`Could not save records: ${error.message}`);
  }
}

export async function checkDatabaseHealth(): Promise<{ ok: boolean; mode: 'supabase' | 'memory'; error?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { ok: true, mode: 'memory' };
  const { error } = await supabase.from('app_records').select('id', { count: 'exact', head: true });
  if (error) return { ok: false, mode: 'supabase', error: error.message };
  return { ok: true, mode: 'supabase' };
}

function matchesIndex<T>(record: T, store: StoreName, index: string, key: IDBValidKey): boolean {
  const rec = record as Record<string, unknown>;
  const def = storeSchemas.find(s => s.name === store)?.indexes.find(i => i.name === index);
  if (!def) return rec[index] === key;
  const keyPath = def.keyPath as string | string[];
  if (Array.isArray(keyPath)) {
    return Array.isArray(key) && keyPath.every((field, i) => rec[field] === key[i]);
  }
  return rec[keyPath] === key;
}

// ---------------------------------------------------------------------------
// Generic operations
// ---------------------------------------------------------------------------
type StoreValue<T extends StoreName> =
  T extends typeof STORES.USERS ? import('@/types').User :
  T extends typeof STORES.BLOCKS ? import('@/types').Block :
  T extends typeof STORES.ROOMS ? import('@/types').Room :
  T extends typeof STORES.STUDENT_DATASETS ? import('@/types').StudentDataset :
  T extends typeof STORES.STUDENTS ? import('@/types').Student :
  T extends typeof STORES.QUESTION_BANK ? import('@/types').QuestionBankItem :
  T extends typeof STORES.EXAM_SESSIONS ? import('@/types').ExamSession :
  T extends typeof STORES.SEATING_ARRANGEMENTS ? import('@/types').SeatingArrangement :
  T extends typeof STORES.SEATING_VERSIONS ? import('@/types').SeatingVersion :
  T extends typeof STORES.SUPERVISION_DATASETS ? import('@/types').SupervisionDataset :
  T extends typeof STORES.SUPERVISION_ALLOCATIONS ? import('@/types').SupervisionAllocation :
  T extends typeof STORES.DOCUMENTS ? import('@/types').GeneratedDocument :
  T extends typeof STORES.TEMPLATES ? import('@/types').DocumentTemplate :
  T extends typeof STORES.SETTINGS ? (AppSettings & { id: string; key: string }) :
  T extends typeof STORES.AUDIT_LOGS ? import('@/types').AuditLog :
  T extends typeof STORES.TIMETABLES ? import('@/types').Timetable :
  T extends typeof STORES.GATE_COPY_CONFIGS ? import('@/types').GateCopyConfig :
  never;

export async function getAll<T extends StoreName>(store: T): Promise<StoreValue<T>[]> {
  if (useSupabaseRecords(store)) return fetchSupabaseRecords<StoreValue<T>>(store);
  ensureMemoryDefaults();
  return [...memStore(store).values()] as StoreValue<T>[];
}

export async function getById<T extends StoreName>(
  store: T,
  id: string
): Promise<StoreValue<T> | undefined> {
  if (useSupabaseRecords(store)) return fetchSupabaseRecord<StoreValue<T>>(store, id);
  ensureMemoryDefaults();
  return memStore(store).get(id) as StoreValue<T> | undefined;
}

export async function putRecord<T extends StoreName>(
  store: T,
  value: StoreValue<T>
): Promise<string> {
  if (useSupabaseRecords(store)) return putSupabaseRecord(store, value);
  ensureMemoryDefaults();
  const id = String((value as { id: string }).id);
  memStore(store).set(id, value);
  return id;
}

export async function putMany<T extends StoreName>(
  store: T,
  values: StoreValue<T>[]
): Promise<void> {
  if (values.length === 0) return;
  if (useSupabaseRecords(store)) {
    await putSupabaseMany(store, values);
    return;
  }
  ensureMemoryDefaults();
  const s = memStore(store);
  for (const value of values) s.set(String((value as { id: string }).id), value);
}

export async function deleteRecord(store: StoreName, id: string): Promise<void> {
  if (useSupabaseRecords(store)) {
    const supabase = getSupabase();
    if (!supabase) throw new Error('Workspace database is not configured.');
    const { error } = await supabase.from('app_records').delete().eq('store', store).eq('id', id);
    if (error) throw new Error(`Could not delete the record: ${error.message}`);
    return;
  }
  memStore(store).delete(id);
}

export async function deleteMany(store: StoreName, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  if (useSupabaseRecords(store)) {
    const supabase = getSupabase();
    if (!supabase) throw new Error('Workspace database is not configured.');
    const { error } = await supabase.from('app_records').delete().eq('store', store).in('id', ids);
    if (error) throw new Error(`Could not delete the records: ${error.message}`);
    return;
  }
  const s = memStore(store);
  for (const id of ids) s.delete(id);
}

export async function clearStore(store: StoreName): Promise<void> {
  if (useSupabaseRecords(store)) {
    const supabase = getSupabase();
    if (!supabase) throw new Error('Workspace database is not configured.');
    const { error } = await supabase.from('app_records').delete().eq('store', store);
    if (error) throw new Error(`Could not clear the store: ${error.message}`);
    return;
  }
  memStore(store).clear();
  if (store === STORES.SETTINGS) ensureMemoryDefaults();
}

export async function countStore(store: StoreName): Promise<number> {
  if (useSupabaseRecords(store)) {
    const supabase = getSupabase();
    if (!supabase) throw new Error('Workspace database is not configured.');
    const { count, error } = await supabase
      .from('app_records')
      .select('*', { count: 'exact', head: true })
      .eq('store', store);
    if (error) throw new Error(`Could not count records: ${error.message}`);
    return count ?? 0;
  }
  ensureMemoryDefaults();
  return memStore(store).size;
}

// ---------------------------------------------------------------------------
// Index queries
// ---------------------------------------------------------------------------
export async function getByIndex<T extends StoreName>(
  store: T,
  index: string,
  key: IDBValidKey
): Promise<StoreValue<T>[]> {
  if (useSupabaseRecords(store)) {
    const records = await fetchSupabaseRecords<StoreValue<T>>(store);
    return records.filter(record => matchesIndex(record, store, index, key));
  }
  ensureMemoryDefaults();
  return ([...memStore(store).values()] as StoreValue<T>[]).filter(record => matchesIndex(record, store, index, key));
}

export async function getFirstByIndex<T extends StoreName>(
  store: T,
  index: string,
  key: IDBValidKey
): Promise<StoreValue<T> | undefined> {
  if (useSupabaseRecords(store)) {
    const records = await fetchSupabaseRecords<StoreValue<T>>(store);
    return records.find(record => matchesIndex(record, store, index, key));
  }
  ensureMemoryDefaults();
  return ([...memStore(store).values()] as StoreValue<T>[]).find(record => matchesIndex(record, store, index, key));
}

export async function countByIndex<T extends StoreName>(
  store: T,
  index: string,
  key?: IDBValidKey | IDBKeyRange
): Promise<number> {
  if (useSupabaseRecords(store)) {
    const records = await fetchSupabaseRecords<any>(store);
    if (key === undefined) return records.length;
    return records.filter(record => matchesIndex(record, store, index, key as IDBValidKey)).length;
  }
  ensureMemoryDefaults();
  const values = [...memStore(store).values()];
  if (key === undefined) return values.length;
  return values.filter(record => matchesIndex(record, store, index, key as IDBValidKey)).length;
}

// ---------------------------------------------------------------------------
// Settings (per-device default; authenticated per-user settings live on
// Supabase via supabaseUsers.ts and are loaded by useSettingsStore).
// ---------------------------------------------------------------------------
export async function getSettings(): Promise<AppSettings> {
  ensureMemoryDefaults();
  const record = memStore(STORES.SETTINGS).get(SETTINGS_ID) as (AppSettings & { id: string; key: string }) | undefined;
  if (!record) return { ...defaultSettings };
  const { id: _id, key: _key, ...settings } = record;
  return settings as AppSettings;
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const updated = { ...(await getSettings()), ...patch };
  memStore(STORES.SETTINGS).set(SETTINGS_ID, { ...updated, id: SETTINGS_ID, key: SETTINGS_ID });
  return updated;
}

export async function resetDatabase(): Promise<void> {
  // Clear in-memory fallback (no IndexedDB) - delete everything.
  memoryDb.clear();
  ensureMemoryDefaults();

  // Clear server-side workspace data when Supabase is configured - delete everything.
  const supabase = getSupabase();
  if (supabase) {
    let uid: string | undefined;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      uid = sessionData.session?.user?.id;
    } catch {
      uid = undefined;
    }

    // Delete storage files (best effort, never block reset)
    try {
      const prefix = uid ? `${uid}` : '';
      const { data: files } = await supabase.storage.from('workspace-files').list(prefix, { limit: 1000 });
      const paths = (files ?? [])
        .filter((f: any) => f && f.name && !f.name.endsWith('/'))
        .map((f: any) => prefix ? `${prefix}/${f.name}` : f.name);
      if (paths.length > 0) await supabase.storage.from('workspace-files').remove(paths);
    } catch {
      // best effort
    }

    // Delete records (supports both 2A owner-scoped and basic schema)
    let recordsError: any = null;
    if (uid) {
      const res = await supabase.from('app_records').delete().eq('owner_id', uid);
      recordsError = res.error;
      if (recordsError) {
        const fallback = await supabase.from('app_records').delete().not('id', 'is', null);
        recordsError = fallback.error;
      }
    } else {
      const res = await supabase.from('app_records').delete().not('id', 'is', null);
      recordsError = res.error;
    }
    if (recordsError) throw new Error(`Could not reset workspace data: ${recordsError.message}`);

    // Delete profile row(s)
    let usersError: any = null;
    if (uid) {
      const res = await supabase.from('app_users').delete().eq('id', uid);
      usersError = res.error;
      if (usersError) {
        const fallback = await supabase.from('app_users').delete().not('id', 'is', null);
        usersError = fallback.error;
      }
    } else {
      const res = await supabase.from('app_users').delete().not('id', 'is', null);
      usersError = res.error;
    }
    if (usersError) throw new Error(`Could not reset accounts: ${usersError.message}`);
  }
}
