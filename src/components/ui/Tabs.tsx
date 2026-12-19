import { motion, AnimatePresence } from 'framer-motion';
import { type ReactNode } from 'react';
import { cn } from '@/utils/cn';

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
  disabled?: boolean;
}

const tabButtonVariants = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.2 } },
} as const;

const indicatorVariants = {
  hidden: { opacity: 0, scaleX: 0 },
  visible: { opacity: 1, scaleX: 1, transition: { type: 'spring', stiffness: 500, damping: 30 } },
} as const;

export function Tabs({
  items,
  active,
  onChange,
  className,
}: {
  items: Omit<TabItem, 'content'>[];
  active: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <div className={cn('relative border-b border-slate-200', className)}>
      <div role="tablist" aria-label="Sections" className="flex flex-wrap gap-1">
        {items.map(item => {
          const selected = item.id === active;
          return (
            <motion.button
              key={item.id}
              role="tab"
              type="button"
              id={`tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`panel-${item.id}`}
              disabled={item.disabled}
              onClick={() => onChange(item.id)}
              className={cn(
                '-mb-px relative rounded-t-md border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                selected
                  ? 'border-primary-600 text-primary-700'
                  : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700',
                item.disabled && 'cursor-not-allowed opacity-50'
              )}
              initial="initial"
              animate="animate"
              variants={tabButtonVariants}
              whileHover={
                !item.disabled && !selected ? { y: -2, transition: { duration: 0.15 } } : undefined
              }
              whileTap={
                !item.disabled && !selected
                  ? { scale: 0.98, transition: { duration: 0.1 } }
                  : undefined
              }
            >
              {item.label}
              <motion.span
                className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary-600"
                variants={indicatorVariants}
                initial={selected ? 'visible' : 'hidden'}
                animate={selected ? 'visible' : 'hidden'}
              />
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

const panelVariants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.2 } },
} as const;

export function TabPanel({
  id,
  active,
  children,
}: {
  id: string;
  active: string;
  children: ReactNode;
}) {
  return (
    <AnimatePresence mode="wait">
      {id === active && (
        <motion.div
          role="tabpanel"
          id={`panel-${id}`}
          aria-labelledby={`tab-${id}`}
          key={id}
          className="pt-4"
          variants={panelVariants}
          initial="initial"
          animate="animate"
          exit="exit"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
