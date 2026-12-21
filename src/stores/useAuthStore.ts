import { create } from 'zustand';
import type { User } from '@/types';
import {
  authenticate,
  getUser,
  hasUsers,
  verifySecondFactor,
  changePassword,
  can,
  type Permission,
} from '@/services/security/auth';
import { logAudit } from '@/services/audit';
import { clearWorkspaceKey } from '@/services/workspaceKey';
import { getSupabase } from '@/services/supabase';
import type { Provider } from '@supabase/supabase-js';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { toErrorMessage } from '@/utils/errors';

const SESSION_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const SESSION_STARTED_KEY = 'exam-cell:session-started-at';

function markSessionStarted(): void {
  try { localStorage.setItem(SESSION_STARTED_KEY, String(Date.now())); } catch { /* ignore */ }
}

function clearSessionStarted(): void {
  try { localStorage.removeItem(SESSION_STARTED_KEY); } catch { /* ignore */ }
}

function isSessionExpired(): boolean {
  try {
    const raw = localStorage.getItem(SESSION_STARTED_KEY);
    if (!raw) return false;
    const started = Number(raw);
    if (!Number.isFinite(started) || started <= 0) return false;
    return Date.now() - started > SESSION_MAX_AGE_MS;
  } catch {
    return false;
  }
}


/**
 * Optional local-only demo module (`src/services/security/demoAccount.ts`).
 * The file is git-ignored and exists only on a developer's machine; fresh
 * clones and production builds load nothing here and behave identically
 * without it. The variable specifier + @vite-ignore keep bundlers from
 * resolving (or requiring) the file at build time.
 */
interface DemoModule {
  seedDemoAccount: () => Promise<boolean>;
  acceptDemoSecondFactor: (userId: string, token: string) => Promise<boolean>;
}

let demoModulePromise: Promise<DemoModule | null> | null = null;

function loadDemoModule(): Promise<DemoModule | null> {
  if (!import.meta.env.DEV) return Promise.resolve(null);
  const specifier = '../services/security/demoAccount';
  demoModulePromise ??= import(/* @vite-ignore */ specifier)
    .then(module => module as unknown as DemoModule)
    .catch(() => null);
  return demoModulePromise;
}

interface AuthState {
  user: User | null;
  hasAccounts: boolean;
  bootstrapped: boolean;
  isAuthenticated: boolean;
  requires2FA: boolean;
  pendingUserId: string | null;
  /** Username awaiting its second factor — lets the UI tailor guidance. */
  pendingUsername: string | null;
  /**
   * Account whose password step succeeded but which has no authenticator yet:
   * the OTP step can never be skipped, so login resumes only after the account
   * completes mandatory TOTP enrollment (`completeEnrollment`).
   */
  pendingEnrollmentUserId: string | null;
  loading: boolean;
  error: string | null;
  bootstrap: (force?: boolean) => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  submitSecondFactor: (input: { token?: string; backupCode?: string }) => Promise<boolean>;
  cancelSecondFactor: () => void;
  /** Sign in with an OAuth provider (Google, Apple, Microsoft/Outlook). Requires a configured Supabase project. */
  signInWithOAuth: (provider: 'google' | 'apple' | 'microsoft') => Promise<{ error: string | null }>;
  /** Establishes the session after a forced enrollment completed at login. */
  completeEnrollment: () => Promise<boolean>;
  /** Skips 2FA enrollment for now and establishes the session. */
  skipEnrollment: () => Promise<boolean>;
  /** Abandons a pending forced-enrollment login (back to the sign-in form). */
  cancelPendingEnrollment: () => void;
  logout: () => void;
  refreshUser: (user: User) => void;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  can: (permission: Permission) => boolean;
}

/**
 * StrictMode (and a fast route change) can call `bootstrap` more than once
 * before the first run finishes. Without this guard concurrent runs race each
 * other during seeding, leaving a rejected promise and an endless
 * "Preparing workspace…" spinner.
 */
