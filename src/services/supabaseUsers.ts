/**
 * User-account persistence boundary.
 *
 * Accounts live in the central Supabase `app_users` table with **no clear-text
 * personal data**: usernames, emails and mobile numbers are stored as SHA-512
 * lookup hashes plus AES-GCM ciphertext (encrypted with the workspace key, see
 * `./workspaceKey`), and passwords/backup codes exist only as hashes. The
 * workspace key is unwrapped at sign-in, so profile fields are readable only
 * inside an authenticated session. The auth service only talks to this module.
 */

import type { AppSettings, User } from '@/types';
import { defaultSettings } from '@/services/db/schema';
import { sha512Hex } from './security/crypto';
import { getSupabase } from './supabase';
import { decryptWithWorkspaceKey, encryptWithWorkspaceKey, hasWorkspaceKey } from './workspaceKey';

interface AppUserRow {
  id: string;
  /* Legacy plaintext columns (may exist on older databases; never written). */
  email?: string | null;
  username?: string | null;
  display_name?: string | null;
  mobile_number?: string | null;
  username_hash: string | null;
  email_hash: string | null;
  mobile_hash: string | null;
  username_enc: string | null;
  email_enc: string | null;
  mobile_enc: string | null;
  display_name_enc: string | null;
  role: User['role'];
  password_salt: string | null;
  password_hash: string | null;
  password_iterations: number | null;
  password_kdf: string | null;
  key_salt: string | null;
  wrapped_key: string | null;
  totp_secret_enc: string | null;
  logo_enc: string | null;
  settings_enc: string | null;
  totp_enabled: boolean;
  last_totp_step: number | null;
  backup_codes: string[] | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  is_active: boolean;
}

function parseEnc(text: string | null): { iv: string; data: string } | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { iv?: unknown; data?: unknown };
    return typeof parsed.iv === 'string' && typeof parsed.data === 'string'
      ? { iv: parsed.iv, data: parsed.data }
      : null;
  } catch {
    return null;
  }
}

async function encryptField(plaintext: string | null | undefined): Promise<string | null> {
  if (plaintext === undefined || plaintext === null || plaintext === '') return null;
  if (!hasWorkspaceKey()) {
    throw new Error('Workspace is locked. Sign in to save account data.');
  }
  return JSON.stringify(await encryptWithWorkspaceKey(plaintext));
}

async function decryptField(text: string | null): Promise<string | null> {
  const payload = parseEnc(text);
  if (!payload || !hasWorkspaceKey()) return null;
  try {
    return await decryptWithWorkspaceKey(payload);
  } catch {
    return null;
  }
}

async function userToRow(user: User): Promise<AppUserRow> {
  return {
    id: user.id,
    username_hash: await sha512Hex(user.username.trim().toLowerCase()),
    email_hash: await sha512Hex(user.email.trim().toLowerCase()),
    mobile_hash: user.mobileNumber ? await sha512Hex(user.mobileNumber.trim()) : null,
    username_enc: await encryptField(user.username),
    email_enc: await encryptField(user.email),
    mobile_enc: await encryptField(user.mobileNumber ?? null),
    display_name_enc: await encryptField(user.displayName),
    role: user.role,
    password_salt: user.passwordSalt ?? null,
    password_hash: user.passwordHash ?? null,
    password_iterations: user.passwordIterations ?? null,
    password_kdf: user.passwordKdf ?? null,
    key_salt: user.keySalt ?? null,
    wrapped_key: user.wrappedKey ?? null,
    totp_secret_enc: await encryptField(user.totpSecret ?? null),
    logo_enc: await encryptField(user.logoDataUrl ?? null),
    settings_enc: user.settings ? await encryptField(JSON.stringify(user.settings)) : null,
    totp_enabled: user.totpEnabled,
    last_totp_step: user.lastTotpStep ?? null,
    backup_codes: user.backupCodes,
    last_login_at: user.lastLoginAt ?? null,
    created_at: user.createdAt,
    updated_at: user.updatedAt,
    is_active: user.isActive,
  };
}

