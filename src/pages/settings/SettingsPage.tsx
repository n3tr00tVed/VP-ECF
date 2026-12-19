import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { Copy, Download, RefreshCw, ShieldCheck, Upload, UserPlus } from 'lucide-react';

import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardHeader } from '@/components/ui/Card';
import { Alert } from '@/components/ui/Feedback';
import { Checkbox, Input, Select } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAsync } from '@/hooks/useAsync';
import { useTabs } from '@/hooks/useUi';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { notify } from '@/stores/useUIStore';
import { listAuditLogs, logAudit } from '@/services/audit';
import {
  beginTotpSetup,
  confirmTotpSetup,
  createUser,
  disableTotp,
  getUser,
  listUsers,
  setUserActive,
  setUserLogo,
} from '@/services/security/auth';
import { listExamSessions } from '@/services/repositories/exams';
import { countStudents, listDatasets } from '@/services/repositories/students';
import { listRooms } from '@/services/repositories/rooms';
import { listDocuments } from '@/services/repositories/documents';
import type { AppSettings, AuditLog, TableColumn, User, UserRole } from '@/types';
import { downloadBlob, downloadText } from '@/utils/download';
import { backupFileName, exportBackup, restoreBackup } from '@/services/backup';
import { useExamStore } from '@/stores/useExamStore';
import { toErrorMessage } from '@/utils/errors';
import { formatDateTime, formatNumber } from '@/utils/format';
import { institutionDisplayName } from '@/utils/institution';
import {
  EMAIL_POLICY_HINT,
  MOBILE_POLICY_HINT,
  validateEmailAddress,
  validateMobileNumber,
} from '@/utils/account';

const SEMESTER_OPTIONS = Array.from({ length: 8 }, (_, index) => ({
  value: String(index + 1),
  label: `Semester ${index + 1}`,
}));

const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'admin', label: 'Administrator' },
  { value: 'staff', label: 'Staff' },
];

function roleLabel(role: UserRole | string): string {
  return role === 'admin' ? 'Administrator' : 'Staff';
}

const MAX_2FA_ATTEMPTS = 3;
const COOLDOWN_MS = 30_000;

interface TwoFactorSetup {
  secret: string;
  url: string;
  backupCodes: string[];
  qr: string;
}

const COUNTRY_CODES = [
  { value: '+91', label: '+91 (India)' },
  { value: '+1', label: '+1 (US/Canada)' },
  { value: '+44', label: '+44 (UK)' },
  { value: '+61', label: '+61 (Australia)' },
  { value: '+65', label: '+65 (Singapore)' },
  { value: '+971', label: '+971 (UAE)' },
  { value: '+81', label: '+81 (Japan)' },
];

interface NewUserForm {
  username: string;
  email: string;
  mobileCountryCode: string;
  mobileNumber: string;
  displayName: string;
  password: string;
  role: UserRole;
}

function roleTone(role: UserRole | string): BadgeTone {
  return role === 'admin' ? 'primary' : 'info';
}

function validateNewUser(form: NewUserForm): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.username.trim()) errors.username = 'Enter a username.';
  if (!form.displayName.trim()) errors.displayName = 'Enter a display name.';
  const emailError = validateEmailAddress(form.email);
  if (emailError) errors.email = emailError;
  const mobileError = validateMobileNumber(`${form.mobileCountryCode}${form.mobileNumber}`);
  if (mobileError) errors.mobileNumber = mobileError;
  if (form.password.length < 10) errors.password = 'Use at least 10 characters.';
  return errors;
}

const AUDIT_COLUMNS: TableColumn<AuditLog>[] = [
  { key: 'timestamp', header: 'Time', render: (_value, row) => formatDateTime(row.timestamp) },
  { key: 'userId', header: 'User', render: (_value, row) => row.userId },
  {
    key: 'action',
    header: 'Action',
    render: (_value, row) => <Badge tone="neutral">{row.action}</Badge>,
  },
  { key: 'entityType', header: 'Entity type', render: (_value, row) => row.entityType },
  { key: 'entityId', header: 'Entity id', render: (_value, row) => row.entityId },
];

