import { useState, useId, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck, UserPlus } from 'lucide-react';
import { motion, type Variants, type Transition } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/Input';
import { Alert, LoadingBlock } from '@/components/ui/Feedback';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { createInitialAdmin, createUser } from '@/services/security/auth';
import { toErrorMessage } from '@/utils/errors';
import { notify } from '@/stores/useUIStore';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { institutionDisplayName } from '@/utils/institution';
import { EMAIL_POLICY_HINT, MOBILE_POLICY_HINT } from '@/utils/account';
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

/** Password input matching the sign-in page style. */
function PasswordField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  required,
  autoComplete,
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

/**
 * Account registration — email + password style, matching the sign-in page.
 *
 * Two distinct cases, decided by whether the workspace already has accounts:
 *
 *  - **Empty workspace** — the form creates the first administrator.
 *  - **Existing workspace** — the form creates a staff account by default.
 *
 * Username is no longer asked for: it is derived from the email address.
 */
export function RegisterPage() {
  const navigate = useNavigate();
  const { bootstrapped, hasAccounts, isAuthenticated } = useAuthStore();
  const bootstrap = useAuthStore(state => state.bootstrap);
  const institutionName = useSettingsStore(state => state.settings.institutionName);
  const updateSettings = useSettingsStore(state => state.update);
  const requireAuth = useSettingsStore(state => state.settings.requireAuth);

  useDocumentTitle('Create account');

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [mobileCountryCode, setMobileCountryCode] = useState('+91');
  const [mobileNumber, setMobileNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated && requireAuth) return <Navigate to="/" replace />;
  if (!bootstrapped) {
    return (
      <div className="app-canvas flex h-full items-center justify-center overflow-y-auto px-4 py-10">
        <LoadingBlock label="Preparing your workspace…" />
      </div>
    );
  }

  const isFirstAccount = !hasAccounts;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (password.length < 10) {
      setFormError('Choose a password of at least 10 characters.');
      return;
    }
    if (password !== confirm) {
      setFormError('The passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await (isFirstAccount
        ? createInitialAdmin({
            email,
            mobileNumber,
            displayName,
            password,
          })
        : createUser({
            email,
            mobileNumber,
            displayName,
            password,
            role: 'staff',
          }));
      if (isFirstAccount) {
        await updateSettings({
          institutionName: 'Vidyalankar Polytechnic',
          institutionCode: 'VP',
        });
      }
      await bootstrap(true);
      notify.success(
        isFirstAccount ? 'Administrator account created' : 'Account created',
        'Your account is ready. Sign in to continue.'
      );
      navigate('/login', { replace: true });
    } catch (caught) {
      const message = toErrorMessage(caught);
      const permissionDenied =
        /permission denied|row-level security|rls|not authorized|jwt|do not have permission/i.test(message);
      if (permissionDenied && !isFirstAccount) {
        setFormError('This workspace already has an administrator. Please contact your administrator to add your account.');
      } else if (permissionDenied && isFirstAccount) {
        setFormError('An administrator account may already exist. Please contact your administrator to add your account.');
      } else {
        setFormError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleReset() {
    setDisplayName('');
    setEmail('');
    setMobileNumber('');
    setPassword('');
    setConfirm('');
    setFormError(null);
  }

  const title = isFirstAccount ? 'Create the administrator account' : 'Create an account';
  const description = isFirstAccount
    ? 'No accounts exist yet, so this account becomes the workspace administrator.'
    : 'Create your account with your email address and a password.';
  const submitLabel = isFirstAccount ? 'Create administrator' : 'Create account';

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
        </motion.div>

        <motion.section
          variants={sectionVariants}
          aria-labelledby="register-heading"
          className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 shadow-card-hover backdrop-blur"
        >
          <div
            className="h-1 bg-gradient-to-r from-primary-500 via-primary-700 to-accent-500"
            aria-hidden="true"
          />
          <div className="p-6 sm:p-8">
            <motion.form
              onSubmit={handleSubmit}
              variants={formVariants}
              className="space-y-4"
              noValidate
            >
              <div>
                <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary-600">
                  {isFirstAccount ? (
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {isFirstAccount ? 'First-time setup' : 'Create account'}
                </p>
                <h2
                  id="register-heading"
                  className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900"
                >
                  {title}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-slate-500">{description}</p>
              </div>

              <Input
                label="Full name"
                value={displayName}
                onChange={event => setDisplayName(event.target.value)}
                placeholder="Your full name"
                required
                autoComplete="name"
                autoFocus
                disabled={submitting}
                className="py-2.5"
              />

              <Input
                label="Email"
                type="email"
                value={email}
                onChange={event => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
                autoComplete="email"
                hint={EMAIL_POLICY_HINT}
                disabled={submitting}
                leftIcon={<Mail className="h-4 w-4" />}
                className="py-2.5"
              />

              <div className="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                <Select
                  label="Country code"
                  value={mobileCountryCode}
                  onChange={event => setMobileCountryCode(event.target.value)}
                  disabled={submitting}
                  options={[
                    { value: '+91', label: '+91 (India)' },
                    { value: '+1', label: '+1 (US/Canada)' },
                    { value: '+44', label: '+44 (UK)' },
                    { value: '+61', label: '+61 (Australia)' },
                    { value: '+65', label: '+65 (Singapore)' },
                    { value: '+971', label: '+971 (UAE)' },
                    { value: '+81', label: '+81 (Japan)' },
                  ]}
                />
                <Input
                  label="Mobile number"
                  type="tel"
                  value={mobileNumber}
                  onChange={event => setMobileNumber(event.target.value)}
                  required
                  autoComplete="tel"
                  hint={MOBILE_POLICY_HINT}
                  placeholder="Phone number"
                  disabled={submitting}
                  className="py-2.5"
                />
              </div>

              <PasswordField
                label="Password"
                value={password}
                onChange={setPassword}
                placeholder="Create a password"
                required
                hint="At least 10 characters."
                autoComplete="new-password"
                disabled={submitting}
              />

              <PasswordField
                label="Confirm password"
                value={confirm}
                onChange={setConfirm}
                placeholder="Re-enter your password"
                required
                autoComplete="new-password"
                disabled={submitting}
              />

              {formError && <Alert tone="error">{formError}</Alert>}

              <Button
                type="submit"
                className="w-full py-2.5 text-sm"
                icon={<ArrowRight className="h-4 w-4" />}
                loading={submitting}
                disabled={submitting}
              >
                {submitLabel}
              </Button>

              <button
                type="button"
                onClick={handleReset}
                disabled={submitting}
                className="w-full text-center text-xs font-medium text-slate-500 transition-colors hover:text-slate-800 disabled:pointer-events-none"
              >
                Reset form
              </button>
            </motion.form>
          </div>
        </motion.section>

        <motion.div
          className="mt-5 space-y-2 text-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, delay: 0.25 }}
        >
          <p className="text-sm text-slate-500">Already have an account?</p>
          <Link
            to="/login"
            className="inline-flex w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            Sign in
          </Link>
        </motion.div>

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
