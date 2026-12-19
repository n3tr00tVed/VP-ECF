import { create } from 'zustand';
import { newId } from '@/utils/id';
import type { ToastMessage } from '@/types';

interface UIState {
  sidebarCollapsed: boolean;
  /** Off-canvas navigation drawer, used below the `md` breakpoint. */
  mobileNavOpen: boolean;
  toasts: ToastMessage[];
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  openMobileNav: () => void;
  closeMobileNav: () => void;
  toggleMobileNav: () => void;
  notify: (toast: Omit<ToastMessage, 'id'>) => string;
  dismissToast: (id: string) => void;
}

export const useUIStore = create<UIState>((set) => ({
  sidebarCollapsed: false,
  mobileNavOpen: false,
  toasts: [],
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  openMobileNav: () => set({ mobileNavOpen: true }),
  closeMobileNav: () => set({ mobileNavOpen: false }),
  toggleMobileNav: () => set((state) => ({ mobileNavOpen: !state.mobileNavOpen })),
  notify: (toast) => {
    const id = newId();
    set((state) => ({ toasts: [...state.toasts, { duration: 5000, ...toast, id }] }));
    return id;
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));

/** Convenience helpers so feature code does not need to build toast objects. */
export const notify = {
  success: (title: string, message?: string) => useUIStore.getState().notify({ type: 'success', title, message }),
  error: (title: string, message?: string) => useUIStore.getState().notify({ type: 'error', title, message, duration: 8000 }),
  warning: (title: string, message?: string) => useUIStore.getState().notify({ type: 'warning', title, message }),
  info: (title: string, message?: string) => useUIStore.getState().notify({ type: 'info', title, message }),
};
