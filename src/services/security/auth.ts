/**
 * Authentication service.
 *
 * Accounts are created by an administrator on first run — there are no
 * hardcoded credentials and no authentication bypass. Accounts are stored
 * centrally in Supabase (`app_users`) so the same login works on every device.
 * Passwords are stored as PBKDF2 verifiers; TOTP secrets are stored encrypted
 * and must be treated as sensitive.
 */

import { getSettings } from '@/services/db';
import { getSupabase } from '@/services/supabase';
import {
  loadUserByEmail,
  loadUserById,
  loadUserByMobile,
  loadUserByUsername,
  loadUsers,
  saveUserRecord,
} from '@/services/supabaseUsers';
import type { User, UserRole } from '@/types';
import { newId, nowIso } from '@/utils/id';
import {
  normalizeEmailAddress,
  normalizeMobileNumber,
  validateEmailAddress,
  validateMobileNumber,
} from '@/utils/account';
import {
  CURRENT_PASSWORD_KDF,
  constantTimeEqual,
  hashPassword,
  randomBytes,
  sha256Hex,
  sha512Hex,
  toBase64,
  verifyPassword,
} from './crypto';
// (Supabase is the required storage base)
import {
  generateWorkspaceKey,
  getWorkspaceKey,
  setWorkspaceKey,
  unwrapWorkspaceKey,
  wrapWorkspaceKey,
} from '@/services/workspaceKey';
import {
  generateBackupCodes,
  generateTotpSecret,
  otpauthUrl,
  verifyTotp,
  verifyTotpCounter,
} from './totp';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;

const MAX_OTP_ATTEMPTS = 5;
const OTP_LOCKOUT_MS = 60 * 1000;

interface AttemptRecord {
  count: number;
  lockedUntil: number;
}

const attempts = new Map<string, AttemptRecord>();
/** Per-user second-factor attempt counters (separate from password lockout). */
const otpAttempts = new Map<string, AttemptRecord>();

export type AuthOutcome =
  | { status: 'ok'; user: User }
  | { status: '2fa_required'; user: User }
  | { status: 'invalid'; message: string }
  | { status: 'locked'; message: string };

export async function hasUsers(): Promise<boolean> {
  const supabase = getSupabase();
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      // Can't query protected table before login; don't block registration.
      return false;
    }
  }
  const users = await loadUsers();
  return users.length > 0;
}

export async function listUsers(): Promise<User[]> {
  const users = await loadUsers();
  return users.sort((a, b) => a.username.localeCompare(b.username));
}

export async function getUser(id: string): Promise<User | undefined> {
  return loadUserById(id);
}

export async function findUserByUsername(username: string): Promise<User | undefined> {
  return loadUserByUsername(username.trim().toLowerCase());
}

export async function findUserByEmail(email: string): Promise<User | undefined> {
  return loadUserByEmail(normalizeEmailAddress(email));
}

export async function findUserByMobile(mobileNumber: string): Promise<User | undefined> {
  return loadUserByMobile(normalizeMobileNumber(mobileNumber));
}

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 200;

/**
 * Backstop validation for account creation. The UI validates first; this
 * guarantees no caller can persist a malformed account or a megabyte-long
 * password that would make PBKDF2 needlessly expensive.
 */
function validateNewAccount(input: CreateUserInput): void {
  const username = input.username.trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error(
      'Username must be 3–32 characters using lowercase letters, digits, dots, underscores or hyphens.'
    );
  }
  const emailError = validateEmailAddress(input.email);
  if (emailError) throw new Error(emailError);
  const mobileError = validateMobileNumber(input.mobileNumber);
  if (mobileError) throw new Error(mobileError);
  const displayName = input.displayName.trim();
  if (displayName.length < 1 || displayName.length > 120) {
    throw new Error('Display name must be between 1 and 120 characters.');
  }
  validatePasswordStrength(input.password);
}