export function SettingsPage() {
  const navigate = useNavigate();
  const { active, setActive } = useTabs('general');

  const settings = useSettingsStore(state => state.settings);
  const update = useSettingsStore(state => state.update);
  const resetLocalData = useSettingsStore(state => state.resetLocalData);

  const user = useAuthStore(state => state.user);
  const canManage = useAuthStore(state => state.can('users.manage'));
  const changePasswordAction = useAuthStore(state => state.changePassword);
  const refreshUser = useAuthStore(state => state.refreshUser);
  const logout = useAuthStore(state => state.logout);

  const userId = user?.id ?? 'system';

  // --- General -------------------------------------------------------------
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [dirty, setDirty] = useState(false);
  const [savingGeneral, setSavingGeneral] = useState(false);

  useEffect(() => {
    setDraft(settings);
    setDirty(false);
  }, [settings]);

  function setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setDraft(current => ({ ...current, [key]: value }));
    setDirty(true);
  }

  async function saveGeneral(event: FormEvent) {
    event.preventDefault();
    setSavingGeneral(true);
    try {
      await update(draft);
      // Keep the logo on the account too, so it follows sign-in on any device.
      if (userId) {
        await setUserLogo(userId, draft.institutionLogoDataUrl || undefined);
      }
      await logAudit({ userId, action: 'update', entityType: 'settings', entityId: 'global' });
      setDirty(false);
      notify.success('Settings saved');
    } catch (error) {
      notify.error('Could not save settings', toErrorMessage(error));
    } finally {
      setSavingGeneral(false);
    }
  }

  // --- Account & security --------------------------------------------------
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [setupLoading, setSetupLoading] = useState(false);
  const [token, setToken] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const [disablePassword, setDisablePassword] = useState('');
  const [disabling, setDisabling] = useState(false);
  const [revealSecret, setRevealSecret] = useState(false);
  const [revealBackupCodes, setRevealBackupCodes] = useState(false);

  const cooling = cooldownUntil > tick;

  useEffect(() => {
    if (!cooling) return;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooling]);

  const cooldownSeconds = cooling ? Math.ceil((cooldownUntil - tick) / 1000) : 0;

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    setPasswordError(null);
    if (!currentPassword) {
      setPasswordError('Enter your current password.');
      return;
    }
    if (newPassword.length < 10) {
      setPasswordError('Choose a new password of at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('The new passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await changePasswordAction(currentPassword, newPassword);
      notify.success('Password changed');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error) {
      setPasswordError(toErrorMessage(error));
    } finally {
      setSavingPassword(false);
    }
  }

  async function startTwoFactor() {
    if (!user) return;
    setSetupLoading(true);
    try {
      const started = await beginTotpSetup(user.id);
      const qr = await QRCode.toDataURL(started.url);
      setSetup({ secret: started.secret, url: started.url, backupCodes: started.backupCodes, qr });
      setToken('');
      setAttempts(0);
      setCooldownUntil(0);
    } catch (error) {
      notify.error('Could not start two-factor setup', toErrorMessage(error));
    } finally {
      setSetupLoading(false);
    }
  }

  async function copySecret() {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.secret);
      notify.success('Secret copied');
    } catch {
      notify.error('Could not copy', 'Copy the secret manually from the field.');
    }
  }

  function downloadBackupCodes() {
    if (!setup) return;
    const content = [
      `${institutionDisplayName(settings.institutionName)} — two-factor backup codes`,
      `Generated: ${new Date().toISOString()}`,
      '',
      ...setup.backupCodes,
    ].join('\n');
    downloadText(content, 'exam-cell-backup-codes.txt');
    notify.success('Backup codes downloaded');
  }

  async function confirmTwoFactor(event: FormEvent) {
    event.preventDefault();
    if (!user || !setup || cooling) return;
    // Six digits are compulsory: reject anything else before verification.
    const code = token.trim();
    if (!/^\d{6}$/.test(code)) {
      notify.error('Enter the 6-digit code', 'The authentication code is exactly six digits.');
      return;
    }
    setVerifying(true);
    try {
      await confirmTotpSetup(user.id, setup.secret, code, setup.backupCodes);
      const updated = await getUser(user.id);
      if (updated) refreshUser(updated);
      notify.success('Two-factor authentication enabled');
      setSetup(null);
      setToken('');
      setAttempts(0);
    } catch (error) {
      const next = attempts + 1;
      if (next >= MAX_2FA_ATTEMPTS) {
        setAttempts(0);
        setCooldownUntil(Date.now() + COOLDOWN_MS);
        notify.warning('Too many invalid codes', 'Wait a moment before trying again.');
      } else {
        setAttempts(next);
        notify.error('Invalid code', toErrorMessage(error));
      }
    } finally {
      setVerifying(false);
    }
  }

  async function submitDisable(event: FormEvent) {
    event.preventDefault();
    if (!user) return;
    setDisabling(true);
    try {
      await disableTotp(user.id, disablePassword);
      const updated = await getUser(user.id);
      if (updated) refreshUser(updated);
      notify.success('Two-factor authentication disabled');
      setDisablePassword('');
    } catch (error) {
      notify.error('Could not disable two-factor', toErrorMessage(error));
    } finally {
      setDisabling(false);
    }
  }

  // --- Users ---------------------------------------------------------------
  const users = useAsync(async () => (canManage ? listUsers() : []), [canManage]);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [newUser, setNewUser] = useState<NewUserForm>({
    username: '',
    email: '',
    mobileCountryCode: '+91',
    mobileNumber: '',
    displayName: '',
    password: '',
    role: 'admin',
  });
  const [userErrors, setUserErrors] = useState<Record<string, string>>({});
  const [creatingUser, setCreatingUser] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  function openUserModal() {
    setNewUser({
      username: '',
      email: '',
      mobileCountryCode: '+91',
      mobileNumber: '',
      displayName: '',
      password: '',
      role: 'admin',
    });
    setUserErrors({});
    setUserModalOpen(true);
  }

  async function submitNewUser(event: FormEvent) {
    event.preventDefault();
    const validation = validateNewUser(newUser);
    setUserErrors(validation);
    if (Object.keys(validation).length > 0) return;
    setCreatingUser(true);
    try {
      const created = await createUser({
        username: newUser.username.trim(),
        email: newUser.email.trim(),
        mobileNumber: `${newUser.mobileCountryCode}${newUser.mobileNumber.trim()}`,
        displayName: newUser.displayName.trim(),
        password: newUser.password,
        role: newUser.role,
      });
      await logAudit({
        userId,
        action: 'create',
        entityType: 'user',
        entityId: created.id,
        metadata: { role: created.role },
      });
      notify.success('User created', created.username);
      users.reload();
      setUserModalOpen(false);
    } catch (error) {
      notify.error('Could not create user', toErrorMessage(error));
    } finally {
      setCreatingUser(false);
    }
  }

  async function toggleActive(target: User) {
    setTogglingId(target.id);
    try {
      await setUserActive(target.id, !target.isActive);
      await logAudit({
        userId,
        action: 'update',
        entityType: 'user',
        entityId: target.id,
        metadata: { isActive: !target.isActive },
      });
      notify.success(target.isActive ? 'User deactivated' : 'User activated', target.username);
      users.reload();
    } catch (error) {
      notify.error('Could not update user', toErrorMessage(error));
    } finally {
      setTogglingId(null);
    }
  }

  const userColumns: TableColumn<User>[] = [
    {
      key: 'username',
      header: 'Username',
      render: (_value, row) => <span className="font-medium text-slate-800">{row.username}</span>,
    },
    { key: 'displayName', header: 'Name' },
    { key: 'email', header: 'Email' },
    {
      key: 'mobileNumber',
      header: 'Mobile',
      render: (_value, row) => row.mobileNumber ?? '—',
    },
    {
      key: 'role',
      header: 'Role',
      render: (_value, row) => (
        <Badge tone={roleTone(row.role)}>{roleLabel(row.role)}</Badge>
      ),
    },
    {
      key: 'isActive',
      header: 'Status',
      render: (_value, row) => (
        <Badge tone={row.isActive ? 'success' : 'neutral'}>
          {row.isActive ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (_value, row) => (
        <Button
          size="sm"
          variant="outline"
          disabled={row.id === user?.id || togglingId === row.id}
          title={row.id === user?.id ? 'You cannot deactivate your own account' : undefined}
          onClick={() => void toggleActive(row)}
        >
          {row.isActive ? 'Deactivate' : 'Activate'}
        </Button>
      ),
    },
  ];

  // --- Audit log -----------------------------------------------------------
  const audit = useAsync(() => listAuditLogs({ limit: 100 }), []);

  // --- Data ----------------------------------------------------------------
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<File | null>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const loadExams = useExamStore(state => state.load);
  const loadSettings = useSettingsStore(state => state.load);

  async function downloadBackupFile() {
    setExportingBackup(true);
    try {
      const blob = await exportBackup();
      downloadBlob(blob, backupFileName());
      await logAudit({ userId, action: 'backup', entityType: 'backup', entityId: 'workspace' });
      notify.success(
        'Backup downloaded',
        'Store the file somewhere safe — it contains student data.'
      );
    } catch (error) {
      notify.error('Could not create backup', toErrorMessage(error));
    } finally {
      setExportingBackup(false);
    }
  }

  function chooseRestoreFile() {
    restoreInputRef.current?.click();
  }

  function onRestoreFileChosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    // Reset so choosing the same file again still fires a change event.
    event.target.value = '';
    if (file) setPendingRestore(file);
  }

  async function confirmRestore() {
    if (!pendingRestore) return;
    setRestoring(true);
    try {
      const summary = await restoreBackup(pendingRestore);
      await loadSettings();
      await loadExams();
      audit.reload();
      const total = Object.values(summary.restored).reduce((sum, count) => sum + count, 0);
      await logAudit({ userId, action: 'restore', entityType: 'backup', entityId: 'workspace' });
      notify.success(
        'Backup restored',
        `${formatNumber(total)} records restored${summary.skipped ? `, ${formatNumber(summary.skipped)} skipped` : ''}.`
      );
    } catch (error) {
      notify.error('Restore failed', toErrorMessage(error));
    } finally {
      setRestoring(false);
      setPendingRestore(null);
    }
  }

  async function downloadSummary() {
    setExporting(true);
    try {
      const [exams, datasets, students, rooms, documents, auditEntries] = await Promise.all([
        listExamSessions(),
        listDatasets(),
        countStudents(),
        listRooms(),
        listDocuments(),
        listAuditLogs({}).then(entries => entries.length),
      ]);
      const summary = {
        generatedAt: new Date().toISOString(),
        counts: {
          examinations: exams.length,
          studentDatasets: datasets.length,
          students,
          rooms: rooms.length,
          documents: documents.length,
          auditEntries,
        },
      };
      downloadText(
        JSON.stringify(summary, null, 2),
        'exam-cell-data-summary.json',
        'application/json'
      );
      notify.success('Data summary downloaded');
    } catch (error) {
      notify.error('Could not build data summary', toErrorMessage(error));
    } finally {
      setExporting(false);
    }
  }

  async function confirmReset() {
    setResetting(true);
    try {
      await resetLocalData();
      notify.success('Workspace reset', 'All workspace data and accounts were removed.');
      logout();
      navigate('/welcome', { replace: true });
    } catch (error) {
      notify.error('Reset failed', toErrorMessage(error));
    } finally {
      setResetting(false);
      setResetOpen(false);
    }
  }

  const tabItems = [
    { id: 'general', label: 'General' },
    { id: 'account', label: 'Account & Security' },
    { id: 'users', label: 'Users' },
    { id: 'audit', label: 'Audit log' },
    { id: 'data', label: 'Data' },
  ];

  return (
    <>
      <PageHeader
        title="Settings"
        description="Application preferences, account security, user accounts and workspace data."
      />

      <Tabs items={tabItems} active={active} onChange={setActive} />

      <TabPanel id="general" active={active}>
        <form onSubmit={saveGeneral} className="space-y-4" noValidate>
          <Card>
            <CardHeader
              title="Academic defaults"
              description="Default academic year and semester used to pre-fill new examinations for Vidyalankar Polytechnic."
              actions={dirty ? <Badge tone="warning">Unsaved changes</Badge> : undefined}
            />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Default academic year"
                value={draft.defaultAcademicYear}
                hint="Format YYYY-YYYY. Used to pre-fill new examinations."
                onChange={event => setSetting('defaultAcademicYear', event.target.value)}
              />
              <Select
                label="Default semester"
                value={String(draft.defaultSemester)}
                options={SEMESTER_OPTIONS}
                onChange={event => setSetting('defaultSemester', Number(event.target.value))}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Session &amp; access"
              description="Applies to every user of this workspace."
            />
            <CardBody className="space-y-4">
              <Input
                label="Auto-lock after (minutes)"
                type="number"
                min={0}
                value={draft.autoLockMinutes}
                hint="Signs the session out after inactivity. 0 disables auto-lock."
                onChange={event => setSetting('autoLockMinutes', Number(event.target.value))}
              />
              <Checkbox
                label="Require an authenticated session before showing examination data"
                hint="When off, the workspace opens without a sign-in (single-operator mode)."
                checked={draft.requireAuth}
                onChange={event => setSetting('requireAuth', event.target.checked)}
              />
            </CardBody>
            <CardFooter>
              <Button type="submit" loading={savingGeneral} disabled={!dirty}>
                Save settings
              </Button>
            </CardFooter>
          </Card>
        </form>
      </TabPanel>

      <TabPanel id="account" active={active}>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Account" description="The signed-in account for this workspace." />
            <CardBody>
              {user ? (
                <dl className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Name
                    </dt>
                    <dd className="text-sm text-slate-800">{user.displayName}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Username
                    </dt>
                    <dd className="text-sm text-slate-800">{user.username}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Email
                    </dt>
                    <dd className="text-sm text-slate-800">{user.email}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Role
                    </dt>
                    <dd>
                      <Badge tone={roleTone(user.role)}>{roleLabel(user.role)}</Badge>
                    </dd>
                  </div>
                </dl>
              ) : (
                <Alert tone="warning" title="Not signed in">
                  Sign in to manage account security.
                </Alert>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Change password"
              description="Passwords are protected with a salted PBKDF2 verifier."
            />
            <CardBody>
              <form onSubmit={submitPassword} className="max-w-md space-y-3" noValidate>
                <Input
                  label="Current password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={event => setCurrentPassword(event.target.value)}
                />
                <Input
                  label="New password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  hint="At least 10 characters."
                  onChange={event => setNewPassword(event.target.value)}
                />
                <Input
                  label="Confirm new password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={event => setConfirmPassword(event.target.value)}
                />
                {passwordError && (
                  <p className="text-xs text-red-600" role="alert">
                    {passwordError}
                  </p>
                )}
                <Button type="submit" loading={savingPassword} disabled={!user}>
                  Change password
                </Button>
              </form>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Two-factor authentication"
              description="Add a second step when signing in using an authenticator app."
            />
            <CardBody className="space-y-4">
              {user?.totpEnabled ? (
                <>
                  <div className="flex items-center gap-2">
                    <Badge tone="success">Enabled</Badge>
                    <span className="text-xs text-slate-500">
                      Your account requires a code at sign-in.
                    </span>
                  </div>
                  <form onSubmit={submitDisable} className="max-w-sm space-y-3" noValidate>
                    <Input
                      label="Account password"
                      type="password"
                      autoComplete="current-password"
                      value={disablePassword}
                      hint="Confirm with your password to turn two-factor off."
                      onChange={event => setDisablePassword(event.target.value)}
                    />
                    <Button
                      type="submit"
                      variant="danger"
                      loading={disabling}
                      disabled={!disablePassword}
                    >
                      Disable two-factor
                    </Button>
                  </form>
                </>
              ) : setup ? (
                <div className="space-y-4">
                  <div className="grid gap-6 sm:grid-cols-2">
                    <div>
                      <p className="text-sm font-medium text-slate-800">1. Scan this QR code</p>
                      <img
                        src={setup.qr}
                        alt="Two-factor authentication QR code"
                        width={180}
                        height={180}
                        className="mt-2 rounded-md border border-slate-200 bg-white p-2"
                      />
                    </div>
                    <div className="space-y-3">
                      <p className="text-sm font-medium text-slate-800">
                        2. Or enter the secret manually
                      </p>
                      <div className="flex items-end gap-2">
                        <Input
                          label="Secret"
                          readOnly={!revealSecret}
                          value={revealSecret ? setup.secret : setup.secret?.substring(0, 4) + '•••••••'}
                          aria-label="Two-factor secret"
                          onFocus={event => event.currentTarget.select()}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setRevealSecret(!revealSecret)}
                        >
                          {revealSecret ? 'Hide secret' : 'Reveal secret'}
                        </Button>
                        {revealSecret && (
                          <Button
                            variant="outline"
                            onClick={() => void copySecret()}
                            icon={<Copy className="h-3.5 w-3.5" />}
                          >
                            Copy
                          </Button>
                        )}
                      </div>
                      <div>
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-medium text-slate-800">Backup codes</p>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={downloadBackupCodes}
                            icon={<Download className="h-3.5 w-3.5" />}
                          >
                            Download
                          </Button>
                        </div>
                        {revealBackupCodes ? (
                          <ul className="mt-2 grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700">
                            {setup.backupCodes.map(code => (
                              <li key={code}>{code}</li>
                            ))}
                          </ul>
                        ) : (
                          <div className="mt-2 grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700">
                            {setup.backupCodes.map(code => (
                              <li key={code}>••••••••</li>
                            ))}
                          </div>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setRevealBackupCodes(!revealBackupCodes)}
                        >
                          {revealBackupCodes ? 'Hide codes' : 'View codes'}
                        </Button>
                        <p className="mt-1 text-xs text-slate-500">
                          Store these somewhere safe. Each code can be used once.
                        </p>
                      </div>
                    </div>
                  </div>
                  <form
                    onSubmit={confirmTwoFactor}
                    className="max-w-sm space-y-3 border-t border-slate-200 pt-4"
                    noValidate
                  >
                    <Input
                      label="Authentication code"
                      value={token}
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="123456"
                      disabled={cooling}
                      error={
                        cooling ? `Too many attempts. Try again in ${cooldownSeconds}s.` : undefined
                      }
                      onChange={event => setToken(event.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="submit"
                        loading={verifying}
                        disabled={cooling || !/^\d{6}$/.test(token.trim())}
                      >
                        Verify and enable
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setSetup(null);
                          setToken('');
                          setAttempts(0);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-slate-600">
                    Two-factor authentication is not enabled on your account.
                  </p>
                  <Button
                    variant="primary"
                    className="self-start"
                    loading={setupLoading}
                    disabled={!user}
                    onClick={() => void startTwoFactor()}
                    icon={<ShieldCheck className="h-4 w-4" />}
                  >
                    Enable two-factor
                  </Button>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      </TabPanel>

      <TabPanel id="users" active={active}>
        {!canManage ? (
          <Alert tone="info" title="Administrator access required">
            Managing user accounts needs the <span className="font-medium">Administrator</span>{' '}
            role. Your current role can use the system but cannot add, deactivate or change other
            accounts.
          </Alert>
        ) : (
          <Card>
            <CardHeader
              title="User accounts"
              description={`${formatNumber(users.data?.length ?? 0)} accounts in this workspace.`}
              actions={
                <Button onClick={openUserModal} icon={<UserPlus className="h-4 w-4" />}>
                  Add user
                </Button>
              }
            />
            <CardBody>
              {users.error ? (
                <Alert tone="error" title="Could not load users">
                  {users.error}
                </Alert>
              ) : (
                <DataTable
                  columns={userColumns}
                  rows={users.data ?? []}
                  rowKey={row => row.id}
                  loading={users.loading}
                  emptyTitle="No users"
                  emptyDescription="Add the first user account."
                  caption="User accounts"
                />
              )}
            </CardBody>
          </Card>
        )}
      </TabPanel>

      <TabPanel id="audit" active={active}>
        <Card>
          <CardHeader
            title="Audit log"
            description="Recorded actions. The log stores identifiers, counts and context only — never student personal data."
            actions={
              <Button
                variant="outline"
                size="sm"
                onClick={audit.reload}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Refresh
              </Button>
            }
          />
          <CardBody>
            {audit.error ? (
              <Alert tone="error" title="Could not load the audit log">
                {audit.error}
              </Alert>
            ) : (
              <DataTable
                columns={AUDIT_COLUMNS}
                rows={audit.data ?? []}
                rowKey={row => row.id}
                loading={audit.loading}
                emptyTitle="No audit entries yet"
                emptyDescription="Sign-ins and data changes will be recorded here."
                caption="Recent audit entries"
              />
            )}
          </CardBody>
        </Card>
      </TabPanel>

      <TabPanel id="data" active={active}>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Workspace data" />
            <CardBody className="space-y-3 text-sm text-slate-600">
              <p>
                All examinations, student records, rooms, seating arrangements and generated
                documents are managed inside this workspace.
              </p>
              <Alert tone="info" title="Keep an independent backup">
                Workspace access is governed by user roles. Download a complete backup before major
                changes and keep it in a secure location controlled by your institution.
              </Alert>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Export a data summary"
              description="Downloads a small JSON file of counts only — no student personal data."
            />
            <CardBody>
              <Button
                variant="outline"
                loading={exporting}
                onClick={() => void downloadSummary()}
                icon={<Download className="h-4 w-4" />}
              >
                Download data summary
              </Button>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Back up and restore"
              description="Download a full copy of this workspace, or restore one you saved earlier."
            />
            <CardBody className="space-y-3">
              <p className="text-sm text-slate-600">
                A backup file contains student names, roll numbers and seating data in plain text,
                so keep it somewhere safe. User accounts and passwords are{' '}
                <span className="font-medium">not</span> included, so after a restore you sign in
                with the accounts already configured in this workspace.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="outline"
                  loading={exportingBackup}
                  onClick={() => void downloadBackupFile()}
                  icon={<Download className="h-4 w-4" />}
                >
                  Download backup
                </Button>
                <Button
                  variant="outline"
                  loading={restoring}
                  onClick={chooseRestoreFile}
                  icon={<Upload className="h-4 w-4" />}
                >
                  Restore from backup
                </Button>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={onRestoreFileChosen}
                />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Reset workspace data"
              description="Destructive: permanently removes everything stored in this application."
            />
            <CardBody>
              <p className="text-sm text-slate-600">
                This deletes all examinations, students, datasets, rooms, seating arrangements,
                audit entries <span className="font-medium">and all user accounts</span> from this
                workspace. Generated documents are preserved. You will be signed out.
              </p>
              <Button variant="danger" className="mt-3" onClick={() => setResetOpen(true)}>
                Reset workspace data
              </Button>
            </CardBody>
          </Card>
        </div>
      </TabPanel>

      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title="Add user"
        description="Create a new account for this workspace."
        dismissible={!creatingUser}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setUserModalOpen(false)}
              disabled={creatingUser}
            >
              Cancel
            </Button>
            <Button type="submit" form="new-user-form" loading={creatingUser}>
              Create user
            </Button>
          </>
        }
      >
        <form id="new-user-form" onSubmit={submitNewUser} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Username"
              required
              value={newUser.username}
              error={userErrors.username}
              autoComplete="off"
              onChange={event =>
                setNewUser(current => ({ ...current, username: event.target.value }))
              }
            />
            <Input
              label="Display name"
              required
              value={newUser.displayName}
              error={userErrors.displayName}
              autoComplete="off"
              onChange={event =>
                setNewUser(current => ({ ...current, displayName: event.target.value }))
              }
            />
          </div>
          <Input
            label="Email"
            type="email"
            required
            value={newUser.email}
            error={userErrors.email}
            hint={EMAIL_POLICY_HINT}
            autoComplete="off"
            onChange={event => setNewUser(current => ({ ...current, email: event.target.value }))}
          />
          <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
            <Select
              label="Country code"
              value={newUser.mobileCountryCode}
              options={COUNTRY_CODES}
              onChange={event => setNewUser(current => ({ ...current, mobileCountryCode: event.target.value }))}
            />
            <Input
              label="Mobile number"
              type="tel"
              required
              value={newUser.mobileNumber}
              error={userErrors.mobileNumber}
              hint={MOBILE_POLICY_HINT}
              autoComplete="off"
              placeholder="Phone number"
              onChange={event =>
                setNewUser(current => ({ ...current, mobileNumber: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Password"
              type="password"
              required
              value={newUser.password}
              error={userErrors.password}
              hint="At least 10 characters."
              autoComplete="new-password"
              onChange={event =>
                setNewUser(current => ({ ...current, password: event.target.value }))
              }
            />
            <Select
              label="Role"
              value={newUser.role}
              options={ROLE_OPTIONS}
              onChange={event =>
                setNewUser(current => ({ ...current, role: event.target.value as UserRole }))
              }
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={pendingRestore !== null}
        title="Restore this backup?"
        message="Restoring replaces every examination, student, room, seating arrangement, document, template and setting currently in this app with the contents of the backup file. This cannot be undone."
        confirmLabel="Restore backup"
        tone="danger"
        loading={restoring}
        onConfirm={() => void confirmRestore()}
        onCancel={() => setPendingRestore(null)}
      />

      <ConfirmDialog
        open={resetOpen}
        title="Reset all workspace data?"
        message="This deletes all workspace data, including every user account, and signs you out. Generated documents will be preserved. This cannot be undone."
        confirmLabel="Reset workspace data"
        tone="danger"
        loading={resetting}
        onConfirm={() => void confirmReset()}
        onCancel={() => setResetOpen(false)}
      />
    </>
  );
}
