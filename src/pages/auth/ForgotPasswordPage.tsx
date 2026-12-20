import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Mail, Send } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Alert } from '@/components/ui/Feedback';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { getSupabase } from '@/services/supabase';
import { validateEmailAddress } from '@/utils/account';
import { institutionDisplayName } from '@/utils/institution';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { toErrorMessage } from '@/utils/errors';

export function ForgotPasswordPage() {
  const institutionName = useSettingsStore(state => state.settings.institutionName);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  useDocumentTitle('Forgot password');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    const normalized = email.trim();
    const emailError = validateEmailAddress(normalized);
    if (emailError) {
      setError('Enter a valid email address.');
      return;
    }

    const supabase = getSupabase();
    if (!supabase) {
      setError('Password reset is available only when Supabase is configured. Please contact your administrator.');
      return;
    }

    setLoading(true);
    try {
      const base = import.meta.env.BASE_URL.replace(/\/$/, '');
      const redirectTo = `${window.location.origin}${base}/reset-password`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalized.toLowerCase(), {
        redirectTo,
      });
      if (resetError) throw resetError;
      setSent(true);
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
          <Link to="/welcome" aria-label="Back to the product overview" className="rounded-2xl">
            <InstitutionLogo size="lg" />
          </Link>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">{institutionDisplayName(institutionName)}</h1>
          <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">Examination Cell Management</p>
        </div>

        <section className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 shadow-card-hover backdrop-blur">
          <div className="h-1 bg-gradient-to-r from-primary-500 via-primary-700 to-accent-500" aria-hidden="true" />
          <div className="p-6 sm:p-8">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-primary-600">Password recovery</p>
            <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900">Forgot password</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              Enter your email address and we’ll send you a password reset link.
            </p>

            {sent ? (
              <div className="mt-5 space-y-4">
                <Alert tone="success" title="Reset link sent">
                  If an account exists for <span className="font-medium">{email.trim()}</span>, a password reset link has been sent. Check your inbox and spam folder.
                </Alert>
                <Link to="/login" className="inline-flex items-center gap-2 text-sm font-semibold text-primary-600 hover:underline">
                  <ArrowLeft className="h-4 w-4" /> Back to sign in
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
                <Input
                  label="Email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  autoComplete="email"
                  autoFocus
                  disabled={loading}
                  leftIcon={<Mail className="h-4 w-4" />}
                  className="py-2.5"
                />
                {error && <Alert tone="error">{error}</Alert>}
                <Button type="submit" className="w-full py-2.5 text-sm" icon={<Send className="h-4 w-4" />} loading={loading}>
                  Send reset link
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
