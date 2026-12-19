import { motion } from 'framer-motion';
import { type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '@/utils/cn';
import { Button } from './Button';

const spinnerVariants = {
  hidden: { opacity: 0, scale: 0.8 },
  visible: { opacity: 1, scale: 1 },
} as const;

export function Spinner({ className }: { className?: string }) {
  return (
    <motion.span
      role="status"
      aria-label="Loading"
      variants={spinnerVariants}
      initial="hidden"
      animate="visible"
      className={cn(
        'inline-block h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-primary-600',
        className
      )}
    />
  );
}

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <motion.div
      className="flex items-center justify-center gap-3 py-12 text-sm text-slate-500"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <Spinner />
      <span>{label}</span>
    </motion.div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <motion.div
      className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
    >
      {icon && <div className="text-slate-400">{icon}</div>}
      <div>
        <p className="text-sm font-semibold text-slate-700">{title}</p>
        {description && (
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">{description}</p>
        )}
      </div>
      {action}
    </motion.div>
  );
}

export type AlertTone = 'info' | 'success' | 'warning' | 'error';

const ALERT_STYLES: Record<AlertTone, { wrap: string; icon: ReactNode }> = {
  info: { wrap: 'border-sky-200 bg-sky-50 text-sky-800', icon: <Info className="h-4 w-4" /> },
  success: {
    wrap: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    icon: <CheckCircle2 className="h-4 w-4" />,
  },
  warning: {
    wrap: 'border-amber-200 bg-amber-50 text-amber-800',
    icon: <AlertTriangle className="h-4 w-4" />,
  },
  error: { wrap: 'border-red-200 bg-red-50 text-red-800', icon: <XCircle className="h-4 w-4" /> },
};

const alertVariants = {
  hidden: { opacity: 0, y: -8, scale: 0.98 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { type: 'spring', stiffness: 400, damping: 30 },
  },
  exit: { opacity: 0, y: -8, scale: 0.98, transition: { duration: 0.15 } },
} as const;

export function Alert({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const style = ALERT_STYLES[tone];
  return (
    <motion.div
      variants={alertVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-sm', style.wrap)}
      role="status"
    >
      <span className="mt-0.5 shrink-0">{style.icon}</span>
      <div className="flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5', 'text-xs opacity-90')}>{children}</div>}
      </div>
      {action}
    </motion.div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <motion.div
      className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <p className="font-medium">Something went wrong</p>
      <p className="mt-1 text-xs">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </motion.div>
  );
}
