import { useEffect, useRef, useState } from 'react';
import { ChevronDown, GraduationCap } from 'lucide-react';
import { useExamStore } from '@/stores/useExamStore';
import { formatDate } from '@/utils/format';
import { cn } from '@/utils/cn';

/**
 * Global examination selector. Every seating and document action operates in the
 * context of the examination chosen here; switching exams never mixes data.
 */
export function ExamSelector() {
  const { exams, selectedExamId, select, loading } = useExamStore();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = exams.find((exam) => exam.id === selectedExamId);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative min-w-0" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex max-w-[9.5rem] items-center gap-2 rounded-xl border border-white/90 bg-white px-2.5 py-2 text-left text-sm text-slate-800 shadow-sm transition-colors hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:max-w-none sm:min-w-[15rem] sm:px-3"
      >
        <GraduationCap className="h-4 w-4 shrink-0 text-[#009846]" aria-hidden="true" />
        <span className="flex-1 truncate">
          {selected ? (
            <>
              <span className="font-semibold text-slate-900">{selected.name}</span>
              <span className="ml-2 hidden text-xs text-slate-500 sm:inline">
                {formatDate(selected.date)} · {selected.session}
              </span>
            </>
          ) : (
            <span className="font-medium text-slate-600">{loading ? 'Loading examinations…' : 'No examination selected'}</span>
          )}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label="Select examination"
          className="absolute right-0 z-40 mt-2 max-h-80 w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border border-emerald-200/80 bg-white py-1.5 shadow-xl"
        >
          {exams.length === 0 && <li className="px-3.5 py-2.5 text-sm text-slate-500">No examinations yet.</li>}
          {exams.map((exam) => (
            <li key={exam.id}>
              <button
                type="button"
                role="option"
                aria-selected={exam.id === selectedExamId}
                onClick={() => {
                  select(exam.id);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full flex-col items-start px-3.5 py-2 text-left text-sm transition-colors hover:bg-emerald-50/70',
                  exam.id === selectedExamId && 'bg-emerald-50 text-[#009846]'
                )}
              >
                <span className="font-medium text-slate-800">{exam.name}</span>
                <span className="text-xs text-slate-500">
                  {exam.academicYear} · Sem {exam.semester} · {formatDate(exam.date)} · {exam.session}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
