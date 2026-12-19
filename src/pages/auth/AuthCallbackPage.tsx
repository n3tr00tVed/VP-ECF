import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Alert, LoadingBlock } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { getSupabase } from '@/services/supabase';
import { toErrorMessage } from '@/utils/errors';

/**
 * Handles the return redirect from Supabase OAuth providers (Google, Apple,
 * Microsoft). Validates any returned error or session instead of falling
 * through to a 404 page.
 */
export function AuthCallbackPage() {
  useDocumentTitle('Completing sign-in');
  const location = useLocation();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'checking' | 'error' | 'linked'>('checking');
  const [message, setMessage] = useState<string>('');

  useEffect(() => {
    let cancelled = false;

    async function resolveCallback() {
      const searchParams = new URLSearchParams(location.search);
      const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
      const oauthError =
        searchParams.get('error_description') ??
        hashParams.get('error_description') ??
        searchParams.get('error') ??
        hashParams.get('error');

      if (oauthError) {
        if (!cancelled) {
          setStatus('error');
          setMessage(oauthError);
        }
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        if (!cancelled) {
          setStatus('error');
          setMessage(
            'Single sign-on is not configured in this environment. Sign in with your workspace username and password.'
          );
        }
        return;
      }

      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          if (!cancelled) {
            setStatus('error');
            setMessage(error.message);
          }
          return;
        }
        if (!data.session) {
          if (!cancelled) {
            setStatus('error');
            setMessage('No active single sign-on session was returned by the provider.');
          }
          return;
        }
        if (!cancelled) {
          setStatus('linked');
          setMessage(
            `Signed in as ${data.session.user.email ?? 'your SSO account'}. Enter your workspace credentials on the sign-in screen to unlock the encrypted exam-cell workspace.`
          );
        }
      } catch (caught) {
        if (!cancelled) {
          setStatus('error');
          setMessage(toErrorMessage(caught));
        }
      }
    }

    void resolveCallback();
    return () => {
      cancelled = true;
    };
  }, [location.hash, location.search]);

  return (
    <div className="app-canvas flex h-full items-center justify-center overflow-y-auto px-4 py-10">
      <div className="w-full max-w-md">
        <Card className="rounded-3xl shadow-card-hover">
          <CardBody className="space-y-4 p-6 sm:p-8">
            <div className="flex justify-center">
              <InstitutionLogo size="md" />
            </div>

            {status === 'checking' ? (
              <LoadingBlock label="Completing single sign-on…" />
            ) : status === 'linked' ? (
              <>
                <div className="flex items-center gap-2 text-primary-700">
                  <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <h1 className="text-base font-semibold text-slate-900">
                    Identity verified
                  </h1>
                </div>
                <Alert tone="info">{message}</Alert>
                <Button
                  type="button"
                  className="w-full"
                  icon={<ArrowLeft className="h-4 w-4" />}
                  onClick={() => navigate('/login', { replace: true })}
                >
                  Continue to sign in
                </Button>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-red-600">
                  <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <h1 className="text-base font-semibold text-slate-900">
                    Single sign-on could not complete
                  </h1>
                </div>
                <Alert tone="error">{message}</Alert>
                <Button
                  type="button"
                  className="w-full"
                  variant="outline"
                  icon={<ArrowLeft className="h-4 w-4" />}
                  onClick={() => navigate('/login', { replace: true })}
                >
                  Back to sign in
                </Button>
              </>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
