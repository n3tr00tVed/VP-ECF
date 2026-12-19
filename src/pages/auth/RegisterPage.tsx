import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ShieldCheck, UserPlus } from 'lucide-react';
import { motion, type Variants, type Transition } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Alert, LoadingBlock } from '@/components/ui/Feedback';
import { Card } from '@/components/ui/Card';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { createInitialAdmin, createUser } from '@/services/security/auth';
import { toErrorMessage } from '@/utils/errors';
import { notify } from '@/stores/useUIStore';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { institutionDisplayName } from '@/utils/institution';
import { EMAIL_POLICY_HINT, MOBILE_POLICY_HINT } from '@/utils/account';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

const springTransition: Transition = { type: 'spring', stiffness: 300, damping: 30 };

const containerVariants: Variants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, staggerChildren: 0.08 } },
};

const cardVariants: Variants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.4, ...springTransition } },
};

const formVariants: Variants = {
  hidden: { opacity: 0, x: -10 },
  visible: { opacity: 1, x: 0, transition: { duration: 0.3 } },
};

/**
 * Account registration.
 *
 * Two distinct cases, decided by whether the workspace already has accounts:
 *
 *  - **Empty workspace** — the form creates the first administrator, the same
 *    bootstrap the sign-in screen offers.
 *  - **Existing workspace** — the form creates the account with the
 *    `admin` role (institution policy: every new user is an administrator by
 *    default). An administrator can reduce the role later from Settings.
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
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated && requireAuth) return <Navigate to="/" replace />;
  if (!bootstrapped) {
    return (
      <div className="app-canvas flex h-full overflow-y-auto items-center justify-center px-4 py-10">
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
            username,
            email,
            mobileNumber,
            displayName,
            password,
          })
        : createUser({
            username,
            email,
            mobileNumber,
            displayName,
            password,
            role: 'admin',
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
      setFormError(toErrorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  }

  function handleReset() {
    setDisplayName('');
    setEmail('');
    setMobileNumber('');
    setUsername('');
    setPassword('');
    setConfirm('');
    setFormError(null);
  }

  const icon = isFirstAccount ? (
    <ShieldCheck className="h-4 w-4" />
  ) : (
    <UserPlus className="h-4 w-4" />
  );
  const title = isFirstAccount ? 'Create the administrator account' : 'Create an account';
  const description = isFirstAccount
    ? 'No accounts exist yet, so this account becomes the workspace administrator.'
    : 'New accounts are created with administrator access.';
  const submitLabel = isFirstAccount ? 'Create administrator' : 'Create account';

  return (
    <motion.div
      className="app-canvas flex h-full overflow-y-auto items-center justify-center px-4 py-10"
      initial="hidden"
      animate="visible"
      variants={containerVariants}
    >
      <motion.div className="w-full max-w-md" variants={cardVariants}>
        <motion.div
          className="mb-6 flex flex-col items-center text-center"
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <InstitutionLogo size="md" />
          <h1 className="mt-3 text-lg font-semibold text-slate-900">
            {institutionDisplayName(institutionName)}
          </h1>
          <p className="text-xs text-slate-500">Examination administration workspace</p>
          <div className="mt-3.5 h-px w-16 rounded-full bg-slate-300" aria-hidden="true" />
        </motion.div>

        <Card className="rounded-3xl p-6 shadow-card-hover sm:p-7" hover>
          <motion.form onSubmit={handleSubmit} variants={formVariants} className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
              <p className="mt-1 text-xs text-slate-500">{description}</p>
            </div>

            <Input
              label="Full name"
              value={displayName}
              onChange={event => setDisplayName(event.target.value)}
              required
              autoComplete="name"
              autoFocus
            />
            <Input
              label="Email"
              type="email"
              value={email}
              onChange={event => setEmail(event.target.value)}
              required
              autoComplete="email"
              hint={EMAIL_POLICY_HINT}
            />
            <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
              <Select
                label="Country code"
                value={mobileCountryCode}
                onChange={event => setMobileCountryCode(event.target.value)}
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
              />
            </div>
            <Input
              label="Username"
              value={username}
              onChange={event => setUsername(event.target.value)}
              required
              autoComplete="username"
              hint="Used to sign in. Case is ignored."
            />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={event => setPassword(event.target.value)}
              required
              hint="At least 10 characters."
              autoComplete="new-password"
            />
            <Input
              label="Confirm password"
              type="password"
              value={confirm}
              onChange={event => setConfirm(event.target.value)}
              required
              autoComplete="new-password"
            />

            {formError && <Alert tone="error">{formError}</Alert>}

            <Button type="submit" className="w-full" loading={submitting} icon={icon}>
              {submitLabel}
            </Button>
            <Button
              variant="outline"
              type="button"
              onClick={handleReset}
              disabled={submitting}
              className="w-full mt-2"
            >
              Reset form
            </Button>
          </motion.form>
        </Card>

        <motion.p
          className="mt-4 text-center text-xs text-slate-500"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.3 }}
        >
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-primary-600 hover:underline">
            Sign in
          </Link>
        </motion.p>

        <motion.p
          className="mt-4 text-center text-[11px] text-slate-500"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.4 }}
        >
          Protected by role-based access and two-factor authentication ·{' '}
          <Link to="/terms" className="font-medium text-primary-600 hover:underline">
            Terms &amp; Conditions
          </Link>
        </motion.p>
      </motion.div>
    </motion.div>
  );
}
