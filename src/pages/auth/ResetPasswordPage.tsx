import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Lock } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Alert, LoadingBlock } from '@/components/ui/Feedback';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { getSupabase } from '@/services/supabase';
import { institutionDisplayName } from '@/utils/institution';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { toErrorMessage } from '@/utils/errors';

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const institutionName = useSettingsStore(state => state.settings.institutionName);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  useDocumentTitle('Reset password');

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) {
      setReady(true);
      return;
    }

    let mounted = true;

    const init = async () => {
      // Handle PKCE/code flow (?code=...)
      const url = new URL(window.location.href);
      const code = url.searchParams.get('code');
      if (code) {
        const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
        if (exchangeError && mounted) {
          setError(exchangeError.message);
        }
        url.searchParams.delete('code');
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
      }

      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      setHasSession(Boolean(data.session));
      setReady(true);
    };

    void init();

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN' || session) {
        setHasSession(Boolean(session));
        setReady(true);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (password.length < 10) {
      setError('Choose a password of at least 10 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }

    const supabase = getSupabase();
    if (!supabase) {
      setError('Password reset is available only when Supabase is configured.');
      return;
    }

    setLoading(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      // Sign out recovery session; user should sign in with the new password.
      await supabase.auth.signOut({ scope: 'local' });
      setDone(true);
    } catch (caught) {
      setError(toErrorMessage(caught));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="app-canvas relative flex h-full flex-col items-center justify-center overflow-y-auto px-4 py-10 sm:py-12">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-24 -top-24 h-96 w-96 rounded-full bg-primary-500/15 blur-3xl" />
        <div className="absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-accent-500/10 blur-3xl" />
      </div>

      <motion.div className="relative my-auto w-full max-w-[27rem]" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
        <div className="mb-7 flex flex-col items-center text-center">
          <InstitutionLogo size="lg" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">{institutionDisplayName(institutionName)}</h1>
          <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">Examination Cell Management</p>
        </div>

        <section className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 shadow-card-hover backdrop-blur">
          <div className="h-1 bg-gradient-to-r from-primary-500 via-primary-700 to-accent-500" aria-hidden="true" />
          <div className="p-6 sm:p-8">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-primary-600">Password recovery</p>
            <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900">Set a new password</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">Choose a new password for your account.</p>

            {!ready ? (
              <div className="mt-5"><LoadingBlock label="Verifying reset link…" /></div>
            ) : done ? (
              <div className="mt-5 space-y-4">
                <Alert tone="success" title="Password updated">
                  Your password has been reset. Sign in with your new password.
                </Alert>
                <Button className="w-full" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => navigate('/login', { replace: true })}>
                  Continue to sign in
                </Button>
              </div>
            ) : !hasSession ? (
              <div className="mt-5 space-y-4">
                <Alert tone="error" title="Reset link invalid or expired">
                  {error || 'This password reset link is invalid or has expired. Request a new one.'}
                </Alert>
                <Link to="/forgot-password" className="inline-flex items-center gap-2 text-sm font-semibold text-primary-600 hover:underline">
                  Request new reset link
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
                <Input
                  label="New password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 10 characters"
                  required
                  autoComplete="new-password"
                  disabled={loading}
                  leftIcon={<Lock className="h-4 w-4" />}
                  className="py-2.5"
                />
                <Input
                  label="Confirm new password"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Re-enter new password"
                  required
                  autoComplete="new-password"
                  disabled={loading}
                  leftIcon={<Lock className="h-4 w-4" />}
                  className="py-2.5"
                />
                {error && <Alert tone="error">{error}</Alert>}
                <Button type="submit" className="w-full py-2.5 text-sm" loading={loading}>
                  Update password
                </Button>
                <div className="text-center">
                  <Link to="/login" className="inline-flex items-center gap-2 text-sm font-semibold text-primary-600 hover:underline">
                    <ArrowLeft className="h-4 w-4" /> Back to sign in
                  </Link>
                </div>
              </form>
            )}
          </div>
        </section>
      </motion.div>
    </div>
  );
}
