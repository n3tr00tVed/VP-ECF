import { Link } from 'react-router-dom';
import { ArrowLeft, FileText } from 'lucide-react';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { institutionDisplayName } from '@/utils/institution';

const LAST_UPDATED = '29 December 2026';

interface TermSection {
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

const SECTIONS: TermSection[] = [
  {
    title: '1. The service',
    paragraphs: [
      'ECF Flow is an examination-cell management application for colleges and universities. It supports examination scheduling, student-data import, deterministic seating arrangements, supervision allocation, question-paper composition, and generation of gate copies, door copies, attendance sheets and seating charts.',
      'By creating an account or using the application on behalf of your institution, you agree to these Terms & Conditions. If you do not agree, do not use the application.',
    ],
  },
  {
    title: '2. Accounts and access',
    paragraphs: [
      'Access is limited to authorised staff of the institution operating the workspace. Each account requires an approved email address (Gmail, Outlook/Hotmail/Live, or vpt.edu.in) and a mobile number, and is protected by a password plus authenticator-app (TOTP) two-factor authentication where enabled.',
    ],
    bullets: [
      'You are responsible for keeping your credentials, authenticator secret and backup codes confidential, and for all activity under your account.',
      'Administrators are responsible for creating accounts with the correct roles, prompt deactivation of departed staff, and periodic review of access.',
      'Role-based access applies: administrators can manage workspace modules; staff access is limited to viewing final generated documents/outputs as permitted by the system.',
      'Repeated failed sign-in or code attempts temporarily lock the account. Sharing administrator credentials is prohibited.',
    ],
  },
  {
    title: '3. Your data and responsibilities',
    paragraphs: [
      'Student records, examination data, templates and generated documents you place in the workspace remain your institution\u2019s data. You are responsible for the lawful basis for processing that data, for accuracy of imported records, and for retaining official college formats.',
      'Download and securely store workspace backups before major changes. Restore operations replace workspace data with the contents of a backup file; account credentials are never included in backups.',
    ],
  },
  {
    title: '4. Privacy and security',
    paragraphs: ['We design the application to minimise exposure of personal data:'],
    bullets: [
      'Passwords are never stored in plaintext. They are stored as PBKDF2-HMAC-SHA512 verifiers (210,000 iterations), and recovery (backup) codes are stored only as SHA-512 hashes.',
      'Role-based permissions restrict each user to the screens and actions their role allows; two-factor authentication is required for every account.',
      'The audit log records identifiers and counts only — never student names, roll numbers, email addresses or phone numbers.',
      'Uploads are validated by extension and file content, macro-enabled files are rejected, and spreadsheet formula injection is sanitised on import and export.',
      'Account records can be stored centrally in the institution\u2019s managed database; transport encryption is provided by the hosting platform.',
    ],
  },
  {
    title: '5. Acceptable use',
    paragraphs: ['You agree not to:'],
    bullets: [
      'Access accounts, data or documents you are not authorised to access;',
      'Attempt to bypass authentication, authorisation, lockouts or audit logging;',
      'Upload malicious files, macros, or content that infringes applicable law or institutional policy;',
      'Use the application to process data for purposes unrelated to examination administration.',
    ],
  },
  {
    title: '6. Availability and backups',
    paragraphs: [
      'The application is provided on an "as is" and "as available" basis without warranties of any kind, express or implied. Examination periods are operationally critical: institutions should maintain current backups and printed copies of critical documents, and verify generated outputs before official use.',
    ],
  },
  {
    title: '7. Limitation of liability',
    paragraphs: [
      'To the maximum extent permitted by applicable law, the providers of this application are not liable for indirect, incidental, special or consequential damages arising from use of the application, including loss of data, missed examination deadlines, or errors in generated documents. Always proof-run seating plans and document packs before printing official copies.',
    ],
  },
  {
    title: '8. Suspension and termination',
    paragraphs: [
      'An institutional administrator may deactivate accounts at any time. Access may be suspended where use violates these Terms or institutional policy. Workspace data remains exportable by an administrator through the built-in backup feature until the workspace is reset by an administrator.',
    ],
  },
  {
    title: '9. Changes to these Terms',
    paragraphs: [
      'These Terms may be updated from time to time. Material changes will be reflected on this page with a revised "last updated" date. Continued use of the application after changes take effect constitutes acceptance of the updated Terms. Institutions should review this page periodically and adapt governing-law and contact details to their jurisdiction.',
    ],
  },
];

/**
 * Public Terms & Conditions page. Reachable without signing in, and linked
 * from the landing page, sign-in, registration and the workspace footer so
 * staff can review the terms before creating an account.
 */
export function TermsPage() {
  useDocumentTitle('Terms & Conditions');
  const institutionName = useSettingsStore(state =>
    institutionDisplayName(state.settings.institutionName)
  );

  return (
    <div className="h-full overflow-y-auto bg-[#fbf8f2] text-slate-700">
      <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center gap-3 px-4 sm:px-6">
          <Link
            to="/welcome"
            aria-label="ECF Flow home"
            className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
          >
            <InstitutionLogo size="sm" decorative />
            <span className="min-w-0">
              <span className="block text-sm font-bold tracking-tight text-slate-900">
                ECF Flow
              </span>
              <span className="hidden truncate text-[10px] uppercase tracking-[0.14em] text-slate-500 sm:block">
                Terms &amp; Conditions
              </span>
            </span>
          </Link>
          <Link
            to="/welcome"
            className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white/80 px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to overview
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-50 text-primary-700 ring-1 ring-inset ring-primary-200">
            <FileText className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
              Terms &amp; Conditions
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {institutionName} · Last updated: {LAST_UPDATED}
            </p>
          </div>
        </div>

        <div className="mt-10 space-y-10">
          {SECTIONS.map(section => (
            <section key={section.title} aria-labelledby={`terms-${section.title}`}>
              <h2
                id={`terms-${section.title}`}
                className="text-base font-semibold tracking-tight text-slate-900"
              >
                {section.title}
              </h2>
              <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-600">
                {section.paragraphs.map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
                {section.bullets && (
                  <ul className="list-disc space-y-1.5 pl-5 marker:text-primary-500">
                    {section.bullets.map(bullet => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ))}

          <section aria-labelledby="terms-contact">
            <h2
              id="terms-contact"
              className="text-base font-semibold tracking-tight text-slate-900"
            >
              10. Contact
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              Questions about these Terms should be directed to your institution&apos;s examination
              administration.
            </p>
          </section>
        </div>

        <footer className="mt-14 border-t border-slate-200 pt-6 text-xs text-slate-500">
          <p>
            © {new Date().getFullYear()} ECF · {institutionName}. Built for college examination
            cells.
          </p>
        </footer>
      </main>
    </div>
  );
}
