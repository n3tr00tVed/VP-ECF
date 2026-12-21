import { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { AppFooter } from './AppFooter';
import { Toaster } from '@/components/ui/Toaster';
import { LoadingBlock } from '@/components/ui/Feedback';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { useUIStore } from '@/stores/useUIStore';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { pageTitleFor } from '@/app/pageTitles';

const pageVariants = {
  initial: { opacity: 0, y: 10, filter: 'blur(2px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const } },
  exit: { opacity: 0, y: -8, filter: 'blur(2px)', transition: { duration: 0.2, ease: [0.4, 0, 1, 1] as const } },
};

const drawerVariants = {
  hidden: { x: '-100%' },
  visible: { x: 0, transition: { type: 'tween', duration: 0.28, ease: [0.32, 0.72, 0, 1] } },
  exit: { x: '-100%', transition: { duration: 0.2 } },
} as const;

/**
 * AppShell provides the persistent layout: sidebar + topbar + main content area.
 *
 * On phones the sidebar becomes an off-canvas drawer behind a backdrop (an
 * explicit mobile menu, rather than a hamburger that silently did nothing),
 * while tablets and desktops keep the collapsible rail.
 */
export function AppShell() {
  const location = useLocation();
  const [isLoaded, setIsLoaded] = useState(false);
  const mobileNavOpen = useUIStore(state => state.mobileNavOpen);
  const closeMobileNav = useUIStore(state => state.closeMobileNav);

  useDocumentTitle(pageTitleFor(location.pathname));

  // Track initial load to avoid transition on first paint
  useEffect(() => {
    const timer = setTimeout(() => setIsLoaded(true), 0);
    return () => clearTimeout(timer);
  }, []);

  // A route change always dismisses the drawer.
  useEffect(() => {
    closeMobileNav();
  }, [location.pathname, closeMobileNav]);

  // Lock background scrolling and close on Escape while the drawer is open.
  useEffect(() => {
    if (!mobileNavOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMobileNav();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileNavOpen, closeMobileNav]);

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden">
      <div className="no-print hidden h-full md:block">
        <Sidebar />
      </div>

      <AnimatePresence>
        {mobileNavOpen && (
          <motion.div
            className="no-print fixed inset-0 z-50 md:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            role="dialog"
            aria-modal="true"
            aria-label="Main navigation"
          >
            <button
              type="button"
              aria-label="Close navigation"
              className="absolute inset-0 h-full w-full cursor-default bg-slate-900/50 backdrop-blur-sm"
              onClick={closeMobileNav}
            />
            <motion.div
              className="app-sidebar absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col shadow-2xl"
              variants={drawerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <button
                type="button"
                onClick={closeMobileNav}
                aria-label="Close navigation"
                className="absolute right-2 top-4 z-10 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
              >
                <X className="h-4 w-4" />
              </button>
              <Sidebar forceExpanded onNavigate={closeMobileNav} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="app-canvas flex-1 overflow-y-auto overflow-x-hidden px-4 py-6 sm:px-6 sm:py-7 lg:px-9">
          <ErrorBoundary>
            <Suspense fallback={<LoadingBlock />}>
              <AnimatePresence mode="wait">
                <motion.div
                  key={location.pathname}
                  variants={pageVariants}
                  initial={isLoaded ? 'initial' : 'animate'}
                  animate="animate"
                  exit="exit"
                  className="mx-auto w-full max-w-7xl"
                >
                  <Outlet />
                  <AppFooter />
                </motion.div>
              </AnimatePresence>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <Toaster />
    </div>
  );
}
