import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { LoadingBlock } from '@/components/ui/Feedback';

/**
 * Gate for protected routes. When `settings.requireAuth` is enabled an
 * authenticated session is mandatory; the login screen also handles first-run
 * administrator creation when no accounts exist yet.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const bootstrapped = useAuthStore(state => state.bootstrapped);
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  const settingsLoaded = useSettingsStore(state => state.loaded);
  const requireAuth = useSettingsStore(state => state.settings.requireAuth);
  const location = useLocation();

  if (!bootstrapped || !settingsLoaded) {
    return <LoadingBlock label="Preparing workspace…" />;
  }

  if (requireAuth && !isAuthenticated) {
    // Visitors who open the site root see the public overview, not the sign-in
    // form. Deep links still go to /login so the user can return there after
    // signing in. When authentication is deliberately disabled the root stays
    // the dashboard.
    if (location.pathname === '/') {
      return <Navigate to="/welcome" replace />;
    }
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return <>{children}</>;
}
