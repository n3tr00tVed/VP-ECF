/**
 * Dedicated one-time-code (OTP) page.
 *
 * Shown after a successful password step when the account has two-factor
 * authentication enabled: the verification code is entered on its own screen
 * instead of inside the sign-in form. Reachable only while an unverified login
 * is pending in the auth store; every other navigation falls back to `/login`.
 *
 * Six digits are compulsory.
 */

import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { motion } from 'framer-motion';
import { Alert } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { Input } from '@/components/ui/Input';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useAuthStore } from '@/stores/useAuthStore';

export function VerifyOtpPage() {
  const navigate = useNavigate();
  const requires2FA = useAuthStore(state => state.requires2FA);
  const pendingUserId = useAuthStore(state => state.pendingUserId);
  const pendingUsername = useAuthStore(state => state.pendingUsername);
  const loading = useAuthStore(state => state.loading);
  const storeError = useAuthStore(state => state.error);
  const submitSecondFactor = useAuthStore(state => state.submitSecondFactor);
  const cancelSecondFactor = useAuthStore(state => state.cancelSecondFactor);

  const [token, setToken] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [backupCode, setBackupCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useDocumentTitle('Two-factor verification');

  // No unverified login pending — the code step only exists mid-login.
  if (!requires2FA || !pendingUserId) return <Navigate to="/login" replace />;

  async function handleVerify(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    if (useBackup) {
      if (!backupCode.trim()) {
        setFormError('Enter a backup code.');
        return;
      }
      const ok = await submitSecondFactor({ backupCode: backupCode.trim() });
      if (ok) navigate('/', { replace: true });
      return;
    }

    // Six digits are compulsory: reject anything else before the request.
    const code = token.trim();
    if (!/^\d{6}$/.test(code)) {
      setFormError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    const ok = await submitSecondFactor({ token: code });
    if (ok) navigate('/', { replace: true });
  }

  return (
    <div className="app-canvas flex h-full overflow-y-auto items-center justify-center px-4 py-10">
      <motion.div
        className="w-full max-w-sm"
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
              <h1 className="text-base font-semibold text-slate-800">Two-factor verification</h1>
            </div>
            <p className="text-sm text-slate-600">
              {pendingUsername ? (
                <>
                  Enter the authentication code for{' '}
                  <strong className="font-semibold">{pendingUsername}</strong> from your
                  authenticator app to finish signing in.
                </>
              ) : (
                'Enter the authentication code from your authenticator app to finish signing in.'
              )}
            </p>

            <form onSubmit={handleVerify} className="space-y-4" noValidate>
              {!useBackup ? (
                <div className="space-y-1">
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
                    autoFocus
                    disabled={loading}
                  />
                </div>
              ) : (
                <Input
                  label="Backup code"
                  value={backupCode}
                  onChange={event => setBackupCode(event.target.value)}
                  placeholder="ABCD-1234"
                  required
                  autoFocus
                  disabled={loading}
                />
              )}

              {formError && <Alert tone="error">{formError}</Alert>}
              {storeError && <Alert tone="error">{storeError}</Alert>}

              <Button type="submit" className="w-full" loading={loading}>
                Verify code
              </Button>

              <button
                type="button"
                className="w-full text-center text-xs text-primary-600 hover:underline"
                onClick={() => {
                  setUseBackup(value => !value);
                  setFormError(null);
                }}
              >
                {useBackup ? 'Use an authentication code instead' : 'Use a backup code instead'}
              </button>

              <button
                type="button"
                className="w-full text-center text-xs text-slate-500 hover:underline"
                onClick={() => {
                  cancelSecondFactor();
                  navigate('/login', { replace: true });
                }}
              >
                Back to sign in
              </button>
            </form>
          </CardBody>
        </Card>
      </motion.div>
    </div>
  );
}
