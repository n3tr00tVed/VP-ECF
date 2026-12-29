import { Link, NavLink, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  DoorOpen,
  FileQuestion,
  FileStack,
  GraduationCap,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { InstitutionLogo } from '@/components/branding/InstitutionLogo';
import { cn } from '@/utils/cn';
import { useUIStore } from '@/stores/useUIStore';
import { useAuthStore } from '@/stores/useAuthStore';
import type { Permission } from '@/services/security/auth';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  permission?: Permission;
}

const PRIMARY: NavItem[] = [
  { to: '/gate-copy', label: 'Seating Chart/Gate Copy', icon: <ShieldCheck className="h-5 w-5" />, permission: 'documents.generate' },
  { to: '/door-copy', label: 'Door Copy', icon: <DoorOpen className="h-5 w-5" />, permission: 'documents.generate' },
  { to: '/attendance', label: 'Attendance Sheet', icon: <CalendarCheck className="h-5 w-5" />, permission: 'documents.generate' },
  { to: '/supervision', label: 'Supervision', icon: <ClipboardList className="h-5 w-5" />, permission: 'supervision.manage' },
  { to: '/timetable', label: 'Timetable', icon: <CalendarDays className="h-5 w-5" />, permission: 'exams.manage' },
];

const MANAGEMENT: NavItem[] = [
  { to: '/examinations', label: 'Examinations', icon: <GraduationCap className="h-5 w-5" />, permission: 'exams.manage' },
  { to: '/rooms', label: 'Blocks & Rooms', icon: <LayoutDashboard className="h-5 w-5" />, permission: 'rooms.manage' },
  { to: '/students', label: 'Students', icon: <Users className="h-5 w-5" />, permission: 'students.manage' },
  { to: '/q-bank', label: 'Q-Bank', icon: <FileQuestion className="h-5 w-5" />, permission: 'qbank.manage' },
  { to: '/documents', label: 'Documents', icon: <FileStack className="h-5 w-5" />, permission: 'documents.view' },
  { to: '/templates', label: 'Templates', icon: <LayoutTemplate className="h-5 w-5" />, permission: 'templates.manage' },
  { to: '/settings', label: 'Settings', icon: <Settings className="h-5 w-5" />, permission: 'settings.manage' },
];

function NavItemLink({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  return (
    <motion.nav whileHover={!collapsed ? { x: 4 } : undefined} whileTap={{ scale: 0.98 }}>
      <NavLink
        to={item.to}
        title={collapsed ? item.label : undefined}
        aria-label={item.label}
        onClick={onNavigate}
        className={({ isActive }) =>
          cn(
            /*
             * transition-all smooths the px-3 → px-2 tightening that happens
             * when the rail collapses; the rail width itself is animated by
             * framer-motion (see Sidebar), never by CSS.
             */
            'flex items-center rounded-xl px-3.5 py-3 text-[15px] font-semibold transition-all duration-[320ms]',
            isActive
              ? 'bg-primary-50 text-primary-800 ring-1 ring-inset ring-primary-200/70'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
            collapsed && 'justify-center px-2'
          )
        }
      >
        <span aria-hidden="true">{item.icon}</span>
        {/*
         * Always mounted; collapsing animates width + left margin + opacity
         * together so the icon glides to centre with no unmount snap.
         */}
        <motion.span
          className="overflow-hidden whitespace-nowrap"
          initial={false}
          animate={
            collapsed
              ? { opacity: 0, width: 0, marginLeft: 0, x: -6 }
              : { opacity: 1, width: 'auto', marginLeft: 12, x: 0 }
          }
          transition={{ duration: 0.2, ease: 'easeOut' }}
          aria-hidden={collapsed}
        >
          {item.label}
        </motion.span>
      </NavLink>
    </motion.nav>
  );
}

function NavGroup({
  title,
  items,
  collapsed,
  onNavigate,
}: {
  title?: string;
  items: NavItem[];
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  return (
    <div className="space-y-1">
      <AnimatePresence initial={false}>
        {title && !collapsed && (
          <motion.p
            key={title}
            /*
             * Height animates to zero but the vertical padding would leave a
             * gap, so the paddings animate together with it (overflow hidden
             * keeps the text clipped mid-flight).
             */
            className="overflow-hidden px-3 text-xs font-bold uppercase tracking-[0.16em] text-slate-500"
            initial={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
            animate={{ opacity: 1, height: 'auto', paddingTop: 16, paddingBottom: 4 }}
            exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
          >
            {title}
          </motion.p>
        )}
      </AnimatePresence>
      {items.map((item, index) => (
        <motion.div
          key={item.to}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.2, delay: index * 0.05 }}
        >
          <NavItemLink item={item} collapsed={collapsed} onNavigate={onNavigate} />
        </motion.div>
      ))}
    </div>
  );
}

export function Sidebar({
  onNavigate,
  forceExpanded = false,
}: {
  /** Close the mobile drawer after a navigation. */
  onNavigate?: () => void;
  /** Always show labels (the drawer must never open in rail mode). */
  forceExpanded?: boolean;
}) {
  const storedCollapsed = useUIStore(state => state.sidebarCollapsed);
  const collapsed = forceExpanded ? false : storedCollapsed;
  const logout = useAuthStore(state => state.logout);
  const can = useAuthStore(state => state.can);
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    onNavigate?.();
    navigate('/welcome', { replace: true });
  }

  const visiblePrimary = PRIMARY.filter((item) => !item.permission || can(item.permission));
  const visibleManagement = MANAGEMENT.filter((item) => !item.permission || can(item.permission));

  return (
    <motion.nav
      aria-label="Main navigation"
      className="app-sidebar flex h-full shrink-0 flex-col overflow-hidden border-r border-slate-200/80 shadow-sm"
      initial={false}
      animate={{ width: forceExpanded ? '100%' : collapsed ? '4.5rem' : '16.5rem' }}
      /*
       * One owner for the width animation — a tween on the iOS-drawer curve
       * (a crisp start, a gentle stop). Framer drives the rail; the CSS
       * transition that used to fight it here is gone.
       */
      transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}
    >
      {/* Logo-only rail. Clicking it always returns to the dashboard. */}
      <div className="flex h-20 w-full shrink-0 items-center justify-center border-b border-slate-200/80 px-2">
        <Link
          to="/"
          onClick={onNavigate}
          aria-label="Go to dashboard"
          title="Go to dashboard"
          className="rounded-xl bg-transparent p-1 transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white"
        >
          <InstitutionLogo size="sm" />
        </Link>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto px-2 py-3">
        <NavGroup
          items={[{ to: '/', label: 'Dashboard', icon: <LayoutDashboard className="h-5 w-5" /> }]}
          collapsed={collapsed}
          onNavigate={onNavigate}
        />
        {visiblePrimary.length > 0 && <NavGroup title="Exam day" items={visiblePrimary} collapsed={collapsed} onNavigate={onNavigate} />}
        {visibleManagement.length > 0 && <NavGroup
          title="Management"
          items={visibleManagement}
          collapsed={collapsed}
          onNavigate={onNavigate}
        />}
      </div>

      <div className="border-t border-slate-200/80 p-2">
        <button
          type="button"
          onClick={handleLogout}
          title={collapsed ? 'Sign out' : undefined}
          aria-label="Sign out"
          className={cn(
            'flex w-full items-center rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 transition-all duration-200 hover:bg-red-50 hover:text-red-700',
            collapsed && 'justify-center px-2'
          )}
        >
          <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
          {!collapsed && <span className="ml-3 text-[15px] font-semibold">Sign out</span>}
        </button>
      </div>
    </motion.nav>
  );
}