async function rowToUser(row: AppUserRow): Promise<User> {
  const unlocked = hasWorkspaceKey();
  const [username, email, mobile, displayName, totpSecret, logo, settings] = unlocked
    ? await Promise.all([
        decryptField(row.username_enc),
        decryptField(row.email_enc),
        decryptField(row.mobile_enc),
        decryptField(row.display_name_enc),
        decryptField(row.totp_secret_enc),
        decryptField(row.logo_enc),
        decryptField(row.settings_enc),
      ])
    : [null, null, null, null, null, null, null];
  return {
    id: row.id,
    // Pre-login (locked) rows expose empty profile fields; the auth service
    // reloads the decrypted user after unlocking with the password.
    // Profile fields come exclusively from the encrypted columns.
    username: username ?? '',
    email: email ?? '',
    mobileNumber: mobile ?? undefined,
    displayName: displayName ?? '',
    role: row.role,
    passwordSalt: row.password_salt ?? undefined,
    passwordHash: row.password_hash ?? undefined,
    passwordIterations: row.password_iterations ?? undefined,
    passwordKdf:
      row.password_kdf === 'PBKDF2-SHA512' || row.password_kdf === 'PBKDF2-SHA256'
        ? row.password_kdf
        : undefined,
    keySalt: row.key_salt ?? undefined,
    wrappedKey: row.wrapped_key ?? undefined,
    totpSecret: totpSecret ?? undefined,
    logoDataUrl: logo ?? undefined,
    settings: settings ? (JSON.parse(settings) as AppSettings) : undefined,
    totpEnabled: row.totp_enabled,
    lastTotpStep: row.last_totp_step ?? undefined,
    backupCodes: row.backup_codes ?? [],
    lastLoginAt: row.last_login_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isActive: row.is_active,
  };
}

import { getAll, getById, putRecord, STORES } from '@/services/db';

// In-memory fallback is handled by db/index (no IndexedDB).

export async function loadUsers(): Promise<User[]> {
  const supabase = getSupabase();
  if (!supabase) return getAll(STORES.USERS) as Promise<User[]>;
  const { data, error } = await supabase.from('app_users').select('*');
  if (error) throw accountDbError('Could not reach the account database', error);
  return Promise.all(((data ?? []) as AppUserRow[]).map(rowToUser));
}

export async function loadUserById(id: string): Promise<User | undefined> {
  const supabase = getSupabase();
  if (!supabase) return getById(STORES.USERS, id) as Promise<User | undefined>;
  const { data, error } = await supabase.from('app_users').select('*').eq('id', id).maybeSingle();
  if (error) throw accountDbError('Could not reach the account database', error);
  return data ? rowToUser(data as AppUserRow) : undefined;
}

export async function loadUserByUsername(username: string): Promise<User | undefined> {
  const supabase = getSupabase();
  if (!supabase) { const users = await getAll(STORES.USERS) as User[]; return users.find(u => u.username === username); }
  const hash = await sha512Hex(username.trim().toLowerCase());
  const { data, error } = await supabase
    .from('app_users')
    .select('*')
    .eq('username_hash', hash)
    .maybeSingle();
  if (error) throw accountDbError('Could not reach the account database', error);
  return data ? rowToUser(data as AppUserRow) : undefined;
}

export async function loadUserByEmail(email: string): Promise<User | undefined> {
  const supabase = getSupabase();
  if (!supabase) { const users = await getAll(STORES.USERS) as User[]; return users.find(u => u.email === email); }
  const hash = await sha512Hex(email.trim().toLowerCase());
  const { data, error } = await supabase
    .from('app_users')
    .select('*')
    .eq('email_hash', hash)
    .maybeSingle();
  if (error) throw accountDbError('Could not reach the account database', error);
  return data ? rowToUser(data as AppUserRow) : undefined;
}

