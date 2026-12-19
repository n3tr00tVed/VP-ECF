/**
 * Question paper generation dialog — the college "QPaper Format.docx".
 *
 * Composes a paper from Q-Bank questions into section blocks exactly as the
 * college prints them:
 *
 *   Department Of COMPUTER ENGINEERING
 *   Class Test-2 (2026-27)
 *   Course: …        Max. Marks: 30
 *   Subject: …       Time: 1.5 Hour
 *   Q1) Attempt any Five of the following (2 mark each)   [10]
 *       a) <question text>                         2
 *
 * The default sections mirror the format (2-mark and 4-mark, attempt any five
 * of seven). Downloads: Word / PDF / Excel — all reproducing the same layout.
 */

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { buildQuestionPaper, paperMaxMarks, sectionInstruction, sectionTotalMarks } from '@/services/documents/questionPaper';
import { listQuestions } from '@/services/repositories/questions';
import { logAudit } from '@/services/audit';
import { downloadBlob, sanitizeFileName } from '@/utils/download';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { useAsync } from '@/hooks/useAsync';
import { useAuthStore } from '@/stores/useAuthStore';
import { cn } from '@/utils/cn';
import type { QuestionPaperSectionSpec, QuestionPaperSpec } from '@/types';

interface SectionDraft {
  /** Q-Bank ids in print order. */
  selected: string[];
  marksPerQuestion: number;
  attemptCount: number;
}

const FILE_EXTENSIONS = { docx: 'docx', pdf: 'pdf', xlsx: 'xlsx' } as const;
type PaperFormat = keyof typeof FILE_EXTENSIONS;

const FORMAT_BUTTONS: { format: PaperFormat; label: string; variant: 'primary' | 'secondary' }[] = [
  { format: 'docx', label: 'Word (.docx)', variant: 'primary' },
  { format: 'pdf', label: 'PDF', variant: 'secondary' },
  { format: 'xlsx', label: 'Excel (.xlsx)', variant: 'secondary' },
];

function defaultSection(marksPerQuestion: number): SectionDraft {
  return { selected: [], marksPerQuestion, attemptCount: 5 };
}

function letterFor(index: number): string {
  return String.fromCharCode(97 + index); // a, b, c …
}

