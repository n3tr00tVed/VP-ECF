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
  | { status: 'enrollment_required'; user: User }
  | { status: 'invalid'; message: string }
  | { status: 'locked'; message: string };

export async function hasUsers(): Promise<boolean> {
  const supabase = getSupabase();
  if (supabase) {
    // SECURITY DEFINER RPC that returns only a boolean; works before sign-in.
    const { data, error } = await supabase.rpc('app_has_users');
    if (!error && typeof data === 'boolean') return data;

    // If the RPC is unavailable or denied, do not falsely report "no accounts".
    // (That would show a misleading first-time setup prompt on existing deployments.)
    if (error) {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData.session) {
        const users = await loadUsers();
        return users.length > 0;
      }
      return true;
    }

    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) return false;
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

/** Build a valid username from the email local-part (no username field needed at signup). */
function deriveUsername(email: string): string {
  const local = (email.split('@')[0] ?? '').trim().toLowerCase();
  let base = local.replace(/[^a-z0-9._-]/g, '.').replace(/^[^a-z0-9]+/, '').slice(0, 28);
  if (base.length < 3) base = `user.${base}`.replace(/[^a-z0-9._-]/g, '');
  return base.slice(0, 32) || 'user';
}

function resolveUsername(input: CreateUserInput): string {
  const explicit = (input.username ?? '').trim().toLowerCase();
  return explicit || deriveUsername(input.email);
}
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 200;

/**
 * Backstop validation for account creation. The UI validates first; this
 * guarantees no caller can persist a malformed account or a megabyte-long
 * password that would make PBKDF2 needlessly expensive.
 */
function validateNewAccount(input: CreateUserInput & { username: string }): void {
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
  /** Optional: when omitted, derived from the email address. */
  username?: string;
  email: string;
  mobileNumber: string;
  displayName: string;
  password: string;
  role: UserRole;
  /** Optional institution logo (data URL) stored on the account. */
  logoDataUrl?: string;
}

async function persistUser(input: CreateUserInput, existingId?: string): Promise<User> {
  const normalized: CreateUserInput & { username: string } = {
    ...input,
    username: resolveUsername(input),
    email: normalizeEmailAddress(input.email),
  };
  validateNewAccount(normalized);
  const password = await hashPassword(input.password);
  const timestamp = nowIso();
  const supabase = getSupabase();
  let id = existingId ?? newId();
  if (supabase) {
    const email = normalized.email;
    // If an administrator is signed in while creating another account,
    // auth.signUp() would replace their session with the new user's session.
    // Capture it so we can restore the administrator afterwards.
    const { data: previousSessionData } = await supabase.auth.getSession();
    const previousSession = previousSessionData.session ?? null;
    const { data, error } = await supabase.auth.signUp({
      email,
      password: input.password,
      options: {
        data: {
          username: normalized.username,
          display_name: input.displayName.trim(),
          mobile_number: normalizeMobileNumber(input.mobileNumber),
        },
      },
    });
    if (error) throw new Error(error.message || 'Could not register account in Supabase.');
    // Supabase returns a user with no identities when the email is already taken.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('An account with this email already exists. Sign in instead.');
    }
    if (data.user?.id) id = data.user.id;
    if (!data.session) {
      // Email confirmation is enabled in Supabase Auth. The account and its
      // app_users profile exist, but no session can be created until the link
      // is confirmed. Disable "Confirm email" for instant sign-in.
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email,
        password: input.password,
      });
      if (signInErr) {
        throw new Error(
          'Account created. Confirm your email address to sign in (or disable “Confirm email” in Supabase → Authentication → Providers → Email).'
        );
      }
    }
    if (
      previousSession &&
      previousSession.user.id !== id &&
      previousSession.refresh_token
    ) {
      const { error: restoreError } = await supabase.auth.setSession({
        access_token: previousSession.access_token,
        refresh_token: previousSession.refresh_token,
      });
      if (restoreError) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
        throw new Error('Account was created, but your administrator session could not be restored. Please sign in again.');
      }
    }
  }
  const user: User = {
    id,
    username: normalized.username,
    email: normalized.email,
    mobileNumber: normalizeMobileNumber(normalized.mobileNumber),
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
    if (!supabase && (await loadUsers()).length > 0) {
      // Local mode: only an administrator can add accounts to an existing workspace.
      throw new Error(
        'Accounts are created by an administrator. Ask your administrator to add you.'
      );
    }
    // Supabase mode: each account gets a workspace key wrapped under its own
    // password. (Data is isolated per account by RLS / owner_id.)
    dek = generateWorkspaceKey();
    setWorkspaceKey(dek);
  }
  const keySalt = toBase64(randomBytes(16));
  user.keySalt = keySalt;
  user.wrappedKey = await wrapWorkspaceKey(dek, normalized.password, keySalt);
  try {
    await saveUserRecord(user);
  } catch (error) {
    // A username auto-derived from the email local-part can collide with an
    // existing account; retry once with a short random suffix.
    const message = error instanceof Error ? error.message : String(error);
    if (!input.username && /already registered/i.test(message)) {
      const suffix = Math.random().toString(36).slice(2, 6);
      user.username = `${normalized.username.slice(0, 26)}.${suffix}`.slice(0, 32);
      await saveUserRecord(user);
    } else {
      throw error;
    }
  }
  return user;
}