export async function loadUserByMobile(mobileNumber: string): Promise<User | undefined> {
  const supabase = getSupabase();
  if (!supabase) { const users = await getAll(STORES.USERS) as User[]; return users.find(u => u.mobileNumber === mobileNumber); }
  const hash = await sha512Hex(mobileNumber.trim());
  const { data, error } = await supabase
    .from('app_users')
    .select('*')
    .eq('mobile_hash', hash)
    .maybeSingle();
  if (error) throw accountDbError('Could not reach the account database', error);
  return data ? rowToUser(data as AppUserRow) : undefined;
}

function isMissingColumnError(error: { message?: string } | null, column: string): boolean {
  const message = error?.message ?? '';
  return (
    message.includes(`'${column}'`) &&
    (message.includes('schema cache') || message.includes('column') || message.includes('does not exist'))
  );
}

function accountDbError(prefix: string, error: { message?: string; code?: string } | null): Error {
  const message = error?.message ?? 'Unknown error';
  const code = (error?.code ?? '').toLowerCase();
  const permissionDenied =
    code === '42501' ||
    /permission denied|row-level security|violates row-level security/i.test(message);
  if (permissionDenied) {
    return new Error(
      'You do not have permission to access account records. Please contact your administrator.'
    );
  }
  return new Error(`${prefix}: ${message}`);
}

export async function saveUserRecord(user: User): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) {
    await putRecord(STORES.USERS, user);
    return;
  }
  const row = await userToRow(user);
  let { error } = await supabase.from('app_users').upsert(row, { onConflict: 'id' });

  // Compatibility: databases upgraded before the encrypted logo column was
  // added still lack `logo_enc`. Retry without it so sign-in/signup/profile
  // saves keep working until the hardening SQL is applied.
  if (error && isMissingColumnError(error, 'logo_enc')) {
    const { logo_enc: _logo, ...rowWithoutLogo } = row;
    ({ error } = await supabase.from('app_users').upsert(rowWithoutLogo, { onConflict: 'id' }));
  }

  if (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new Error('That username, email or mobile number is already registered.');
    }
    throw accountDbError('Could not save the account', error);
  }
}

/** Load a user's settings from Supabase (encrypted). Returns undefined if not set. */
export async function getUserSettings(userId: string): Promise<AppSettings | undefined> {
  const supabase = getSupabase();
  if (!supabase) { const u = await getById(STORES.USERS, userId) as User | undefined; return u?.settings; }
  const { data, error } = await supabase
    .from('app_users')
    .select('settings_enc')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw accountDbError('Could not reach the account database', error);
  if (!data?.settings_enc) return undefined;
  if (!hasWorkspaceKey()) return undefined;
  try {
    const decrypted = await decryptField(data.settings_enc);
    if (!decrypted) return undefined;
    return JSON.parse(decrypted) as AppSettings;
  } catch {
    return undefined;
  }
}

/** Save a user's settings to Supabase (encrypted). */
export async function updateUserSettings(userId: string, patch: Partial<AppSettings>): Promise<AppSettings> {
  const supabase = getSupabase();
  const existing = await getUserSettings(userId);
  const merged: AppSettings = { ...defaultSettings, ...(existing ?? {}), ...patch };
  if (!supabase) {
    const user = await getById(STORES.USERS, userId) as User | undefined;
    if (user) await putRecord(STORES.USERS, { ...user, settings: merged, updatedAt: new Date().toISOString() });
    return merged;
  }
  if (!hasWorkspaceKey()) throw new Error('Workspace is locked.');
  const { error } = await supabase
    .from('app_users')
    .update({ settings_enc: await encryptField(JSON.stringify(merged)) })
    .eq('id', userId);
  if (error) throw accountDbError('Could not save settings', error);
  return merged;
}

/** Test/helper: clear in-memory fallback users. */
export function clearMemoryUsers(): void {
  // no-op: in-memory fallback is owned by db/index.
}
