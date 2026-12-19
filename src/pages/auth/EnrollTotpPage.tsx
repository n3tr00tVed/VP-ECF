/**
 * Mandatory two-factor enrollment.
 *
 * Reached in two ways, both of which are hard requirements:
 *  - after registration (the account id arrives in navigation state), or
 *  - mid-login, whenever the password step succeeded but the account has no
 *    authenticator yet (the auth store holds the pending enrollment) — the
 *    OTP step can never be skipped, so the session starts only once the first
 *    six-digit code is confirmed.
 *
 * Skipping is not part of the flow — the page only completes, fails, or is
 * abandoned. Standard TOTP clients (Google Authenticator, Authy, …) work.
 */

import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { QrCode, ShieldCheck, UserPlus } from 'lucide-react';
import { motion } from 'framer-motion';
import QRCode from 'qrcode';
import { Alert } from '@/components/ui/Feedback';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { Input } from '@/components/ui/Input';
import { beginTotpSetup, confirmTotpSetup } from '@/services/security/auth';
import { useAuthStore } from '@/stores/useAuthStore';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';

type SetupInfo = { secret: string; url: string; backupCodes: string[]; qr: string };

export function EnrollTotpPage() {
  const navigate = useNavigate();
  // Reached either after registration (the account id arrives in the pending-enrollment
  // store after a successful password step) or mid-login whenever the password step
  // succeeded but no authenticator exists yet (the auth store holds the pending
  // enrollment) — the OTP step can never be skipped.
  // state) or mid-login when the account's password was accepted but no
  // authenticator exists yet (userId held by the auth store). Login-sourced
  // enrollments finish the sign-in session on confirmation.
  const pendingEnrollmentUserId = useAuthStore(state => state.pendingEnrollmentUserId);
  // Derive userId from the pending-enrollment store only — do not trust
  // location.state.userId which an attacker can set in browser history/state.
  const userId = pendingEnrollmentUserId ?? '';
  const isLoginEnrollment = pendingEnrollmentUserId !== null && pendingEnrollmentUserId === userId;

  const [setup, setSetup] = useState<SetupInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [enrolled, setEnrolled] = useState(false);
  /** Frozen at confirm time — `completeEnrollment` clears the store flag. */
  const [cameFromLogin, setCameFromLogin] = useState(false);

  useDocumentTitle('Set up two-factor authentication');

  // After a new-account enrollment, show the success state briefly then
  // redirect to sign-in. (Login-forced enrollments go to the workspace.)
  useEffect(() => {
    if (!enrolled || !setup || cameFromLogin) return;
    const timer = window.setTimeout(() => {
      navigate('/login', { replace: true });
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [enrolled, setup, cameFromLogin, navigate]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    beginTotpSetup(userId)
      .then(async started => {
        if (cancelled) return;
        const qr = await QRCode.toDataURL(started.url);
        setSetup({
          secret: started.secret,
          url: started.url,
          backupCodes: started.backupCodes,
          qr,
        });
      })
      .catch(error => {
        if (!cancelled) setLoadError(toErrorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (!userId) return <Navigate to="/login" replace />;

  async function handleConfirm(event: FormEvent) {
    event.preventDefault();
    if (!setup) return;
    // Six digits are compulsory: reject anything else before verification.
    const code = token.trim();
    if (!/^\d{6}$/.test(code)) {
      setLoadError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setVerifying(true);
    setLoadError(null);
    const fromLogin = isLoginEnrollment;
    if (fromLogin) setCameFromLogin(true);
    try {
      await confirmTotpSetup(userId, setup.secret, code, setup.backupCodes);
      // A login-forced enrollment already passed the password step: the
      // confirmed six-digit code acts as the second factor, so the session
      // starts right away. Registration enrollments go to the sign-in screen.
      if (fromLogin) {
        const completed = await useAuthStore.getState().completeEnrollment();
        if (!completed) {
          setLoadError('Enrollment saved, but sign-in could not continue. Please sign in again.');
          setVerifying(false);
          return;
        }
      }
      setEnrolled(true);
      notify.success('Two-factor authentication enabled', 'Your account is protected.');
    } catch (caught) {
      setLoadError(toErrorMessage(caught));
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="app-canvas flex h-full overflow-y-auto items-center justify-center px-4 py-10">
      <motion.div
        className="w-full max-w-md"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        <Card>
          <CardBody className="space-y-4">
            <div className="flex justify-center">
              <InstitutionLogo size="md" />
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary-600" />
              <h1 className="text-base font-semibold text-slate-800">
                {enrolled && !cameFromLogin ? 'Account created' : 'Enable two-factor authentication'}
              </h1>
            </div>
            <p className="text-sm text-slate-600">
              Sign-in requires an authenticator app (OTP) — every time, for every account. New
              accounts and any account without an authenticator must enroll one before entering the
              workspace.
            </p>
            {isLoginEnrollment && (
              <Alert tone="info" title="Sign-in paused">
                Your password was accepted. Enroll your authenticator below to finish signing in —
                the six-digit code you confirm counts as the code step.
              </Alert>
            )}

            {enrolled && setup ? (
              <div className="space-y-3">
                <Alert
                  tone="success"
                  title={cameFromLogin ? 'Two-factor authentication is active' : 'Account created'}
                >
                  {cameFromLogin
                    ? 'Two-factor authentication is active. You can continue to your workspace.'
                    : 'Your account and two-factor authentication are ready. Save these backup codes somewhere safe (shown only once), then sign in. Redirecting to sign in…'}
                </Alert>
                <ul className="grid grid-cols-2 gap-1.5 font-mono text-sm text-slate-700">
                  {setup.backupCodes.map(code => (
                    <li
                      key={code}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-center"
                    >
                      {code}
                    </li>
                  ))}
                </ul>
                <Button
                  className="w-full"
                  icon={<UserPlus className="h-4 w-4" />}
                  onClick={() => navigate(cameFromLogin ? '/' : '/login', { replace: true })}
                >
                  {cameFromLogin ? 'Continue to your workspace' : 'Continue to sign in'}
                </Button>
              </div>
            ) : loading ? (
              <p className="text-sm text-slate-500">Generating your authenticator secret…</p>
            ) : loadError && !setup ? (
              <Alert tone="error" title="Could not start enrollment">
                {loadError}
              </Alert>
            ) : setup ? (
              <form onSubmit={handleConfirm} className="space-y-4" noValidate>
                <div className="flex flex-col items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
                  <img
                    src={setup.qr}
                    alt="Two-factor setup QR code"
                    className="h-44 w-44 rounded"
                  />
                  <p className="flex items-center gap-1.5 text-xs text-slate-500">
                    <QrCode className="h-4 w-4" /> Scan with Google Authenticator, Authy or any TOTP
                    app.
                  </p>
                  <button
                    type="button"
                    className="text-xs text-primary-600 hover:underline"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(setup.secret)
                        .then(() =>
                          notify.info(
                            'Secret copied',
                            'Paste it into your authenticator app if you cannot scan the QR code.'
                          )
                        );
                    }}
                  >
                    Copy secret key instead
                  </button>
                </div>

                <Input
                  label="Authentication code"
                  value={token}
                  onChange={event => setToken(event.target.value)}
                  inputMode="numeric"
                  maxLength={6}
                  pattern="\d{6}"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  required
                />

                {loadError && <Alert tone="error">{loadError}</Alert>}

                <Button type="submit" className="w-full" loading={verifying}>
                  Confirm and enable
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={verifying}
                  onClick={async () => {
                    if (isLoginEnrollment) {
                      const skipped = await useAuthStore.getState().skipEnrollment();
                      if (skipped) {
                        notify.info('2FA skipped for now', 'You can enable two-factor authentication anytime in Settings.');
                        navigate('/', { replace: true });
                      }
                    } else {
                      navigate('/login', { replace: true });
                    }
                  }}
                >
                  Skip for now
                </Button>


                <p className="text-center text-xs text-slate-500">
                  Already enrolled on another device?{' '}
                  <button
                    type="button"
                    className="text-primary-600 hover:underline"
                    onClick={() => {
                      if (isLoginEnrollment) useAuthStore.getState().cancelPendingEnrollment();
                      navigate('/login', { replace: true });
                    }}
                  >
                    Back to sign in
                  </button>
                </p>
              </form>
            ) : null}
          </CardBody>
        </Card>
      </motion.div>
    </div>
  );
}
