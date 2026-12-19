import { Link } from 'react-router-dom';
import { ArrowLeft, Compass, Home, LifeBuoy } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { useAuthStore } from '@/stores/useAuthStore';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

/**
 * 404 screen.
 *
 * Rendered both inside the authenticated shell (unknown workspace path) and as
 * a public fallback, so it offers a route back either way instead of a dead end.
 */
export function NotFoundPage() {
  useDocumentTitle('Page not found');
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 py-12 text-center">
      <Link
        to={isAuthenticated ? '/' : '/welcome'}
        aria-label="Go to the home screen"
        className="rounded-xl transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
      >
        <InstitutionLogo size="md" />
      </Link>

      <div className="mt-8 flex items-center gap-3" aria-hidden="true">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-50 text-primary-700">
          <Compass className="h-5 w-5" />
        </span>
        <p className="text-4xl font-extrabold tracking-tight text-slate-300">404</p>
      </div>

      <h1 className="mt-4 text-xl font-semibold text-slate-900">This page is not in the exam pack</h1>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-500">
        The address may be mistyped, or the screen may have moved. Nothing has been changed in
        your workspace.
      </p>

      <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row">
        <Link to={isAuthenticated ? '/' : '/welcome'}>
          <Button icon={<Home className="h-4 w-4" />}>
            {isAuthenticated ? 'Back to dashboard' : 'Back to overview'}
          </Button>
        </Link>
        {!isAuthenticated && (
          <Link to="/login">
            <Button variant="outline" icon={<ArrowLeft className="h-4 w-4" />}>
              Sign in
            </Button>
          </Link>
        )}
        {isAuthenticated && (
          <Link to="/settings">
            <Button variant="outline" icon={<LifeBuoy className="h-4 w-4" />}>
              Settings &amp; support
            </Button>
          </Link>
        )}
      </div>
    </div>
  );
}
