import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { RequireAuth } from '@/components/layout/RequireAuth';
import { RequirePermission } from '@/components/layout/RequirePermission';
import { LoginPage } from '@/pages/auth/LoginPage';
import { RegisterPage } from '@/pages/auth/RegisterPage';
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage';
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage';
import { LandingPage } from '@/pages/landing/LandingPage';
import { TermsPage } from '@/pages/legal/TermsPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { LoadingBlock } from '@/components/ui/Feedback';

function withSuspense(element: JSX.Element) {
  return <Suspense fallback={<LoadingBlock />}>{element}</Suspense>;
}

/**
 * Application routes.
 *
 * Every workspace screen is code-split with `React.lazy`. This keeps the initial
 * download to the shell plus the UI kit; the document and Excel engines (the
 * heaviest dependencies) are only fetched when a screen that needs them is
 * opened. `AppShell` owns the `Suspense` boundary so the sidebar and top bar
 * stay on screen while a page chunk loads.
 *
 * Authorisation: workspace routes sit behind `RequireAuth`; management areas
 * additionally sit behind `RequirePermission` so navigation itself is gated,
 * not merely the buttons inside the page.
 */
const DashboardPage = lazy(() =>
  import('@/pages/dashboard/DashboardPage').then(module => ({ default: module.DashboardPage }))
);
const StudentsPage = lazy(() =>
  import('@/pages/students/StudentsPage').then(module => ({ default: module.StudentsPage }))
);
const QBankPage = lazy(() =>
  import('@/pages/qbank/QBankPage').then(module => ({ default: module.QBankPage }))
);
const ExaminationsPage = lazy(() =>
  import('@/pages/examinations/ExaminationsPage').then(module => ({
    default: module.ExaminationsPage,
  }))
);
const RoomsPage = lazy(() =>
  import('@/pages/rooms/RoomsPage').then(module => ({ default: module.RoomsPage }))
);
const SeatingChartPage = lazy(() =>
  import('@/pages/seating/SeatingChartPage').then(module => ({ default: module.SeatingChartPage }))
);
const SupervisionPage = lazy(() =>
  import('@/pages/supervision/SupervisionPage').then(module => ({
    default: module.SupervisionPage,
  }))
);
const GateCopyPage = lazy(() =>
  import('@/pages/documents/GateCopyPage').then(module => ({ default: module.GateCopyPage }))
);
const DoorCopyPage = lazy(() =>
  import('@/pages/documents/DoorCopyPage').then(module => ({ default: module.DoorCopyPage }))
);
const AttendanceSheetPage = lazy(() =>
  import('@/pages/documents/AttendanceSheetPage').then(module => ({
    default: module.AttendanceSheetPage,
  }))
);
const DocumentsPage = lazy(() =>
  import('@/pages/documents/DocumentsPage').then(module => ({ default: module.DocumentsPage }))
);
const TemplatesPage = lazy(() =>
  import('@/pages/templates/TemplatesPage').then(module => ({ default: module.TemplatesPage }))
);
const SettingsPage = lazy(() =>
  import('@/pages/settings/SettingsPage').then(module => ({ default: module.SettingsPage }))
);
const VerifyOtpPage = lazy(() =>
  import('@/pages/auth/VerifyOtpPage').then(module => ({ default: module.VerifyOtpPage }))
);
const EnrollTotpPage = lazy(() =>
  import('@/pages/auth/EnrollTotpPage').then(module => ({ default: module.EnrollTotpPage }))
);
const AuthCallbackPage = lazy(() =>
  import('@/pages/auth/AuthCallbackPage').then(module => ({ default: module.AuthCallbackPage }))
);

export const router = createBrowserRouter(
  [
    { path: '/welcome', element: <LandingPage /> },
    { path: '/terms', element: <TermsPage /> },
    // Institution setup (name/code/logo) now lives in the registration flow.
    { path: '/setup', element: <Navigate to="/register" replace /> },
    { path: '/login', element: <LoginPage /> },
    { path: '/register', element: <RegisterPage /> },
    { path: '/forgot-password', element: <ForgotPasswordPage /> },
    { path: '/reset-password', element: <ResetPasswordPage /> },
    { path: '/verify-otp', element: withSuspense(<VerifyOtpPage />) },
    { path: '/enroll-2fa', element: withSuspense(<EnrollTotpPage />) },
    { path: '/auth/callback', element: withSuspense(<AuthCallbackPage />) },
    { path: '/404', element: <NotFoundPage /> },
    {
      path: '/',
      element: (
        <RequireAuth>
          <AppShell />
        </RequireAuth>
      ),
      children: [
        { index: true, element: <DashboardPage /> },
        {
          path: 'students',
          element: (
            <RequirePermission permission="students.manage">
              <StudentsPage />
            </RequirePermission>
          ),
        },
        {
          path: 'q-bank',
          element: (
            <RequirePermission permission="qbank.manage">
              <QBankPage />
            </RequirePermission>
          ),
        },
        {
          path: 'examinations',
          element: (
            <RequirePermission permission="exams.manage">
              <ExaminationsPage />
            </RequirePermission>
          ),
        },
        {
          path: 'rooms',
          element: (
            <RequirePermission permission="rooms.manage">
              <RoomsPage />
            </RequirePermission>
          ),
        },
        {
          path: 'seating',
          element: (
            <RequirePermission permission="seating.manage">
              <SeatingChartPage />
            </RequirePermission>
          ),
        },
        {
          path: 'supervision',
          element: (
            <RequirePermission permission="supervision.manage">
              <SupervisionPage />
            </RequirePermission>
          ),
        },
        {
          path: 'gate-copy',
          element: (
            <RequirePermission permission="documents.generate">
              <GateCopyPage />
            </RequirePermission>
          ),
        },
        {
          path: 'door-copy',
          element: (
            <RequirePermission permission="documents.generate">
              <DoorCopyPage />
            </RequirePermission>
          ),
        },
        {
          path: 'attendance',
          element: (
            <RequirePermission permission="documents.generate">
              <AttendanceSheetPage />
            </RequirePermission>
          ),
        },
        {
          path: 'documents',
          element: (
            <RequirePermission permission="documents.generate">
              <DocumentsPage />
            </RequirePermission>
          ),
        },
        {
          path: 'templates',
          element: (
            <RequirePermission permission="templates.manage">
              <TemplatesPage />
            </RequirePermission>
          ),
        },
        // Settings is restricted to users with settings.manage permission.
        { path: 'settings', element: (
          <RequirePermission permission="settings.manage">
            <SettingsPage />
          </RequirePermission>
        ) },
        { path: '*', element: <NotFoundPage /> },
      ],
    },
  ],
  {
    // Vite BASE_URL: '/' on root deployments, '/ECF_Exam-Cell-Flow/' on GitHub
    // Pages. Without this, sub-path deployments match no route (blank screen).
    basename: import.meta.env.BASE_URL.replace(/\/$/, '') || undefined,
  }
);
