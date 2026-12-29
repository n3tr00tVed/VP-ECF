import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  BookOpenCheck,
  CalendarCheck,
  Check,
  ChevronDown,
  ClipboardList,
  DoorOpen,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  LayoutGrid,
  LayoutTemplate,
  Lock,
  Mail,
  Menu,
  Phone,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { applyBrandColorFromLogo, resetBrandColor } from '@/utils/brandColor';
import { institutionDisplayName } from '@/utils/institution';
import { cn } from '@/utils/cn';
import { setUserAvatar } from '@/services/security/auth';
import { FILE_POLICIES, validateUpload } from '@/utils/security';
import { toErrorMessage } from '@/utils/errors';
import { notify } from '@/stores/useUIStore';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';

const NAV_LINKS = [
  { href: '#features', label: 'Features' },
  { href: '#workflow', label: 'How it works' },
  { href: '#documents', label: 'Documents' },
  { href: '#security', label: 'Security' },
  { href: '#faq', label: 'FAQ' },
];

const FEATURES: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Sparkles,
    title: 'Auto Setup wizard',
    body: 'Upload student files, pick sheets, select rooms, set exam details, and generate seating + documents in one guided flow.',
  },
  {
    icon: FileSpreadsheet,
    title: 'Smart student import',
    body: 'Import one or multiple .xlsx files, detect sheets, choose a sheet or import all sheets, with validation and column mapping.',
  },
  {
    icon: LayoutGrid,
    title: 'Seating with room controls',
    body: 'Use default blocks/rooms with fixed max benches, assign class and benches per room, and generate seating with capacity checks.',
  },
  {
    icon: FileText,
    title: 'Auto-generate & auto-download',
    body: 'Gate copy, door copy, attendance sheet and supervision chart are generated with real data, saved in Documents, and auto-downloaded when setup completes.',
  },
  {
    icon: LayoutTemplate,
    title: 'Templates reused automatically',
    body: 'Upload format files once in Templates. Next Auto Setup runs reuse existing templates so you don’t need to upload formats again.',
  },
  {
    icon: GraduationCap,
    title: 'Exams, rooms, students & modules',
    body: 'Manage examinations, students, blocks/rooms, supervision, Q-Bank, templates and documents in one workspace.',
  },
  {
    icon: ShieldCheck,
    title: 'Secure access controls',
    body: 'Role-based access (Administrator/Staff), sign-in security options including 2FA, and audit logging for key actions.',
  },
  {
    icon: Lock,
    title: 'Encrypted, Supabase-ready storage',
    body: 'Workspace records/files are designed for encrypted storage with Supabase integration support for production deployments.',
  },
];

const WORKFLOW = [
  {
    title: 'Upload student data',
    body: 'Import one or more .xlsx files, then select one sheet or import all sheets together.',
  },
  {
    title: 'Set rooms and classes',
    body: 'Use default blocks/rooms, assign class (optional), and choose benches within fixed room limits.',
  },
  {
    title: 'Create the examination',
    body: 'Set exam name, date, session, department/division and exam details.',
  },
  {
    title: 'Generate seating',
    body: 'Create seating arrangements with room capacity checks and save the arrangement.',
  },
  {
    title: 'Generate, save & download',
    body: 'Gate copy, door copy, attendance sheet and supervision chart are generated with updated data, saved in Documents, and auto-downloaded.',
  },
];

const DOCUMENTS: { icon: LucideIcon; title: string; body: string; formats: string[] }[] = [
  {
    icon: ShieldCheck,
    title: 'Gate copy',
    body: 'Room/block-wise gate/seating listing generated from the saved arrangement.',
    formats: ['XLSX'],
  },
  {
    icon: DoorOpen,
    title: 'Door copy',
    body: 'Room-wise student list for posting on exam room doors.',
    formats: ['XLSX'],
  },
  {
    icon: CalendarCheck,
    title: 'Attendance sheet',
    body: 'Attendance sheet generated from actual assigned students.',
    formats: ['XLSX'],
  },
  {
    icon: ClipboardList,
    title: 'Supervision chart',
    body: 'Supervision allocation and chart generation for exam sessions.',
    formats: ['XLSX / Template'],
  },
  {
    icon: Users,
    title: 'Seating chart',
    body: 'Room seating arrangement with class/bench/seat assignments.',
    formats: ['XLSX / PDF / HTML'],
  },
  {
    icon: BookOpenCheck,
    title: 'Question paper / Q-Bank',
    body: 'Question bank and question paper tools for exam preparation workflows.',
    formats: ['DOCX / PDF / HTML'],
  },
];

