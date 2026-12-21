import { useState, useId, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react';
import { motion, type Variants, type Transition } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Alert, LoadingBlock } from '@/components/ui/Feedback';
import { useAuthStore } from '@/stores/useAuthStore';
import { getSupabase } from '@/services/supabase';
import { validateEmailAddress } from '@/utils/account';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { institutionDisplayName } from '@/utils/institution';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { cn } from '@/utils/cn';

const springTransition: Transition = { type: 'spring', stiffness: 260, damping: 26 };

const containerVariants: Variants = {
  hidden: { opacity: 0, y: 16 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.45, ...springTransition, staggerChildren: 0.06 },
  },
};

const sectionVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.35, ...springTransition } },
};

const formVariants: Variants = {
  hidden: { opacity: 0, x: -8 },
  visible: { opacity: 1, x: 0, transition: { duration: 0.28 } },
};


/**
 * Password input with a leading lock icon and an in-row visibility toggle.
 * Composed from the shared `Field` + `app-input` classes so both icons stay
 * centred on the input box itself regardless of label or hint height.
 */
function PasswordField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  required,
  autoComplete,
  autoFocus,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  autoComplete?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const inputId = useId();
  const [visible, setVisible] = useState(false);

  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error} required={required}>
      <div className="relative">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400"
        >
          <Lock className="h-4 w-4" />
        </span>
        <input
          id={inputId}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={event => onChange(event.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          required={required}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          className={cn(
            'app-input py-2.5 pl-10 pr-11',
            error && 'border-red-400 focus:border-red-500 focus:ring-red-500'
          )}
        />
        <button
          type="button"
          onClick={() => setVisible(current => !current)}
          disabled={disabled}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:pointer-events-none"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </Field>
  );
}

/** Large centred brand lockup (logo + institution name + eyebrow). */
function BrandBlock({ institutionName }: { institutionName: string }) {
  return (
    <div className="mb-7 flex flex-col items-center text-center">
      <Link
        to="/welcome"
        aria-label="Back to the product overview"
        className="rounded-2xl transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
      >
        <InstitutionLogo size="lg" />
      </Link>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">
        {institutionDisplayName(institutionName)}
      </h1>
      <p className="mt-2 flex items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
        <span className="h-px w-6 rounded-full bg-slate-300" aria-hidden="true" />
        Examination Cell Management
        <span className="h-px w-6 rounded-full bg-slate-300" aria-hidden="true" />
      </p>
    </div>
  );
}

/**
 * Sign-in page.
 *
 * Dedicated sign-in only. Account creation and first-run workspace setup live
 * on `/register`.
 *
 * After a successful password step, the auth store may hold a pending
 * unverified login (two-factor required) — the browser is then routed to
 * `/verify-otp`. Accounts awaiting mandatory enrollment route to `/enroll-2fa`.
 */
