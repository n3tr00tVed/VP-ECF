import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { institutionDisplayName } from '@/utils/institution';

/**
 * Slim workspace footer: dynamic copyright and navigation links.
 */
export function AppFooter() {
  const institutionName = useSettingsStore(state => state.settings.institutionName);
  const year = new Date().getFullYear();

  return (
    <footer className="mt-10 border-t border-slate-200/70 pt-5 text-xs text-slate-500">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <InstitutionLogo size="xs" decorative />
          <p className="min-w-0 truncate">
            © {year} ECF
            <span className="mx-1.5 text-slate-300" aria-hidden="true">
              ·
            </span>
            {institutionDisplayName(institutionName)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Link
            to="/welcome"
            className="font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            About
          </Link>
          <Link
            to="/terms"
            className="font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            Terms &amp; Conditions
          </Link>
          <span className="inline-flex items-center gap-1 text-slate-500">
            <ShieldCheck className="h-3 w-3 text-accent-600" aria-hidden="true" />
            Role-based access
          </span>
        </div>
      </div>
    </footer>
  );
}