const SECURITY_POINTS = [
  'Workspace access is protected by sign-in and role-based permissions. Administrators manage workspace modules; staff can view final generated documents.',
  'Two-factor authentication (TOTP) is supported, with backup/recovery options.',
  'Uploads are validated (file type/size checks) before processing.',
  'Workspace records/files are designed for encrypted storage and Supabase-ready production integration.',
  'Audit logging records key actions for traceability.',
  'Keep an independent backup before major changes and store it securely.',
];

const FAQS = [
  {
    question: 'Who can access workspace data?',
    answer:
      'Access is limited to authenticated users. Administrators can manage users and roles (Administrator/Staff), and security settings such as 2FA.',
  },
  {
    question: 'Does it support multiple users and roles?',
    answer:
      'Yes. The workspace supports multiple user accounts with role-based permissions. Administrators manage modules, while staff can view final generated documents.',
  },
  {
    question: 'Can I use my own formats/templates?',
    answer:
      'Yes. Upload your .xlsx/.docx/.pdf format files in Templates. Auto Setup can also save uploaded format files, and next runs reuse existing templates automatically.',
  },
  {
    question: 'Can I import multiple Excel files/sheets?',
    answer:
      'Yes. You can upload multiple student .xlsx files. If multiple sheets are detected, you can choose one sheet or import all sheets together.',
  },
  {
    question: 'What happens after Auto Setup completes?',
    answer:
      'Auto Setup creates/imports data, generates seating, saves documents in Documents, and auto-downloads the generated documents (updated data).',
  },
  {
    question: 'Is the data encrypted / Supabase-ready?',
    answer:
      'Yes. The app is built for encrypted workspace records/files and includes Supabase integration support. Production deployment requires proper Supabase configuration and a secure server-side/RLS setup.',
  },
];

/**
 * Marketing lockup: the uploaded institute logo once one exists, otherwise the
 * ECF Flow product mark. Decorative because the adjacent text names the brand.
 */
function LandingBrandMark({ size = 'sm' }: { size?: 'xs' | 'sm' }) {
  return <InstitutionLogo size={size} decorative />;
}

function SeatPreview() {
  const [selectedSeat, setSelectedSeat] = useState<number | null>(null);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-8 gap-1.5">
        {Array.from({ length: 32 }, (_, index) => {
          const isEmpty = index % 4 === 3;
          const isSelected = selectedSeat === index;
          return (
            <button
              key={index}
              type="button"
              disabled={isEmpty}
              onClick={() => setSelectedSeat(isSelected ? null : index)}
              className={cn(
                'flex h-6 items-center justify-center rounded text-[9px] font-semibold ring-1 ring-inset transition-all sm:h-7 sm:text-[10px]',
                isEmpty
                  ? 'cursor-default bg-white text-slate-300 ring-slate-200'
                  : isSelected
                    ? 'scale-105 bg-[#009846] text-white ring-[#007c39] shadow-sm'
                    : 'bg-emerald-50 text-emerald-800 ring-emerald-200 hover:bg-emerald-100'
              )}
            >
              {isEmpty ? '·' : `S${index + 1}`}
            </button>
          );
        })}
      </div>
      {selectedSeat !== null && (
        <p className="text-[10px] font-medium text-[#009846]">
          Seat S{selectedSeat + 1} · Roll No 24CO{101 + selectedSeat} · Bench {Math.floor(selectedSeat / 2) + 1}
        </p>
      )}
    </div>
  );
}

const PREVIEW_TABS = ['Seating chart', 'Gate copy', 'Door copy', 'Attendance'] as const;

