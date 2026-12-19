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

type OAuthProvider = 'google' | 'apple' | 'microsoft';

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function AppleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

function MicrosoftIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  );
}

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

const OAUTH_PROVIDERS: {
  id: OAuthProvider;
  label: string;
  icon: (props: { className?: string }) => JSX.Element;
}[] = [
  { id: 'google', label: 'Google', icon: GoogleIcon },
  { id: 'apple', label: 'Apple', icon: AppleIcon },
  { id: 'microsoft', label: 'Microsoft', icon: MicrosoftIcon },
];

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
    loading,
    error,
    login,
    signInWithOAuth,
  } = useAuthStore();
  const institutionName = useSettingsStore(state => state.settings.institutionName);
  const requireAuth = useSettingsStore(state => state.settings.requireAuth);
  // Supabase mode is email + password. Local demo mode still uses a username.
  const supabaseMode = Boolean(getSupabase());

  useDocumentTitle('Sign in');

  const [formError, setFormError] = useState<string | null>(null);
  const [oauthBusy, setOauthBusy] = useState<OAuthProvider | null>(null);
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
  const isBusy = loading || oauthBusy !== null;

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

  async function handleOAuth(provider: OAuthProvider) {
    setFormError(null);
    setOauthBusy(provider);
    try {
      const result = await signInWithOAuth(provider);
      if (result.error) setFormError(result.error);
    } finally {
      setOauthBusy(null);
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

              {error && <Alert tone="error">{error}</Alert>}
              {formError && <Alert tone="error">{formError}</Alert>}

              <Button
                type="submit"
                className="w-full py-2.5 text-sm"
                icon={<ArrowRight className="h-4 w-4" />}
                loading={loading && oauthBusy === null}
                disabled={isBusy}
              >
                Sign in
              </Button>

              {import.meta.env.DEV && !supabaseMode && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs text-slate-600">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      Demo: <code className="font-semibold text-slate-800">demo</code> /{' '}
                      <code className="font-semibold text-slate-800">[REDACTED]</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setUsername('demo');
                        setPassword('[REDACTED]');
                        setFormError(null);
                      }}
                      className="font-semibold text-primary-600 hover:underline"
                    >
                      Fill demo
                    </button>
                  </div>
                </div>
              )}
            </motion.form>

            <div className="mt-6">
              <div className="mb-4 flex items-center gap-3">
                <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
                <span className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Or sign in with
                </span>
                <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {OAUTH_PROVIDERS.map(({ id, label, icon: ProviderIcon }) => (
                  <Button
                    key={id}
                    type="button"
                    onClick={() => void handleOAuth(id)}
                    disabled={isBusy}
                    loading={oauthBusy === id}
                    size="md"
                    variant="outline"
                    aria-label={`Sign in with ${label}`}
                    className="w-full justify-center gap-2 whitespace-nowrap px-2.5 text-xs font-medium sm:text-sm"
                  >
                    <ProviderIcon className="h-4 w-4 shrink-0" />
                    <span>{label}</span>
                  </Button>
                ))}
              </div>

              <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-400">
                Single sign-on requires Google, Apple, or Microsoft to be configured by your
                administrator.
              </p>
            </div>
          </div>
        </motion.section>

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
