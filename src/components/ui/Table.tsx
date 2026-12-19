import { motion } from 'framer-motion';
import { useMemo, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/utils/cn';
import type { TableColumn } from '@/types';
import { Button } from './Button';
import { EmptyState, Spinner } from './Feedback';

const rowVariants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.25 } },
  hover: { backgroundColor: 'rgb(241 245 249)', transition: { duration: 0.15 } },
  tap: { backgroundColor: 'rgb(226 232 240)', transition: { duration: 0.1 } },
} as const;

export interface DataTableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  onRowClick?: (row: T) => void;
  sort?: { field: string; direction: 'asc' | 'desc' } | null;
  onSortChange?: (field: string) => void;
  dense?: boolean;
  caption?: string;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  emptyTitle = 'Nothing to show',
  emptyDescription,
  emptyAction,
  onRowClick,
  sort,
  onSortChange,
  dense = false,
  caption,
}: DataTableProps<T>) {
  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Spinner />
      </div>
    );
  }

  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />;
  }

  const cellPad = dense ? 'px-3 py-1.5' : 'px-3 py-2.5';

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <motion.tr
            className="border-b border-slate-200 bg-slate-50 text-left"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            {columns.map(column => {
              const isSorted = sort?.field === column.key;
              const ariaSort = isSorted
                ? sort?.direction === 'asc'
                  ? 'ascending'
                  : 'descending'
                : 'none';
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={column.sortable ? ariaSort : undefined}
                  style={column.width ? { width: column.width } : undefined}
                  className={cn(
                    'whitespace-nowrap px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500',
                    column.align === 'right' && 'text-right',
                    column.align === 'center' && 'text-center'
                  )}
                >
                  {column.sortable && onSortChange ? (
                    <motion.button
                      type="button"
                      onClick={() => onSortChange(column.key)}
                      className="inline-flex items-center gap-1 hover:text-slate-800"
                      aria-label={`Sort by ${column.header}`}
                      whileHover={{ scale: 1.05, transition: { duration: 0.15 } }}
                      whileTap={{ scale: 0.95, transition: { duration: 0.1 } }}
                    >
                      {column.header}
                      {isSorted &&
                        (sort?.direction === 'asc' ? (
                          <ArrowUp className="h-3 w-3" />
                        ) : (
                          <ArrowDown className="h-3 w-3" />
                        ))}
                    </motion.button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </motion.tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <motion.tr
              key={rowKey(row)}
              variants={rowVariants}
              initial="initial"
              animate="animate"
              whileHover={
                onRowClick
                  ? undefined
                  : { backgroundColor: 'rgb(241 245 249)', transition: { duration: 0.15 } }
              }
              whileTap={
                onRowClick
                  ? undefined
                  : { backgroundColor: 'rgb(226 232 240)', transition: { duration: 0.1 } }
              }
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              style={{ transitionDelay: `${Math.min(index * 0.03, 0.2)}s` }}
              className={cn(
                'border-b border-slate-100 last:border-0',
                onRowClick && 'cursor-pointer'
              )}
            >
              {columns.map(column => {
                const value = (row as Record<string, unknown>)[column.key];
                return (
                  <td
                    key={column.key}
                    className={cn(
                      cellPad,
                      'align-top text-slate-700',
                      column.align === 'right' && 'text-right',
                      column.align === 'center' && 'text-center'
                    )}
                  >
                    {column.render ? column.render(value, row) : ((value as ReactNode) ?? '—')}
                  </td>
                );
              })}
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
}: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const pages = useMemo(() => {
    const list: number[] = [];
    const from = Math.max(1, page - 2);
    const to = Math.min(pageCount, from + 4);
    for (let p = from; p <= to; p++) list.push(p);
    return list;
  }, [page, pageCount]);

  return (
    <motion.div
      className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs text-slate-600"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: 0.2 }}
    >
      <p>
        Showing <span className="font-medium">{start}</span>–
        <span className="font-medium">{end}</span> of <span className="font-medium">{total}</span>
      </p>
      <div className="flex items-center gap-2">
        {onPageSizeChange && (
          <label className="flex items-center gap-1">
            <span className="sr-only">Rows per page</span>
            <select
              className="rounded border border-slate-300 bg-white px-1.5 py-1"
              value={pageSize}
              onChange={event => onPageSizeChange(Number(event.target.value))}
              aria-label="Rows per page"
            >
              {[10, 25, 50, 100].map(size => (
                <option key={size} value={size}>
                  {size} / page
                </option>
              ))}
            </select>
          </label>
        )}
        <Button
          variant="outline"
          size="sm"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          icon={<ChevronLeft className="h-3.5 w-3.5" />}
        />
        {pages.map((p: number) => (
          <motion.button
            key={p}
            type="button"
            onClick={() => onPageChange(p)}
            aria-current={p === page ? 'page' : undefined}
            className={cn(
              'h-8 min-w-8 rounded border px-2',
              p === page
                ? 'border-primary-500 bg-primary-50 text-primary-700'
                : 'border-slate-300 hover:bg-slate-50'
            )}
            whileHover={p !== page ? { scale: 1.05, transition: { duration: 0.15 } } : undefined}
            whileTap={p !== page ? { scale: 0.95, transition: { duration: 0.1 } } : undefined}
          >
            {p}
          </motion.button>
        ))}
        <Button
          variant="outline"
          size="sm"
          aria-label="Next page"
          disabled={page >= pageCount}
          onClick={() => onPageChange(page + 1)}
          icon={<ChevronRight className="h-3.5 w-3.5" />}
        />
      </div>
    </motion.div>
  );
}