export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    bootstrapped,
    hasAccounts,
    isAuthenticated,
    requires2FA,
    pendingEnrollmentUserId,
    needsUnlock,
    user,
    loading,
    error,
    login,
    unlockWithPassword,
    logout,
  } = useAuthStore();
  const institutionName = useSettingsStore(state => state.settings.institutionName);
  const requireAuth = useSettingsStore(state => state.settings.requireAuth);
  // Supabase mode is email + password. Local demo mode still uses a username.
  const supabaseMode = Boolean(getSupabase());

  useDocumentTitle('Sign in');

  const [formError, setFormError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  if (isAuthenticated && requireAuth) return <Navigate to="/" replace />;
  if (requires2FA) return <Navigate to="/verify-otp" replace />;
  if (pendingEnrollmentUserId) {
    return <Navigate to="/enroll-2fa" state={{ userId: pendingEnrollmentUserId }} replace />;
  }
  if (!bootstrapped) {
    return (
      <div className="app-canvas flex h-full items-center justify-center overflow-y-auto px-4 py-10">
        <LoadingBlock label="Preparing your workspace…" />
      </div>
    );
  }

  const noAccounts = !hasAccounts;
  const isBusy = loading;

  async function handleUnlock(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!password) {
      setFormError('Enter your password to unlock.');
      return;
    }
    const ok = await unlockWithPassword(password);
    if (ok) {
      const from = (location.state as { from?: string } | null)?.from;
      const target = from && from.startsWith('/') && !from.startsWith('//') ? from : '/';
      navigate(target, { replace: true });
    }
  }

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setFormError(supabaseMode ? 'Enter your email address.' : 'Enter your username.');
      return;
    }
    if (supabaseMode) {
      const emailError = validateEmailAddress(trimmedUsername);
      if (emailError) {
        setFormError('Enter a valid email address.');
        return;
      }
    }
    if (!password) {
      setFormError('Enter your password.');
      return;
    }

    const ok = await login(trimmedUsername, password);
    if (ok) {
      const from = (location.state as { from?: string } | null)?.from;
      const target = from && from.startsWith('/') && !from.startsWith('//') ? from : '/';
      navigate(target, { replace: true });
    }
  }


  return (
    <div className="app-canvas relative flex h-full flex-col items-center justify-center overflow-y-auto px-4 py-10 sm:py-12">
      {/* Soft corner tints — CSS classes only (CSP-safe), no images */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-24 -top-24 h-96 w-96 rounded-full bg-primary-500/15 blur-3xl" />
        <div className="absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-accent-500/10 blur-3xl" />
      </div>

      <motion.div
        className="relative my-auto w-full max-w-[27rem]"
        initial="hidden"
        animate="visible"
        variants={containerVariants}
      >
        <motion.div variants={sectionVariants}>
          <BrandBlock institutionName={institutionName} />
        </motion.div>

        <motion.section
          variants={sectionVariants}
          aria-labelledby="login-heading"
          className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 shadow-card-hover backdrop-blur"
        >
          <div
            className="h-1 bg-gradient-to-r from-primary-500 via-primary-700 to-accent-500"
            aria-hidden="true"
          />
          <div className="p-6 sm:p-8">
            {needsUnlock && user ? (
              <motion.form
                onSubmit={handleUnlock}
                variants={formVariants}
                className="space-y-4"
                noValidate
              >
                <div>
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary-600">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Workspace locked
                  </p>
                  <h2 id="login-heading" className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900">
                    Unlock your workspace
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-slate-500">
                    Signed in as <span className="font-medium text-slate-700">{user.email || user.username}</span>. Enter your password to restore your encrypted workspace after refresh.
                  </p>
                </div>

                <PasswordField
                  label="Password"
                  value={password}
                  onChange={setPassword}
                  placeholder="Enter your password"
                  required
                  hint="Your password unlocks the workspace encryption key on this device."
                  autoComplete="current-password"
                  autoFocus
                  disabled={isBusy}
                />

                {error && <Alert tone="error">{error}</Alert>}
                {formError && <Alert tone="error">{formError}</Alert>}

                <Button
                  type="submit"
                  className="w-full py-2.5 text-sm"
                  icon={<ArrowRight className="h-4 w-4" />}
                  loading={loading}
                  disabled={isBusy}
                >
                  Unlock workspace
                </Button>

                <button
                  type="button"
                  className="w-full text-center text-sm font-medium text-slate-500 hover:text-slate-800 hover:underline"
                  onClick={() => { setPassword(''); logout(); }}
                  disabled={isBusy}
                >
                  Sign in as a different account
                </button>
              </motion.form>
            ) : (
              <motion.form
                onSubmit={handleLogin}
                variants={formVariants}
                className="space-y-4"
                noValidate
              >
                <div>
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary-600">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Secure sign-in
                  </p>
                  <h2
                    id="login-heading"
                    className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900"
                  >
                    Sign in to your workspace
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-slate-500">
                    Enter your credentials to access the examination cell workspace.
                  </p>
                </div>

                {noAccounts && (
                  <Alert tone="info" title="First-time setup">
                    No workspace accounts exist yet.{' '}
                    <Link to="/register" className="font-semibold underline hover:text-primary-900">
                      Create the first administrator account
                    </Link>{' '}
                    to get started.
                  </Alert>
                )}

                <Input
                  label={supabaseMode ? 'Email' : 'Username'}
                  type={supabaseMode ? 'email' : 'text'}
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder={supabaseMode ? 'you@example.com' : 'Enter your username'}
                  required
                  autoComplete={supabaseMode ? 'email' : 'username'}
                  autoFocus
                  disabled={isBusy}
                  leftIcon={<Mail className="h-4 w-4" />}
                  className="py-2.5"
                />

                <div className="space-y-1">
                  <PasswordField
                    label="Password"
                    value={password}
                    onChange={setPassword}
                    placeholder="Enter your password"
                    required
                    hint="Enter your account password."
                    autoComplete="current-password"
                    disabled={isBusy}
                  />
                  <div className="flex justify-end">
                    <Link
                      to="/forgot-password"
                      className="text-xs font-medium text-primary-600 hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </div>
                </div>

                {error && <Alert tone="error">{error}</Alert>}
                {formError && <Alert tone="error">{formError}</Alert>}

                <Button
                  type="submit"
                  className="w-full py-2.5 text-sm"
                  icon={<ArrowRight className="h-4 w-4" />}
                  loading={loading}
                  disabled={isBusy}
                >
                  Sign in
                </Button>
              </motion.form>
            )}

          </div>
        </motion.section>

        {!needsUnlock && (
          <motion.p
            className="mt-5 text-center text-sm text-slate-500"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3, delay: 0.25 }}
          >
            Don&rsquo;t have an account?{' '}
            <Link to="/register" className="font-semibold text-primary-600 hover:underline">
              Create an account
            </Link>
          </motion.p>
        )}

        <motion.footer
          className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs text-slate-400"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, delay: 0.35 }}
        >
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            Protected by role-based access and two-factor authentication.
          </span>
          <span aria-hidden="true" className="hidden text-slate-300 sm:inline">
            ·
          </span>
          <Link
            to="/welcome"
            className="font-medium text-slate-500 hover:text-slate-800 hover:underline"
          >
            About this software
          </Link>
          <span aria-hidden="true" className="hidden text-slate-300 sm:inline">
            ·
          </span>
          <Link
            to="/terms"
            className="font-medium text-slate-500 hover:text-slate-800 hover:underline"
          >
            Terms &amp; Conditions
          </Link>
        </motion.footer>
      </motion.div>
    </div>
  );
}