function ProductPreview() {
  const [activeTab, setActiveTab] = useState<(typeof PREVIEW_TABS)[number]>('Seating chart');

  return (
    <div className="relative mx-auto mt-12 max-w-5xl px-1 sm:mt-16">
      <div
        aria-hidden="true"
        className="absolute -inset-4 rounded-[2rem] bg-gradient-to-tr from-emerald-200/60 via-white to-emerald-100/50 blur-2xl"
      />
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ring-1 ring-slate-900/5">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-red-400" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
          <span className="ml-3 truncate rounded bg-white px-2 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200 sm:text-[11px]">
            ECF · Exam Cell Flow · {activeTab.toLowerCase()}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[11rem_1fr]">
          <div className="hidden border-r border-slate-200 bg-slate-50/70 p-3 sm:block">
            <div className="mb-4 flex items-center gap-2 px-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#009846] text-[9px] font-bold text-white">
                ECF
              </span>
              <span className="text-[10px] font-semibold text-slate-700">Exam Cell Flow</span>
            </div>
            {PREVIEW_TABS.map(item => (
              <button
                key={item}
                type="button"
                onClick={() => setActiveTab(item)}
                className={cn(
                  'mb-1 block w-full rounded-md px-2 py-1.5 text-left text-[10px] transition-colors',
                  activeTab === item
                    ? 'bg-emerald-50 font-semibold text-[#009846]'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                )}
              >
                {item}
              </button>
            ))}
          </div>

          <div className="min-w-0 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#009846]">
                  {activeTab}
                </p>
                <p className="text-sm font-semibold text-slate-800">Winter 2026 · Sem 5</p>
              </div>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-[#009846] ring-1 ring-inset ring-emerald-200">
                Version 4 · saved
              </span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {[
                ['Rooms', '6'],
                ['Placed', '214'],
                ['Documents', '12'],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-slate-200 px-2.5 py-2">
                  <p className="text-[9px] uppercase tracking-wide text-slate-400">{label}</p>
                  <p className="text-sm font-semibold text-slate-800">{value}</p>
                </div>
              ))}
            </div>

            <div className="mt-3 rounded-lg border border-slate-200 p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[10px] font-semibold text-slate-600">
                  Room B-104 · Click any seat to inspect
                </p>
                <span className="text-[9px] text-slate-400">Capacity 32 / 32</span>
              </div>
              <SeatPreview />
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {['Gate copy', 'Door copy', 'Attendance', 'PDF', 'DOCX', 'XLSX'].map(
                (chip, index) => (
                  <span
                    key={chip}
                    className={cn(
                      'rounded-md px-2 py-1 text-[9px] font-medium ring-1 ring-inset',
                      index < 3
                        ? 'bg-slate-50 text-slate-600 ring-slate-200'
                        : 'bg-emerald-50 text-[#009846] ring-emerald-200'
                    )}
                  >
                    {chip}
                  </span>
                )
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LandingPage() {
  useDocumentTitle('ECF — Examination cell management, without the chaos', false);

  const bootstrapped = useAuthStore(state => state.bootstrapped);
  const hasAccounts = useAuthStore(state => state.hasAccounts);
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  const user = useAuthStore(state => state.user);
  const avatarUrl = useSettingsStore(state => state.settings.institutionLogoDataUrl);
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string>('');

  // Landing page must remain unchanged by institution/logo branding.
  const institutionLogo = useSettingsStore(state => state.settings.institutionLogoDataUrl);
  useEffect(() => {
    resetBrandColor();
    return () => {
      const logo = institutionLogo?.trim();
      if (isAuthenticated && logo) void applyBrandColorFromLogo(logo);
    };
  }, [isAuthenticated, institutionLogo]);

  // Welcome/landing page stays generic — no user-configured data reflected here.
  const configuredInstitution = institutionDisplayName(undefined);
  const hasNamedInstitution = false;
  const showWorkspaceCta = !bootstrapped || hasAccounts;
  const primaryHref = showWorkspaceCta ? '/login' : '/register';
  const primaryLabel = isAuthenticated ? 'Open workspace' : (showWorkspaceCta ? 'Sign in' : 'Create account');
  const email = 'support@ecfflow.app';
  const phone: string = '';
  const telHref = phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : undefined;
  const year = new Date().getFullYear();

  async function handleAvatarChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const validation = await validateUpload(file, FILE_POLICIES.logo);
      if (!validation.ok) {
        setAvatarError(validation.error ?? 'The avatar file was rejected.');
        return;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error ?? new Error('The avatar could not be read.'));
        reader.readAsDataURL(file);
      });
      setAvatarPreview(dataUrl);
      if (user?.id) {
        await setUserAvatar(user.id, dataUrl);
        notify.success('Avatar updated', 'Your profile picture is saved.');
      }
    } catch (caught) {
      setAvatarError(toErrorMessage(caught));
    } finally {
      setAvatarBusy(false);
    }
  }

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <div className="h-full overflow-y-auto bg-[#fbf8f2] text-slate-700">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-primary-700 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
          <Link
            to="/welcome"
            aria-label="ECF Exam Cell Flow home"
            className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
          >
            <LandingBrandMark />
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-bold tracking-tight text-slate-900">ECF</span>
              <span className="block truncate text-[11px] font-medium text-slate-500">Exam Cell Flow</span>
            </span>
          </Link>

          <nav aria-label="Landing page" className="ml-6 hidden items-center gap-6 lg:flex">
            {NAV_LINKS.map(link => (
              <a
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <Link
              to={primaryHref}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#009846] px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-[#007c39] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#009846] focus-visible:ring-offset-2"
            >
              {primaryLabel}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={() => setMenuOpen(value => !value)}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            aria-label="Mobile landing page"
            className="border-t border-slate-200 bg-white px-4 py-3 lg:hidden"
          >
            <div className="flex flex-col gap-1">
              {NAV_LINKS.map(link => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  {link.label}
                </a>
              ))}
            </div>
          </nav>
        )}
      </header>

      <main id="main">
        {isAuthenticated && user ? (
          <section className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-6">
            <Card className="rounded-3xl p-6 shadow-card">
              <CardHeader
                title="Your profile"
                description="Update your profile picture. It is saved to your account and shown on the welcome page."
              />
              <CardBody className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="flex items-center gap-4">
                  <img
                    src={avatarPreview || avatarUrl || undefined}
                    alt="Your profile picture"
                    className="h-16 w-16 rounded-full object-cover border border-slate-200 bg-slate-100"
                  />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {user.displayName ?? user.email}
                    </p>
                    <p className="text-xs text-slate-500">{user.email}</p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row items-end gap-3 w-full sm:w-auto">
                  <label
                    className={`inline-flex h-10 cursor-pointer items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 ${avatarBusy ? 'pointer-events-none opacity-60' : ''}`}
                  >
                    <Upload className="h-4 w-4 mr-2" aria-hidden="true" />
                    {avatarBusy ? 'Saving…' : avatarPreview ? 'Replace avatar' : 'Change avatar'}
                    <input
                      type="file"
                      className="sr-only"
                      accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                      onChange={handleAvatarChange}
                      disabled={avatarBusy}
                    />
                  </label>
                  {avatarPreview && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setAvatarPreview('')}
                      disabled={avatarBusy}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
                {avatarError && (
                  <Alert tone="error" title="Could not update avatar">
                    {avatarError}
                  </Alert>
                )}
              </CardBody>
            </Card>
          </section>
        ) : null}
        {/* Hero */}
        <section className="app-hero relative overflow-hidden">
          <div aria-hidden="true" className="absolute inset-0 bg-grid bg-grid-fade" />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-40 -top-40 h-[28rem] w-[28rem] rounded-full bg-primary-300/30 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-32 top-20 h-80 w-80 rounded-full bg-accent-300/25 blur-3xl"
          />

          <div className="relative mx-auto w-full max-w-7xl px-4 pb-16 pt-16 text-center sm:px-6 sm:pt-20 lg:px-8">
            <div className="mx-auto inline-flex max-w-full items-center gap-2 rounded-full border border-primary-200 bg-white/80 px-3 py-1 text-xs font-medium text-primary-800 shadow-sm">
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Examination operations, composed
                {hasNamedInstitution ? ` · ${configuredInstitution}` : ''}
              </span>
            </div>

            <h1 className="text-balance mx-auto mt-6 max-w-4xl text-4xl font-extrabold leading-[1.08] tracking-tight text-slate-950 sm:text-5xl lg:text-6xl">
              Run the exam cell without the{' '}
              <span className="bg-gradient-to-r from-primary-600 to-accent-600 bg-clip-text text-transparent">
                spreadsheet chaos
              </span>
              .
            </h1>

            <p className="text-balance mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
              Plan examinations, seat every student, allocate supervision and generate gate copies,
              door copies and attendance sheets — from one secure workspace built for the pace of
              exam week.
            </p>

            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                to={primaryHref}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#009846] px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-[#009846]/20 transition-all hover:-translate-y-0.5 hover:bg-[#007c39] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#009846] focus-visible:ring-offset-2 sm:w-auto"
              >
                {hasAccounts ? 'Open the workspace' : 'Create an account'}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <a
                href="#features"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white/80 px-6 py-3 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2 sm:w-auto"
              >
                Explore the features
              </a>
            </div>

            <ul className="mx-auto mt-6 flex max-w-2xl flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500">
              {['Role-based access', 'PDF · DOCX · XLSX · HTML', 'Audit-ready history'].map(
                item => (
                  <li key={item} className="flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-accent-600" aria-hidden="true" />
                    {item}
                  </li>
                )
              )}
            </ul>

            <ProductPreview />
          </div>
        </section>

        {/* Stats strip */}
        <section className="border-y border-slate-200 bg-slate-50">
          <dl className="mx-auto grid w-full max-w-7xl grid-cols-2 gap-6 px-4 py-8 sm:px-6 lg:grid-cols-4 lg:px-8">
            {[
              ['1', 'Auto Setup wizard for end-to-end exam setup'],
              ['Multi', 'file & sheet Excel import with validation'],
              ['Auto', 'saved + downloaded documents after setup'],
              ['Secure', 'encrypted, role-based workspace design'],
            ].map(([value, label]) => (
              <div key={label} className="text-center">
                <dt className="sr-only">{label}</dt>
                <dd className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                  {value}
                </dd>
                <dd className="mt-1 text-xs leading-relaxed text-slate-500">{label}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Features */}
        <section
          id="features"
          className="mx-auto w-full max-w-7xl scroll-mt-24 px-4 py-16 sm:px-6 sm:py-20 lg:px-8"
        >
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary-600">
              Everything the exam cell touches
            </p>
            <h2 className="text-balance mt-3 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
              One workspace instead of six spreadsheets
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base">
              Seating, supervision, documents and question papers share the same source of truth, so
              a change made once flows everywhere it should.
            </p>
          </div>

          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(feature => (
              <div
                key={feature.title}
                className="group rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-card backdrop-blur transition-all hover:-translate-y-1 hover:border-primary-200 hover:bg-white hover:shadow-card-hover"
              >
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-primary-50 text-primary-700 transition-colors group-hover:bg-primary-600 group-hover:text-white">
                  <feature.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-sm font-semibold text-slate-900">{feature.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{feature.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Workflow */}
        <section id="workflow" className="scroll-mt-24 border-y border-slate-200 bg-slate-50">
          <div className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary-600">
                  From import to print
                </p>
                <h2 className="text-balance mt-3 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
                  Five steps, with a checkpoint at every one
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">
                  The dashboard shows the same sequence the exam cell already follows. Each step
                  validates before it lets you move on, so a missing room or a duplicate roll number
                  is caught before the documents are printed.
                </p>
                <div className="mt-6 flex flex-wrap gap-2">
                  {['Validation first', 'Immutable versions', 'Audit trail', 'No PII in logs'].map(
                    badge => (
                      <span
                        key={badge}
                        className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600"
                      >
                        <BadgeCheck className="h-3 w-3 text-accent-600" aria-hidden="true" />
                        {badge}
                      </span>
                    )
                  )}
                </div>
              </div>

              <ol className="relative space-y-3">
                {WORKFLOW.map((step, index) => (
                  <li
                    key={step.title}
                    className="flex gap-4 rounded-2xl border border-slate-200/80 bg-white/85 p-4 shadow-card backdrop-blur"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-600 text-xs font-bold text-white">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{step.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* Documents */}
        <section
          id="documents"
          className="mx-auto w-full max-w-7xl scroll-mt-24 px-4 py-16 sm:px-6 sm:py-20 lg:px-8"
        >
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary-600">
              The document pack
            </p>
            <h2 className="text-balance mt-3 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
              Print-ready outputs, derived from one saved seating plan
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base">
              Every document records the seating version it came from. Regenerate after a change and
              the old version stays in the history.
            </p>
          </div>

          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {DOCUMENTS.map(document => (
              <div
                key={document.title}
                className="rounded-2xl border border-slate-200/80 bg-white/85 p-5 shadow-card backdrop-blur"
              >
                <div className="flex items-start gap-3">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <document.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900">{document.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">{document.body}</p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {document.formats.map(format => (
                    <span
                      key={format}
                      className="rounded bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-slate-500 ring-1 ring-inset ring-slate-200"
                    >
                      {format}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <FileSpreadsheet className="h-4 w-4 text-accent-600" aria-hidden="true" />
            Excel exports put <span className="font-semibold text-slate-800">Sheet1</span> first —
            ready for the office printer without reordering.
          </div>
        </section>

        {/* Security */}
        <section id="security" className="scroll-mt-24 bg-[#004f26] text-emerald-50">
          <div className="mx-auto grid w-full max-w-7xl gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-2 lg:items-center lg:px-8">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium text-accent-300">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Private by design
              </span>
              <h2 className="text-balance mt-5 text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Student records deserve a controlled workspace
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-slate-400">
                Exam cells handle sensitive lists every day. ECF adds the guardrails a shared
                exam office needs: scoped roles, two-factor sign-in, validated uploads and an audit
                trail that never records student personal data.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  to={primaryHref}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100"
                >
                  {showWorkspaceCta ? 'Sign in' : 'Create an account'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <a
                  href="#faq"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/5"
                >
                  Read the FAQ
                </a>
              </div>
            </div>

            <ul className="grid gap-3">
              {SECURITY_POINTS.map(point => (
                <li
                  key={point}
                  className="flex items-start gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-slate-300"
                >
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent-400" aria-hidden="true" />
                  <span className="leading-relaxed">{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* FAQ */}
        <section
          id="faq"
          className="mx-auto w-full max-w-3xl scroll-mt-24 px-4 py-16 sm:px-6 sm:py-20"
        >
          <div className="text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary-600">
              Questions
            </p>
            <h2 className="text-balance mt-3 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
              Answers before you commit
            </h2>
          </div>

          <div className="mt-10 divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200/80 bg-white/85 shadow-card backdrop-blur">
            {FAQS.map(faq => (
              <details key={faq.question} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&::-webkit-details-marker]:hidden">
                  {faq.question}
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <p className="mt-2 pr-8 text-sm leading-relaxed text-slate-600">{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="mx-auto w-full max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-4xl bg-primary-600 px-6 py-12 text-center shadow-glow sm:px-12">
            <div aria-hidden="true" className="absolute inset-0 bg-grid opacity-[0.07]" />
            <h2 className="text-balance relative text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Give the exam cell its evenings back
            </h2>
            <p className="relative mx-auto mt-3 max-w-xl text-sm leading-relaxed text-white/80">
              Create the administrator account for Vidyalankar Polytechnic and produce the first examination pack today.
            </p>
            <div className="relative mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                to={primaryHref}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-white px-6 py-3 text-sm font-semibold text-primary-800 transition-colors hover:bg-primary-50 sm:w-auto"
              >
                {showWorkspaceCta ? 'Open the workspace' : 'Create an account'}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-slate-50">
        <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <Link
                to="/welcome"
                className="inline-flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
              >
                <LandingBrandMark />
                <span>
                  <span className="block text-sm font-bold tracking-tight text-slate-900">
                    ECF
                  </span>
                  <span className="block text-[10px] uppercase tracking-[0.14em] text-slate-500">
                    Exam Cell Flow
                  </span>
                </span>
              </Link>
              <p className="mt-4 max-w-sm text-xs leading-relaxed text-slate-600">
                A production-grade workspace for college examination cells: seating, supervision,
                documents, question papers and the audit-ready history behind every version.
              </p>
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600">
                <ShieldCheck className="h-3 w-3 text-accent-600" aria-hidden="true" />
                Role-based access and two-factor sign-in
              </p>
            </div>

            <nav aria-label="Product">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Product
              </h2>
              <ul className="mt-3 space-y-2 text-sm">
                {NAV_LINKS.map(link => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      className="text-slate-600 transition-colors hover:text-slate-900"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Get started
              </h2>
              <ul className="mt-3 space-y-2 text-sm">
                <li>
                  <Link
                    to="/login"
                    className="text-slate-600 transition-colors hover:text-slate-900"
                  >
                    Sign in
                  </Link>
                </li>
              </ul>

              <h2 className="mt-6 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Contact
              </h2>
              <ul className="mt-3 space-y-2 text-sm">
                <li>
                  <a
                    href={`mailto:${email}`}
                    className="inline-flex items-center gap-2 break-all text-slate-600 transition-colors hover:text-primary-700 hover:underline"
                  >
                    <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {email}
                  </a>
                </li>
                {phone && (
                  <li>
                    <a
                      href={telHref}
                      className="inline-flex items-center gap-2 text-slate-600 transition-colors hover:text-primary-700 hover:underline"
                    >
                      <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {phone}
                    </a>
                  </li>
                )}
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-slate-200 pt-6 text-xs text-slate-500 sm:flex-row">
            <p className="flex items-center gap-2">
              <LandingBrandMark size="xs" />
              <span>© {year} ECF. All rights reserved.</span>
            </p>
            <p className="flex flex-wrap items-center justify-center gap-2 text-center">
              <span>Built for college examination cells</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                <ShieldCheck className="h-3 w-3 text-accent-600" aria-hidden="true" />
                Secure, auditable, exam-ready
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <Link
                to="/terms"
                className="font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                Terms &amp; Conditions
              </Link>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
