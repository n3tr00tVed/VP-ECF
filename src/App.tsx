import { useEffect, useRef } from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '@/app/router';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useExamStore } from '@/stores/useExamStore';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { applyBrandColorFromLogo, resetBrandColor } from '@/utils/brandColor';
import { deduplicateTemplates } from '@/services/repositories/templates';

export function App() {
  const loadSettings = useSettingsStore(state => state.load);
  const bootstrap = useAuthStore(state => state.bootstrap);
  const loadExams = useExamStore(state => state.load);
  const autoLockMinutes = useSettingsStore(state => state.settings.autoLockMinutes);
  const institutionLogo = useSettingsStore(state => state.settings.institutionLogoDataUrl);
  const updateSettings = useSettingsStore(state => state.update);
  const accountLogo = useAuthStore(state => state.user?.logoDataUrl);
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  const logout = useAuthStore(state => state.logout);

  useEffect(() => {
    void loadSettings();
    void bootstrap();
    void deduplicateTemplates();
    // Best-effort durability: ask the browser not to evict the workspace under
    // storage pressure. Ignored where the API or permission is unavailable.
    void navigator.storage?.persist?.().catch(() => undefined);
  }, [loadSettings, bootstrap]);

  useEffect(() => {
    if (isAuthenticated) void loadExams();
  }, [isAuthenticated, loadExams]);

  // The logo lives on the signed-in account: apply it once on sign-in so the
  // same logo follows the user across devices. Do not re-apply after the user
  // explicitly removes or replaces the logo in Settings.
  const logoSyncedForUser = useRef<string | null>(null);
  useEffect(() => {
    if (!isAuthenticated) {
      logoSyncedForUser.current = null;
      return;
    }
    const userId = useAuthStore.getState().user?.id ?? null;
    if (!userId || logoSyncedForUser.current === userId) return;
    logoSyncedForUser.current = userId;
    if (accountLogo && !institutionLogo?.trim()) {
      void updateSettings({ institutionLogoDataUrl: accountLogo });
    }
  }, [isAuthenticated, accountLogo, institutionLogo, updateSettings]);

  // Match the UI brand color to the institution logo only when authenticated.
  useEffect(() => {
    const logo = institutionLogo?.trim();
    if (isAuthenticated && logo) {
      void applyBrandColorFromLogo(logo);
    } else {
      resetBrandColor();
    }
  }, [isAuthenticated, institutionLogo]);

  // Keep the installed-app icon aligned with the workspace branding without a
  // rebuild for every institute. The tab title itself is owned by each screen
  // (`useDocumentTitle`) so it names the page rather than only the institute.
  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) {
      const customLogo = institutionLogo?.trim();
      icon.href = customLogo || `${import.meta.env.BASE_URL}vp_logo.png`;
      if (customLogo) icon.removeAttribute('type');
      else icon.setAttribute('type', 'image/png');
    }
  }, [institutionLogo]);

  // Revoke sessions after 3 days.
  useEffect(() => {
    if (!isAuthenticated) return;
    const check = () => {
      try {
        const raw = localStorage.getItem('exam-cell:session-started-at');
        if (!raw) return;
        if (Date.now() - Number(raw) > 3 * 24 * 60 * 60 * 1000) logout();
      } catch {
        /* ignore */
      }
    };
    check();
    const id = window.setInterval(check, 60_000);
    return () => window.clearInterval(id);
  }, [isAuthenticated, logout]);

  // Auto-lock: sign the session out after a period of inactivity.
  useEffect(() => {
    if (!isAuthenticated || autoLockMinutes <= 0) return;
    let timer = window.setTimeout(logout, autoLockMinutes * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(logout, autoLockMinutes * 60_000);
    };
    const windowEvents: Array<keyof WindowEventMap> = ['mousedown', 'keydown', 'touchstart'];
    windowEvents.forEach(event => window.addEventListener(event, reset));
    // `visibilitychange` is dispatched on the document, not the window.
    document.addEventListener('visibilitychange', reset);
    return () => {
      window.clearTimeout(timer);
      windowEvents.forEach(event => window.removeEventListener(event, reset));
      document.removeEventListener('visibilitychange', reset);
    };
  }, [isAuthenticated, autoLockMinutes, logout]);

  return (
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  );
}