export async function createUser(input: CreateUserInput): Promise<User> {
  const username = resolveUsername(input);
  const existingUsername = await findUserByUsername(username);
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
  if (await hasUsers()) {
    // In Supabase mode a later sign-up is a normal staff account, not an admin.
    if (getSupabase()) return persistUser({ ...input, role: 'staff' });
    throw new Error('An administrator account already exists.');
  }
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

  const supabase = getSupabase();
  if (supabase) {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      throw new Error(error.message || 'Could not update the sign-in password.');
    }
  }

  try {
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
  } catch (error) {
    // Best-effort rollback: keep Supabase Auth password aligned with the
    // stored wrapped key when the local/profile save fails.
    if (supabase) {
      await supabase.auth.updateUser({ password: currentPassword }).catch(() => undefined);
    }
    throw error;
  }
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
    if (identifier.includes('@')) {
      const email = normalizeEmailAddress(identifier);
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { status: 'invalid', message: error.message || 'Incorrect email or password.' };
      const { data: sessionData } = await supabase.auth.getSession();
      const authUser = sessionData.session?.user;
      const uid = authUser?.id;
      if (uid) {
        let user = await loadUserById(uid);
        if (!user) {
          // Self-heal: the auth trigger created (or will create) the profile row,
          // but keep the app usable even if the trigger is missing.
          const meta = (authUser?.user_metadata ?? {}) as Record<string, unknown>;
          const metaUsername =
            typeof meta.username === 'string' ? meta.username : email.split('@')[0] ?? 'user';
          const metaDisplay =
            typeof meta.display_name === 'string' ? meta.display_name : metaUsername;
          user = {
            id: uid,
            username: metaUsername.trim().toLowerCase(),
            email,
            displayName: metaDisplay,
            role: 'staff',
            totpEnabled: false,
            backupCodes: [],
            createdAt: nowIso(),
            updatedAt: nowIso(),
            isActive: true,
          };
          try {
            await saveUserRecord(user);
          } catch {
            // Profile insert is best effort; the DB trigger should already have created it.
          }
        }
        if (user) {
          if (!user.isActive) {
            await supabase.auth.signOut();
            return {
              status: 'invalid',
              message: 'This account has been deactivated. Contact your administrator.',
            };
          }
          if (user.wrappedKey && user.keySalt) {
            try { setWorkspaceKey(await unwrapWorkspaceKey(user.wrappedKey, password, user.keySalt)); }
            catch { return { status: 'invalid', message: 'Could not unlock workspace key. Check password.' }; }
          } else {
            const dek = getWorkspaceKey() ?? generateWorkspaceKey();
            setWorkspaceKey(dek);
            try {
              const keySalt = toBase64(randomBytes(16));
              const wrappedKey = await wrapWorkspaceKey(dek, password, keySalt);
              user = { ...user, keySalt, wrappedKey, updatedAt: nowIso() };
              await saveUserRecord(user);
            } catch { /* best effort */ }
          }
          // Reload now that the workspace key is unlocked: encrypted profile
          // fields (name, email, username, mobile) are only readable with it.
          const refreshed = await loadUserById(uid);
          if (refreshed) user = refreshed;

          // Repair/complete the profile if the row was created by the DB
          // trigger and never populated by the client.
          if (!user.email || !user.username || !user.displayName) {
            const meta = (authUser?.user_metadata ?? {}) as Record<string, unknown>;
            const fallbackUsername =
              (typeof meta.username === 'string' && meta.username) ||
              email.split('@')[0] ||
              'user';
            const fallbackDisplay =
              (typeof meta.display_name === 'string' && meta.display_name) || fallbackUsername;
            user = {
              ...user,
              email: user.email || email,
              username: user.username || fallbackUsername.trim().toLowerCase(),
              displayName: user.displayName || fallbackDisplay,
              updatedAt: nowIso(),
            };
            try {
              await saveUserRecord(user);
            } catch {
              // Best effort; login continues with the in-memory profile.
            }
          }

          // Backfill credential metadata (salt, hash, KDF, iterations) if the
          // profile row was created by the DB trigger or predates this code.
          if (
            !user.passwordHash ||
            !user.passwordSalt ||
            !user.passwordIterations ||
            !user.passwordKdf
          ) {
            try {
              const credentials = await hashPassword(password);
              user = {
                ...user,
                passwordSalt: credentials.salt,
                passwordHash: credentials.hash,
                passwordIterations: credentials.iterations,
                passwordKdf: credentials.kdf,
                updatedAt: nowIso(),
              };
              await saveUserRecord(user);
            } catch {
              // Best effort: sign-in still succeeds through Supabase Auth.
            }
          }
          if (user.totpEnabled && user.totpSecret) {
            return { status: '2fa_required', user };
          }
          // Password verified but 2FA not enrolled yet: offer enrollment (skip available).
          return { status: 'enrollment_required', user };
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
  // Password verified but 2FA not enrolled yet: offer enrollment (skip available).
  return { status: 'enrollment_required', user: current };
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
  if (!user || !user.isActive) {
    registerOtpFailure(userId);
    return { ok: false, message: 'That code is not valid.' };
  }
  if (!user.totpSecret) {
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
  if (!user || !user.isActive) throw new Error('User not found.');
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

async function assertNotLastActiveAdmin(userId: string, next: { isActive?: boolean; role?: UserRole }): Promise<void> {
  const users = await listUsers();
  const target = users.find((u) => u.id === userId);
  if (!target) return;
  const activeAdmins = users.filter((u) => u.isActive && u.role === 'admin');
  const removesAdmin =
    target.role === 'admin' &&
    target.isActive &&
    ((next.isActive === false) || (next.role !== undefined && next.role !== 'admin'));
  if (removesAdmin && activeAdmins.length <= 1) {
    throw new Error('Cannot remove or deactivate the last active administrator.');
  }
}

export async function setUserActive(userId: string, isActive: boolean): Promise<void> {
  const user = await loadUserById(userId);
  if (!user) return;
  if (user.isActive === isActive) return;
  await assertNotLastActiveAdmin(userId, { isActive });
  await saveUserRecord({ ...user, isActive, updatedAt: nowIso() });
}

export async function updateUserAccount(
  userId: string,
  patch: { displayName?: string; mobileNumber?: string; role?: UserRole }
): Promise<User> {
  const user = await loadUserById(userId);
  if (!user) throw new Error('User not found.');
  if (patch.role !== undefined && patch.role !== user.role) {
    await assertNotLastActiveAdmin(userId, { role: patch.role });
  }
  const next: User = {
    ...user,
    displayName: patch.displayName?.trim() ? patch.displayName.trim() : user.displayName,
    mobileNumber: patch.mobileNumber !== undefined ? normalizeMobileNumber(patch.mobileNumber) : user.mobileNumber,
    role: patch.role ?? user.role,
    updatedAt: nowIso(),
  };
  await saveUserRecord(next);
  return next;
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
  | 'documents.view'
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
    'documents.view',
    'templates.manage',
    'settings.manage',
    'users.manage',
    'audit.view',
  ],
  staff: [
    'documents.view',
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