export function QuestionPaperDialog({
  open,
  defaultSubject,
  onClose,
}: {
  open: boolean;
  defaultSubject: string;
  onClose: () => void;
}) {
  const userId = useAuthStore((state) => state.user?.id) ?? 'system';
  const [department, setDepartment] = useState('Computer Engineering');
  const [paperTitle, setPaperTitle] = useState('Class Test-1');
  const [course, setCourse] = useState('');
  const [subject, setSubject] = useState(defaultSubject);
  const [time, setTime] = useState('1.5 Hour');
  const [sections, setSections] = useState<SectionDraft[]>([defaultSection(2), defaultSection(4)]);
  const [busyFormat, setBusyFormat] = useState<PaperFormat | null>(null);
  const [error, setError] = useState<string>('');

  // The bank for the selected subject — sections pick questions from here.
  const bankAsync = useAsync(
    () => listQuestions(subject ? { subject } : {}, { page: 1, pageSize: 500 }),
    [subject, open]
  );
  const bank = useMemo(() => bankAsync.data?.rows ?? [], [bankAsync.data]);
  const bankById = useMemo(() => new Map(bank.map((item) => [item.id, item])), [bank]);

  const questionsFor = (marks: number): typeof bank =>
    bank.filter((item) => item.marks === marks);

  const updateSection = (index: number, patch: Partial<SectionDraft>): void => {
    setSections((current) => current.map((section, i) => (i === index ? { ...section, ...patch } : section)));
  };

  const addSection = (): void => {
    setSections((current) => [...current, defaultSection(2)]);
  };

  const removeSection = (index: number): void => {
    setSections((current) => current.filter((_, i) => i !== index));
  };

  const moveQuestion = (sectionIndex: number, from: number, to: number): void => {
    setSections((current) =>
      current.map((section, i) => {
        if (i !== sectionIndex) return section;
        if (to < 0 || to >= section.selected.length) return section;
        const next = [...section.selected];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved!);
        return { ...section, selected: next };
      })
    );
  };

  const spec = useMemo((): QuestionPaperSpec => {
    const sectionSpecs: QuestionPaperSectionSpec[] = sections.map((section) => ({
      instruction: '',
      marksPerQuestion: section.marksPerQuestion,
      attemptCount: section.attemptCount,
      options: section.selected
        .map((id) => bankById.get(id)?.questionText ?? '')
        .filter(Boolean),
    }));
    return {
      department: `Department Of ${department.trim() || '______'}`,
      paperTitle: paperTitle.trim(),
      course: course.trim(),
      subject: subject.trim(),
      time: time.trim(),
      sections: sectionSpecs,
    };
  }, [sections, department, paperTitle, course, subject, time, bankById]);

  const generate = async (format: PaperFormat): Promise<void> => {
    setError('');
    const missing = sections.find((section) => section.selected.length < section.attemptCount);
    if (!department.trim()) {
      setError('Department is required.');
      return;
    }
    if (!paperTitle.trim()) {
      setError('Paper title is required.');
      return;
    }
    if (missing) {
      setError(`Every section needs at least ${missing.attemptCount} question(s) selected.`);
      return;
    }
    setBusyFormat(format);
    try {
      const blob = await buildQuestionPaper(format, spec);
      const base = sanitizeFileName(`Question Paper ${subject || 'General'} ${paperTitle}`.trim());
      downloadBlob(blob, `${base}.${FILE_EXTENSIONS[format]}`);
      logAudit({
        userId,
        action: 'generate',
        entityType: 'question_paper',
        entityId: subject || 'question_bank',
        metadata: { format, sections: sections.length },
      });
      notify.success('Question paper generated', 'The download has started.');
      onClose();
    } catch (caught) {
      setError(toErrorMessage(caught));
    } finally {
      setBusyFormat(null);
    }
  };

  const totalMarks = paperMaxMarks(spec.sections);

  return (
    <Modal open={open} onClose={onClose} title="Generate question paper" size="lg">
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void generate('docx');
        }}
        data-testid="question-paper-form"
      >
        <p className="text-xs text-slate-500">
          Layout follows the college QPaper format: department line, Class Test title, Course / Max. Marks, Subject /
          Time, then section blocks <span className="font-medium">Q1) … a) … g)</span> with the attempt instruction.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Department"
            required
            hint="Printed as “Department Of …”"
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
          />
          <Input
            label="Paper title"
            required
            hint='e.g. "Class Test-2 (2026-27)"'
            value={paperTitle}
            onChange={(event) => setPaperTitle(event.target.value)}
          />
          <Input label="Course" value={course} onChange={(event) => setCourse(event.target.value)} />
          <Input
            label="Subject"
            hint="Defaults to the current subject filter"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
          <Input label="Time" hint='e.g. "1.5 Hour" or "09:30 AM to 11:00 AM"' value={time} onChange={(event) => setTime(event.target.value)} />
        </div>

        <div className="flex items-end justify-between">
          <p className="text-sm font-medium text-slate-700">
            Sections · total <span className="font-semibold">Max. Marks: {totalMarks}</span>
          </p>
          <Button type="button" size="sm" variant="secondary" onClick={addSection} icon={<Plus className="h-4 w-4" />}>
            Add section
          </Button>
        </div>

        <div className="space-y-4">
          {sections.map((section, sectionIndex) => {
            const available = questionsFor(section.marksPerQuestion);
            const selectedTexts = section.selected.map((id) => bankById.get(id));
            return (
              <div key={sectionIndex} className="rounded-lg border border-slate-200 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-800">
                    Q{sectionIndex + 1}) {sectionInstruction({ ...section, options: [] })}{' '}
                    <span className="text-slate-500">[{sectionTotalMarks({ ...section, options: [] })}]</span>
                  </p>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 text-xs text-slate-600">
                      Marks each
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={section.marksPerQuestion}
                        onChange={(event) => updateSection(sectionIndex, { marksPerQuestion: Math.max(1, Math.min(10, Number(event.target.value) || 1)) })}
                        className="w-14 rounded-md border border-slate-300 px-2 py-1 text-center text-xs"
                        aria-label={`Marks per question for section ${sectionIndex + 1}`}
                      />
                    </label>
                    <label className="flex items-center gap-1 text-xs text-slate-600">
                      Attempt any
                      <input
                        type="number"
                        min={1}
                        max={7}
                        value={section.attemptCount}
                        onChange={(event) => updateSection(sectionIndex, { attemptCount: Math.max(1, Math.min(7, Number(event.target.value) || 1)) })}
                        className="w-14 rounded-md border border-slate-300 px-2 py-1 text-center text-xs"
                        aria-label={`Attempt count for section ${sectionIndex + 1}`}
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => removeSection(sectionIndex)}
                      icon={<X className="h-4 w-4" />}
                      aria-label={`Remove section ${sectionIndex + 1}`}
                    >
                      Remove
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {/* Available questions from the bank */}
                  <div>
                    <p className="mb-1 text-xs font-medium text-slate-500">
                      Q-Bank questions with {section.marksPerQuestion} marks ({available.length})
                    </p>
                    <div className="max-h-40 space-y-1 overflow-y-auto rounded-md bg-slate-50 p-2">
                      {available.length === 0 && (
                        <p className="text-xs text-slate-500">No bank question has this many marks yet.</p>
                      )}
                      {available.map((item) => {
                        const chosen = section.selected.includes(item.id);
                        return (
                          <button
                            type="button"
                            key={item.id}
                            onClick={() =>
                              updateSection(sectionIndex, {
                                selected: chosen
                                  ? section.selected.filter((id) => id !== item.id)
                                  : [...section.selected, item.id],
                              })
                            }
                            aria-pressed={chosen}
                            className={cn(
                              'block w-full rounded px-2 py-1 text-left text-xs transition',
                              chosen ? 'bg-primary-100 text-slate-800' : 'hover:bg-slate-200'
                            )}
                          >
                            {chosen ? '✓ ' : ''}
                            {item.questionText}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Print order */}
                  <div>
                    <p className="mb-1 text-xs font-medium text-slate-500">
                      Print order ({selectedTexts.length} selected · {section.attemptCount} attempted)
                    </p>
                    <ol className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
                      {selectedTexts.map((item, idIndex) => (
                        <li key={item!.id} className="flex items-center gap-1 text-xs">
                          <span className="w-5 shrink-0 font-semibold text-slate-700">{letterFor(idIndex)})</span>
                          <span className="min-w-0 flex-1 truncate text-slate-700" title={item!.questionText}>
                            {item!.questionText}
                          </span>
                          <button
                            type="button"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-100"
                            onClick={() => moveQuestion(sectionIndex, idIndex, idIndex - 1)}
                            aria-label={`Move question ${idIndex + 1} up`}
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-100"
                            onClick={() => moveQuestion(sectionIndex, idIndex, idIndex + 1)}
                            aria-label={`Move question ${idIndex + 1} down`}
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-100"
                            onClick={() =>
                              updateSection(sectionIndex, {
                                selected: section.selected.filter((id) => id !== item!.id),
                              })
                            }
                            aria-label={`Remove question ${idIndex + 1}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </li>
                      ))}
                      {selectedTexts.length === 0 && (
                        <li className="text-xs text-slate-400">Pick questions from the left.</li>
                      )}
                    </ol>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {FORMAT_BUTTONS.map((button) => (
            <Button
              key={button.format}
              type="button"
              variant={button.variant}
              loading={busyFormat === button.format}
              disabled={busyFormat !== null}
              onClick={() => void generate(button.format)}
            >
              {button.label}
            </Button>
          ))}
        </div>
      </form>
    </Modal>
  );
}
