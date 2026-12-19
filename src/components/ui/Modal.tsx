import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { cn } from '@/utils/cn';
import { Button } from './Button';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Prevent closing via backdrop / escape (e.g. while an operation runs). */
  dismissible?: boolean;
}

const SIZES = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
} as const;

/** Fade + scale variants for the modal backdrop and panel. */
const backdropVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.15 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
} as const;

const panelVariants = {
  hidden: { opacity: 0, scale: 0.95, y: 8 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { type: 'spring', stiffness: 400, damping: 30 },
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    y: 8,
    transition: { duration: 0.15 },
  },
} as const;

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // `onClose` is usually an inline arrow recreated on every render; keeping it
  // in a ref lets the effect below run only for genuine open/dismissible
  // changes. Otherwise every keystroke inside the form (page re-renders → new
  // `onClose` identity → effect re-runs → focus steal) would yank the caret out
  // of the field being typed into.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dismissible) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, dismissible]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 overflow-y-auto"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
        >
          {/* Full-viewport centering wrapper: carries the backdrop tint BEHIND
              the panel (in-flow children always paint above their parent's
              background — a separate absolute dim layer would otherwise paint
              over the panel and swallow its clicks), keeps tall dialogs
              reachable on short screens, and closes on outside clicks. */}
          <div
            className="flex min-h-full items-center justify-center bg-slate-900/50 p-4"
            onClick={event => {
              if (dismissible && event.target === event.currentTarget) onClose();
            }}
          >
            <motion.div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label={typeof title === 'string' ? title : undefined}
              tabIndex={-1}
              className={cn(
                'w-full rounded-2xl border border-slate-200/70 bg-white shadow-card-hover outline-none',
                SIZES[size]
              )}
              variants={panelVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
                <div>
                  <h2 className="text-base font-semibold text-slate-800">{title}</h2>
                  {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
                </div>
                {dismissible && (
                  <Button variant="ghost" size="icon" aria-label="Close dialog" onClick={onClose}>
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
              {children && <div className="max-h-[65vh] overflow-y-auto px-5 py-4">{children}</div>}
              {footer && (
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5">
                  {footer}
                </div>
              )}
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  loading = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      dismissible={!loading}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message && <div className="text-sm text-slate-600">{message}</div>}
      {children}
    </Modal>
  );
}