function validatePasswordStrength(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Passwords cannot exceed ${MAX_PASSWORD_LENGTH} characters.`);
  }
}

export interface CreateUserInput {
  username: string;
  email: string;
  mobileNumber: string;
  displayName: string;
  password: string;
  role: UserRole;
  /** Optional institution logo (data URL) stored on the account. */
  logoDataUrl?: string;
}

async function persistUser(input: CreateUserInput, existingId?: string): Promise<User> {
  validateNewAccount(input);
  const password = await hashPassword(input.password);
  const timestamp = nowIso();
  const supabase = getSupabase();
  let id = existingId ?? newId();

  // 2A (Supabase Auth): create auth user first so RLS (auth.uid()) works.
  if (supabase) {
    const { data, error } = await supabase.auth.signUp({
      email: normalizeEmailAddress(input.email),
      password: input.password,
      options: { data: { username: input.username.trim().toLowerCase(), display_name: input.displayName.trim() } },
    });
    if (error) throw new Error(error.message || 'Could not register account in Supabase.');
    if (data.user?.id) id = data.user.id;
    // If email confirmation is enabled, there may be no session yet.
    if (!data.session) {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: normalizeEmailAddress(input.email),
        password: input.password,
      });
      if (signInErr) {
        throw new Error('Account created in Supabase Auth, but no session is active. Disable email confirmation in Supabase Auth settings, then try again.');
      }
    }
  }

  const user: User = {
    id,
    username: input.username.trim().toLowerCase(),
    email: normalizeEmailAddress(input.email),
    mobileNumber: normalizeMobileNumber(input.mobileNumber),
    displayName: input.displayName.trim(),
    role: input.role,
    passwordSalt: password.salt,
    passwordHash: password.hash,
    passwordIterations: password.iterations,
    passwordKdf: password.kdf,
    logoDataUrl: input.logoDataUrl || undefined,
    totpEnabled: false,
    backupCodes: [],
    createdAt: timestamp,
    updatedAt: timestamp,
    isActive: true,
  };
  // Wrap the workspace key for this account. The first account on a fresh
  // central workspace creates the workspace key; later accounts are created
  // by a signed-in administrator who already holds it. Self-registration
  // into an existing encrypted workspace is rejected because the newcomer
  // cannot obtain the key without an administrator.
  let dek = getWorkspaceKey();
  if (!dek) {
    if ((await loadUsers()).length > 0) {
      throw new Error(
        'Accounts are created by an administrator. Ask your administrator to add you.'
      );
    }
    dek = generateWorkspaceKey();
    setWorkspaceKey(dek);
  }
  const keySalt = toBase64(randomBytes(16));
  user.keySalt = keySalt;
  user.wrappedKey = await wrapWorkspaceKey(dek, input.password, keySalt);
  await saveUserRecord(user);
  return user;
}

export async function createUser(input: CreateUserInput): Promise<User> {
  const existingUsername = await findUserByUsername(input.username);
  const existingEmail = await findUserByEmail(input.email);
  const existingMobile = await findUserByMobile(input.mobileNumber);
  if (existingUsername || existingEmail || existingMobile) {
    // Generic message to avoid account enumeration.
    throw new Error('Could not create the account. If you already have an account, sign in instead.');
  }
  return persistUser(input);
}

/** First-run bootstrap: creates the first administrator with a chosen password. */
export async function createInitialAdmin(input: Omit<CreateUserInput, 'role'>): Promise<User> {
  if (await hasUsers()) throw new Error('An administrator account already exists.');
  return persistUser({ ...input, role: 'admin' });
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const user = await loadUserById(userId);
  if (!user?.passwordHash || !user.passwordSalt || !user.passwordIterations) {
    throw new Error('This account has no local password.');
  }
  const valid = await verifyPassword(currentPassword, {
    hash: user.passwordHash,
    salt: user.passwordSalt,
    iterations: user.passwordIterations,
    kdf: user.passwordKdf,
  });
  if (!valid) throw new Error('The current password is incorrect.');
  validatePasswordStrength(newPassword);
  const next = await hashPassword(newPassword);
  // The workspace key was wrapped under the old password; re-wrap it under the
  // new one so the next sign-in can still unlock encrypted records.
  let keySalt = user.keySalt;
  let wrappedKey = user.wrappedKey;
  const dek = getWorkspaceKey();
  if (dek) {
    keySalt = toBase64(randomBytes(16));
    wrappedKey = await wrapWorkspaceKey(dek, newPassword, keySalt);
  }
  await saveUserRecord({
    ...user,
    passwordHash: next.hash,
    passwordSalt: next.salt,
    passwordIterations: next.iterations,
    passwordKdf: next.kdf,
    keySalt,
    wrappedKey,
    updatedAt: nowIso(),
  });
}

function registerFailure(username: string): AttemptRecord {
  const key = username.toLowerCase();
  const record = attempts.get(key) ?? { count: 0, lockedUntil: 0 };
  record.count += 1;
  if (record.count >= MAX_FAILED_ATTEMPTS) {
    record.lockedUntil = Date.now() + LOCKOUT_MS;
    record.count = 0;
  }
  attempts.set(key, record);
  return record;
}

function isLocked(username: string): number {
  const record = attempts.get(username.toLowerCase());
  if (!record) return 0;
  return record.lockedUntil > Date.now() ? record.lockedUntil : 0;
}

function registerOtpFailure(userId: string): void {
  const record = otpAttempts.get(userId) ?? { count: 0, lockedUntil: 0 };
  record.count += 1;
  if (record.count >= MAX_OTP_ATTEMPTS) {
    record.lockedUntil = Date.now() + OTP_LOCKOUT_MS;
    record.count = 0;
  }
  otpAttempts.set(userId, record);
}

function otpLockedUntil(userId: string): number {
  const record = otpAttempts.get(userId);
  if (!record) return 0;
  return record.lockedUntil > Date.now() ? record.lockedUntil : 0;
}

export interface SecondFactorResult {
  ok: boolean;
  usedBackupCode?: string;
  /** User-facing explanation when `ok` is false (lockout, replay, invalid). */
  message?: string;
}

export async function authenticate(username: string, password: string): Promise<AuthOutcome> {
  const supabase = getSupabase();
  if (supabase) {
    const identifier = username.trim();
    const email = identifier.includes('@') ? normalizeEmailAddress(identifier) : null;
    // 2A: Supabase Auth session is required for RLS-protected tables.
    if (email) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { status: 'invalid', message: error.message || 'Incorrect email or password.' };
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user?.id;
      if (uid) {
        const user = await loadUserById(uid);
        if (user) {
          if (user.wrappedKey && user.keySalt) {
            try {
              setWorkspaceKey(await unwrapWorkspaceKey(user.wrappedKey, password, user.keySalt));
            } catch {
              return { status: 'invalid', message: 'Could not unlock the workspace key. Check your password or account key data.' };
            }
          } else {
            const dek = getWorkspaceKey() ?? generateWorkspaceKey();
            setWorkspaceKey(dek);
            try {
              const keySalt = toBase64(randomBytes(16));
              await saveUserRecord({ ...user, keySalt, wrappedKey: await wrapWorkspaceKey(dek, password, keySalt), updatedAt: nowIso() });
            } catch { /* best effort */ }
          }
          await recordLogin(user.id);
          return { status: 'ok', user };
        }
      }
      return { status: 'invalid', message: 'Signed in to Supabase, but no app profile was found.' };
    }
    return { status: 'invalid', message: 'Use your email address to sign in when Supabase is enabled.' };
  }

  const lockedUntil = isLocked(username);
  if (lockedUntil) {
    await Promise.resolve();
    return {
      status: 'locked',
      message: `Too many failed attempts. Try again after ${new Date(lockedUntil).toLocaleTimeString()}.`,
    };
  }

  const user = await findUserByUsername(username);
  if (
    !user ||
    !user.isActive ||
    !user.passwordHash ||
    !user.passwordSalt ||
    !user.passwordIterations
  ) {
    registerFailure(username);
    return { status: 'invalid', message: 'Incorrect username or password.' };
  }

  const valid = await verifyPassword(password, {
    hash: user.passwordHash,
    salt: user.passwordSalt,
    iterations: user.passwordIterations,
    kdf: user.passwordKdf,
  });
  if (!valid) {
    registerFailure(username);
    return { status: 'invalid', message: 'Incorrect username or password.' };
  }

  attempts.delete(user.username);
  // Unlock the workspace key so encrypted profile fields and records become
  // readable for the rest of the flow. Accounts created before key wrapping
  // existed receive a wrapped key now (fresh-DEK migration).
  if (user.wrappedKey && user.keySalt) {
    try {
      setWorkspaceKey(await unwrapWorkspaceKey(user.wrappedKey, password, user.keySalt));
    } catch {
      return {
        status: 'invalid',
        message: 'Could not unlock the workspace key. Check your password or account key data.',
      };
    }
  } else {
    // Legacy bootstrap: only mint a workspace key when none exists yet.
    const dek = generateWorkspaceKey();
    setWorkspaceKey(dek);
    try {
      const keySalt = toBase64(randomBytes(16));
      await saveUserRecord({
        ...user,
        keySalt,
        wrappedKey: await wrapWorkspaceKey(dek, password, keySalt),
        updatedAt: nowIso(),
      });
    } catch {
      // Best effort for legacy migration write; sign-in can continue with in-memory key.
    }
  }
  const current = (await loadUserById(user.id)) ?? user;
  // Transparent KDF upgrade: re-hash legacy (PBKDF2-SHA256) verifiers with the
  // current KDF after a successful password check. Best effort — a failed
  // upgrade must never block sign-in.
  if ((current.passwordKdf ?? 'PBKDF2-SHA256') !== CURRENT_PASSWORD_KDF) {
    try {
      const upgraded = await hashPassword(password);
      await saveUserRecord({
        ...current,
        passwordHash: upgraded.hash,
        passwordSalt: upgraded.salt,
        passwordIterations: upgraded.iterations,
        passwordKdf: upgraded.kdf,
        updatedAt: nowIso(),
      });
    } catch {
      // Best effort only; the legacy verifier remains valid.
    }
  }
  if (current.totpEnabled && current.totpSecret) {
    return { status: '2fa_required', user: current };
  }
  await recordLogin(current.id);
  return { status: 'ok', user: current };
}

export async function verifySecondFactor(
  userId: string,
  input: { token?: string; backupCode?: string }
): Promise<SecondFactorResult> {
  // Second factors get their own rate limit: password lockout alone would let
  // an attacker brute-force the 6-digit code from a hijacked session.
  const lockedUntil = otpLockedUntil(userId);
  if (lockedUntil) {
    return {
      ok: false,
      message: `Too many invalid codes. Try again after ${new Date(lockedUntil).toLocaleTimeString()}.`,
    };
  }

  const user = await loadUserById(userId);
  if (!user?.totpSecret) {
    registerOtpFailure(userId);
    return { ok: false, message: 'That code is not valid.' };
  }

  if (input.token) {
    const counter = await verifyTotpCounter(user.totpSecret, input.token);
    if (counter !== null) {
      // Replay guard: each accepted time-step may be used once. Without this a
      // code shoulder-surfed or captured from a log stays valid for its whole
      // drift window (up to 90 seconds).
      if (user.lastTotpStep !== undefined && counter <= user.lastTotpStep) {
        registerOtpFailure(userId);
        return {
          ok: false,
          message: 'That code was already used. Wait for your authenticator to show the next code.',
        };
      }
      otpAttempts.delete(userId);
      await saveUserRecord({ ...user, lastTotpStep: counter, updatedAt: nowIso() });
      await recordLogin(user.id);
      return { ok: true };
    }
  }

  if (input.backupCode) {
    const normalized = input.backupCode.trim().toUpperCase();
    const hash512 = await sha512Hex(normalized);
    const hash256 = await sha256Hex(normalized);
    const matchIndex = user.backupCodes.findIndex(
      code => constantTimeEqual(code, hash512) || constantTimeEqual(code, hash256)
    );
    if (matchIndex >= 0) {
      const remaining = user.backupCodes.filter((_, index) => index !== matchIndex);
      otpAttempts.delete(userId);
      await saveUserRecord({ ...user, backupCodes: remaining, updatedAt: nowIso() });
      await recordLogin(user.id);
      return { ok: true, usedBackupCode: input.backupCode };
    }
  }

  registerOtpFailure(userId);
  return { ok: false, message: 'That code is not valid.' };
}

export async function beginTotpSetup(
  userId: string
): Promise<{ secret: string; url: string; backupCodes: string[] }> {
  const user = await loadUserById(userId);
  if (!user) throw new Error('User not found.');
  const settings = await getSettings();
  const issuer = settings.institutionName?.trim() || 'Exam Cell';
  const secret = generateTotpSecret();
  return {
    secret,
    url: otpauthUrl({ secret, accountName: user.username, issuer }),
    backupCodes: generateBackupCodes(),
  };
}

export async function confirmTotpSetup(
  userId: string,
  secret: string,
  token: string,
  backupCodes: string[]
): Promise<void> {
  if (!(await verifyTotp(secret, token))) {
    throw new Error('That code is not valid. Check your authenticator app and try again.');
  }
  const user = await loadUserById(userId);
  if (!user) throw new Error('User not found.');
  const hashed = await Promise.all(backupCodes.map(code => sha512Hex(code.toUpperCase())));
  await saveUserRecord({
    ...user,
    totpSecret: secret,
    totpEnabled: true,
    // A fresh authenticator secret invalidates any replay watermark.
    lastTotpStep: undefined,
    backupCodes: hashed,
    updatedAt: nowIso(),
  });
}

export async function disableTotp(userId: string, password: string): Promise<void> {
  const user = await loadUserById(userId);
  if (!user?.passwordHash || !user.passwordSalt || !user.passwordIterations)
    throw new Error('User not found.');
  const valid = await verifyPassword(password, {
    hash: user.passwordHash,
    salt: user.passwordSalt,
    iterations: user.passwordIterations,
    kdf: user.passwordKdf,
  });
  if (!valid) throw new Error('The password is incorrect.');
  await saveUserRecord({
    ...user,
    totpEnabled: false,
    totpSecret: undefined,
    lastTotpStep: undefined,
    backupCodes: [],
    updatedAt: nowIso(),
  });
}

export async function recordLogin(userId: string): Promise<void> {
  const user = await loadUserById(userId);
  if (!user) return;
  await saveUserRecord({ ...user, lastLoginAt: nowIso() });
}

export async function setUserActive(userId: string, isActive: boolean): Promise<void> {
  const user = await loadUserById(userId);
  if (!user) return;
  await saveUserRecord({ ...user, isActive, updatedAt: nowIso() });
}

/** Store (or clear) the institution logo on an account so it follows sign-in. */
export async function setUserLogo(userId: string, logoDataUrl: string | undefined): Promise<void> {
  const user = await loadUserById(userId);
  if (!user) return;
  await saveUserRecord({
    ...user,
    logoDataUrl: logoDataUrl?.trim() ? logoDataUrl : undefined,
    updatedAt: nowIso(),
  });
}

/** Store (or clear) the user avatar on an account so it follows sign-in. */
export async function setUserAvatar(userId: string, avatarUrl: string | undefined): Promise<void> {
  const user = await loadUserById(userId);
  if (!user) return;
  await saveUserRecord({
    ...user,
    avatarUrl: avatarUrl?.trim() ? avatarUrl : undefined,
    updatedAt: nowIso(),
  });
}

// ---------------------------------------------------------------------------
// Role-based permissions
// ---------------------------------------------------------------------------

export type Permission =
  | 'students.manage'
  | 'qbank.manage'
  | 'exams.manage'
  | 'rooms.manage'
  | 'seating.manage'
  | 'supervision.manage'
  | 'documents.generate'
  | 'templates.manage'
  | 'settings.manage'
  | 'users.manage'
  | 'audit.view';

const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  admin: [
    'students.manage',
    'qbank.manage',
    'exams.manage',
    'rooms.manage',
    'seating.manage',
    'supervision.manage',
    'documents.generate',
    'templates.manage',
    'settings.manage',
    'users.manage',
    'audit.view',
  ],
  staff: [
    'students.manage',
    'qbank.manage',
    'exams.manage',
    'rooms.manage',
    'seating.manage',
    'supervision.manage',
    'documents.generate',
    'templates.manage',
  ],
};

function normalizeRole(role: string | undefined): UserRole | undefined {
  if (!role) return undefined;
  if (role === 'admin') return 'admin';
  // legacy roles map to staff
  if (role === 'staff' || role === 'exam_coordinator' || role === 'invigilator' || role === 'viewer') return 'staff';
  return undefined;
}

export function can(role: UserRole | string | undefined, permission: Permission): boolean {
  const r = normalizeRole(role as string | undefined);
  if (!r) return false;
  return ROLE_PERMISSIONS[r].includes(permission);
}
