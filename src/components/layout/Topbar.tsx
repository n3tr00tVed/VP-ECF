import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, LogOut, Mail, Menu, PanelLeftClose, UserCircle } from 'lucide-react';
import { ExamSelector } from './ExamSelector';
import { useUIStore } from '@/stores/useUIStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { institutionDisplayName } from '@/utils/institution';
import { initials } from '@/utils/format';
import { cn } from '@/utils/cn';

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrator',
  staff: 'Staff',
  // legacy
  exam_coordinator: 'Staff',
  invigilator: 'Staff',
  viewer: 'Staff',
};

const dropdownVariants = {
  hidden: { opacity: 0, y: -8, scale: 0.98 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { type: 'spring', stiffness: 400, damping: 30 },
  },
  exit: { opacity: 0, y: -8, scale: 0.98, transition: { duration: 0.15 } },
} as const;

export function Topbar() {
  const navigate = useNavigate();
  const toggleSidebar = useUIStore(state => state.toggleSidebar);
  const openMobileNav = useUIStore(state => state.openMobileNav);
  const user = useAuthStore(state => state.user);
  const logout = useAuthStore(state => state.logout);
  const institutionName = useSettingsStore(state =>
    institutionDisplayName(state.settings.institutionName)
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <header className="no-print sticky top-0 z-30 flex h-20 w-full shrink-0 items-center gap-2 border-b border-emerald-900/20 bg-gradient-to-r from-emerald-700 via-teal-600 to-cyan-700 px-3 text-white shadow-lg sm:gap-3 sm:px-5">
      {/* Phones get an explicit drawer; larger screens collapse the rail. */}
      <motion.button
        type="button"
        onClick={openMobileNav}
        aria-label="Open navigation menu"
        className="rounded-lg p-2.5 text-white/90 hover:bg-white/10 hover:text-white md:hidden"
        whileTap={{ scale: 0.9, transition: { duration: 0.1 } }}
      >
        <Menu className="h-5 w-5" />
      </motion.button>
      <motion.button
        type="button"
        onClick={toggleSidebar}
        aria-label="Collapse or expand navigation"
        className="hidden rounded-lg p-2.5 text-white/90 hover:bg-white/10 hover:text-white md:inline-flex"
        whileTap={{ scale: 0.9, transition: { duration: 0.1 } }}
      >
        <PanelLeftClose className="h-5 w-5" />
      </motion.button>

      <Link
        to="/"
        aria-label="Go to dashboard"
        className="flex min-w-0 flex-1 items-center rounded-md px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        <span className="truncate text-sm font-bold uppercase tracking-[0.14em] text-white/95 sm:text-base">
          {institutionName} <span className="text-emerald-100/90">· Exam Cell</span>
        </span>
      </Link>

      <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
        <ExamSelector />

        <div className="relative" ref={menuRef}>
          <motion.button
            type="button"
            onClick={() => setMenuOpen(value => !value)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Open account menu"
            className="flex items-center gap-2.5 rounded-xl border border-white/30 bg-white/95 px-2.5 py-2 text-slate-800 shadow-md backdrop-blur-sm transition-colors hover:bg-white sm:px-3"
            whileTap={{ scale: 0.98, transition: { duration: 0.1 } }}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-emerald-600 to-teal-600 text-sm font-bold text-white shadow-sm">
              {user ? initials(user.displayName) : <UserCircle className="h-4 w-4" />}
            </span>
            <span className="hidden text-left sm:block">
              <span className="block text-sm font-semibold text-slate-900">
                {user?.displayName ?? 'Account'}
              </span>
              <span className="block text-xs text-slate-500">
                {ROLE_LABELS[user?.role ?? 'viewer']}
              </span>
            </span>
            <ChevronDown className="hidden h-3.5 w-3.5 text-slate-400 sm:block" aria-hidden="true" />
          </motion.button>

          <AnimatePresence>
            {menuOpen && (
              <motion.div
                role="menu"
                className={cn(
                  'absolute right-0 z-40 mt-2 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-emerald-200/80 bg-white py-1.5 shadow-xl'
                )}
                variants={dropdownVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                <div className="border-b border-emerald-100 bg-emerald-50/50 px-3.5 py-2.5">
                  {user?.email ? (
                    <a
                      href={`mailto:${user.email}`}
                      className="flex items-center gap-2 truncate text-xs font-medium text-[#009846] hover:underline"
                    >
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{user.email}</span>
                    </a>
                  ) : (
                    <p className="truncate text-xs text-slate-500">No email</p>
                  )}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    logout();
                    navigate('/welcome', { replace: true });
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign out
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
}