let bootstrapPromise: Promise<void> | null = null;

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  hasAccounts: false,
  bootstrapped: false,
  isAuthenticated: false,
  requires2FA: false,
  pendingUserId: null,
  pendingUsername: null,
  pendingEnrollmentUserId: null,
  loading: false,
  error: null,

  async bootstrap(force = false) {
    if (get().bootstrapped && !force) return;
    if (bootstrapPromise) return bootstrapPromise;

    bootstrapPromise = (async () => {
      // Revoke local session after 3 days.
      if (isSessionExpired()) {
        void getSupabase()?.auth.signOut({ scope: 'local' });
        clearSessionStarted();
        clearWorkspaceKey();
      }

      // Optional local-only demo seed (development machines only; absent —
      // and silently skipped — in production builds and fresh clones).
      try {
        const demo = await loadDemoModule();
        await demo?.seedDemoAccount();
      } catch (error) {
        console.warn('[bootstrap] Demo account seeding skipped:', error);
      }
      let hasAccounts = false;
      try {
        hasAccounts = await hasUsers();
      } catch (error) {
        console.error('[bootstrap] Could not load accounts:', error);
      }
      set({ hasAccounts, bootstrapped: true });

      // Seed / refresh bundled college formats in the background (idempotent).
      // This is not required for auth or first paint, so it must not block boot.
      void import('@/services/documents/bundledFormats')
        .then(({ ensureBundledTemplates }) => ensureBundledTemplates())
        .catch((error) => {
          console.error('[bootstrap] Bundled college template seeding failed:', error);
        });
    })().finally(() => {
      bootstrapPromise = null;
    });

    return bootstrapPromise;
  },

  async login(username, password) {
    set({ loading: true, error: null });
    try {
      const outcome = await authenticate(username, password);
      if (outcome.status === 'ok') {
        await logAudit({
          userId: outcome.user.id,
          action: 'login',
          entityType: 'user',
          entityId: outcome.user.id,
        });
        markSessionStarted();
        set({ user: outcome.user, isAuthenticated: true, loading: false, error: null, requires2FA: false, pendingUserId: null, pendingUsername: null, pendingEnrollmentUserId: null });
        // Load the user's settings from Supabase (encrypted per-user) into the settings store.
        void useSettingsStore.getState().loadUserSettings(outcome.user.id);
        return true;
      }
      if (outcome.status === '2fa_required') {
        set({
          requires2FA: true,
          pendingUserId: outcome.user.id,
          pendingUsername: outcome.user.username,
          loading: false,
          error: null,
        });
        return false;
      }
      if (outcome.status === 'enrollment_required') {
        set({
          pendingEnrollmentUserId: outcome.user.id,
          loading: false,
          error: null,
        });
        return false;
      }
      await logAudit({
        userId: username,
        action: 'login_failed',
        entityType: 'user',
        entityId: username,
      });
      set({ loading: false, error: outcome.message });
      return false;
    } catch (error) {
      set({ loading: false, error: toErrorMessage(error) });
      return false;
    }
  },

  async signInWithOAuth(provider) {
    const supabase = getSupabase();
    if (!supabase) {
      return {
        error: 'Single sign-on is not configured for this workspace. Sign in with your username and password, or ask your administrator to configure Supabase SSO.',
      };
    }
    const providerMap: Record<'google' | 'apple' | 'microsoft', Provider> = {
      google: 'google',
      apple: 'apple',
      microsoft: 'azure',
    };
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    const redirectTo = `${window.location.origin}${base}/auth/callback`;
    set({ loading: true, error: null });
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: providerMap[provider],
        options: {
          redirectTo,
          queryParams: { access_type: 'offline', prompt: 'consent' },
        },
      });
      if (error) {
        set({ loading: false, error: error.message });
        return { error: error.message };
      }
      // signInWithOAuth redirects the browser to the provider; the session is
      // re-established on return via the /auth/callback route.
      set({ loading: false });
      return { error: null };
    } catch (error) {
      const message = toErrorMessage(error);
      set({ loading: false, error: message });
      return { error: message };
    }
  },

  async submitSecondFactor(input) {
    const pendingUserId = get().pendingUserId;
    if (!pendingUserId) return false;
    set({ loading: true, error: null });
    try {
      const demo = await loadDemoModule();
      const demoAccepted = demo
        ? await demo.acceptDemoSecondFactor(pendingUserId, input.token ?? '')
        : false;
      const result = demoAccepted
        ? { ok: true as const }
        : await verifySecondFactor(pendingUserId, input);
      if (!result.ok) {
        set({ loading: false, error: result.message ?? 'That code is not valid.' });
        return false;
      }
      const user = await getUser(pendingUserId);
      if (!user) {
        set({ loading: false, error: 'Account no longer available.' });
        return false;
      }
      await logAudit({ userId: user.id, action: 'login', entityType: 'user', entityId: user.id });
      set({
        user,
        isAuthenticated: true,
        requires2FA: false,
        pendingUserId: null,
        pendingUsername: null,
        loading: false,
      });
      // Load the user's settings from Supabase (encrypted per-user).
      void useSettingsStore.getState().loadUserSettings(user.id);
      return true;
    } catch (error) {
      set({ loading: false, error: toErrorMessage(error) });
      return false;
    }
  },

  cancelSecondFactor() {
    clearWorkspaceKey();
    set({ requires2FA: false, pendingUserId: null, pendingUsername: null, error: null });
  },

  async completeEnrollment() {
    const userId = get().pendingEnrollmentUserId;
    if (!userId) return false;
    set({ loading: true, error: null });
    try {
      const user = await getUser(userId);
      // The enrollment must have actually landed before the session starts.
      if (!user || !user.totpEnabled) {
        set({ loading: false, error: 'Account no longer available.' });
        return false;
      }
      await logAudit({ userId: user.id, action: 'login', entityType: 'user', entityId: user.id });
      set({
        user,
        isAuthenticated: true,
        requires2FA: false,
        pendingUserId: null,
        pendingUsername: null,
        pendingEnrollmentUserId: null,
        loading: false,
      });
      void useSettingsStore.getState().loadUserSettings(user.id);
      return true;
    } catch (error) {
      set({ loading: false, error: toErrorMessage(error) });
      return false;
    }
  },


  async skipEnrollment() {
    const userId = get().pendingEnrollmentUserId;
    if (!userId) return false;
    set({ loading: true, error: null });
    try {
      const user = await getUser(userId);
      if (!user) {
        set({ loading: false, error: 'Account no longer available.' });
        return false;
      }
      await logAudit({ userId: user.id, action: 'login', entityType: 'user', entityId: user.id });
      set({
        user,
        isAuthenticated: true,
        requires2FA: false,
        pendingUserId: null,
        pendingUsername: null,
        pendingEnrollmentUserId: null,
        loading: false,
      });
      void useSettingsStore.getState().loadUserSettings(user.id);
      return true;
    } catch (error) {
      set({ loading: false, error: toErrorMessage(error) });
      return false;
    }
  },

  cancelPendingEnrollment() {
    set({ pendingEnrollmentUserId: null, error: null });
  },

  logout() {
    const user = get().user;
    if (user) {
      void logAudit({ userId: user.id, action: 'logout', entityType: 'user', entityId: user.id });
    }
    // Local scope keeps other devices signed in (multi-device support).
    void getSupabase()?.auth.signOut({ scope: 'local' });
    clearSessionStarted();
    clearWorkspaceKey();
    useSettingsStore.getState().clearUserSettings();
    set({
      user: null,
      isAuthenticated: false,
      requires2FA: false,
      pendingUserId: null,
      pendingUsername: null,
      pendingEnrollmentUserId: null,
      error: null,
    });
  },

  refreshUser(user) {
    set({ user });
  },

  async changePassword(currentPassword, newPassword) {
    const user = get().user;
    if (!user) throw new Error('Not signed in.');
    await changePassword(user.id, currentPassword, newPassword);
  },

  can(permission) {
    return can(get().user?.role, permission);
  },
}));
