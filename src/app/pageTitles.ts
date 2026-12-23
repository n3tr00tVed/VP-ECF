/**
 * Human-readable browser-tab titles for the authenticated workspace.
 *
 * Kept in one place so a route rename cannot leave a stale title behind.
 * Unknown paths fall back to "Not found"; the public landing page and auth
 * screens call `useDocumentTitle` directly.
 */
const EXACT_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/students': 'Students',
  '/q-bank': 'Question bank',
  '/examinations': 'Examinations',
  '/rooms': 'Blocks & rooms',
  '/supervision': 'Supervision',
  '/seating-setup': 'Seating setup',
  '/gate-copy': 'Gate copy',
  '/door-copy': 'Door copy',
  '/attendance': 'Attendance sheet',
  '/documents': 'Documents',
  '/templates': 'Templates',
  '/timetable': 'Timetable',
  '/settings': 'Settings',
};

export function pageTitleFor(pathname: string): string {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return EXACT_TITLES[normalized] ?? 'Not found';
}
