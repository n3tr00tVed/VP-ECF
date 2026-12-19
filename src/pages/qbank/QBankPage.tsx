/**
 * Q-Bank page.
 *
 * The master question bank: create, edit, filter and delete questions that
 * examination papers are composed from. Questions are workspace-global — an
 * exam paper selects from the bank, it never owns the records.
 *
 * Data access is delegated entirely to the question repository; every
 * create/update/delete emits a PII-free audit entry.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { FileQuestion, Pencil, Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/Feedback';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable, Pagination } from '@/components/ui/Table';
import type { QuestionBankDifficulty, QuestionBankItem, QuestionBankType, TableColumn } from '@/types';
import {
  countQuestions,
  createQuestion,
  deleteQuestion,
  listQuestionSubjects,
  listQuestions,
  updateQuestion,
  type QuestionDraft,
  type QuestionSortField,
} from '@/services/repositories/questions';
import { QuestionPaperDialog } from './QuestionPaperDialog';
import { logAudit } from '@/services/audit';
import { formatDate, formatNumber } from '@/utils/format';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { useAuthStore } from '@/stores/useAuthStore';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useUi';
import { cn } from '@/utils/cn';

interface SortState {
  field: QuestionSortField;
  direction: 'asc' | 'desc';
}

const TYPE_LABELS: Record<QuestionBankType, string> = {
  short: 'Short answer',
  long: 'Long answer',
  mcq: 'MCQ',
};

const DIFFICULTY_TONES = {
  easy: 'success',
  moderate: 'warning',
  hard: 'danger',
} as const;

/** Truncate long question text for the table; the full text stays in `title`. */
function preview(text: string, max = 90): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function QBankPage() {
  const userId = useAuthStore((state) => state.user?.id) ?? 'system';

  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 250);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<SortState>({ field: 'updatedAt', direction: 'desc' });

  const [formOpen, setFormOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  const [editing, setEditing] = useState<QuestionBankItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<QuestionBankItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const totalAsync = useAsync(() => countQuestions(), []);
  const subjectsAsync = useAsync(() => listQuestionSubjects(), []);
  const total = totalAsync.data ?? 0;
  const subjectCount = subjectsAsync.data?.length ?? 0;

  const questionsAsync = useAsync(
    () =>
      listQuestions(
        {
          subject: subjectFilter || undefined,
          type: (typeFilter || undefined) as QuestionBankType | undefined,
          difficulty: (difficultyFilter || undefined) as QuestionBankDifficulty | undefined,
          query: debouncedQuery || undefined,
        },
        { page, pageSize, sortField: sort.field, sortDirection: sort.direction }
      ),
    [subjectFilter, typeFilter, difficultyFilter, debouncedQuery, page, pageSize, sort.field, sort.direction]
  );

  const questions = questionsAsync.data?.rows ?? [];
  const filteredTotal = questionsAsync.data?.total ?? 0;

  // `reload` from useAsync is stable, so this callback never needs to change.
  const { reload: reloadTotal } = totalAsync;
  const { reload: reloadSubjects } = subjectsAsync;
  const { reload: reloadQuestions } = questionsAsync;
  const reloadAll = useCallback(() => {
    reloadTotal();
    reloadSubjects();
    reloadQuestions();
  }, [reloadTotal, reloadSubjects, reloadQuestions]);

  // Jump back to the first page whenever the result set changes shape.
  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, subjectFilter, typeFilter, difficultyFilter]);

  // Keep the current page in range after deletions shrink the result set.
  useEffect(() => {
    const pageCount = Math.max(1, Math.ceil(filteredTotal / pageSize));
    if (page > pageCount) setPage(pageCount);
  }, [filteredTotal, pageSize, page]);

  const subjectOptions = useMemo(
    () => (subjectsAsync.data ?? []).map((subject) => ({ value: subject, label: subject })),
    [subjectsAsync.data]
  );

  const openCreate = useCallback(() => {
    setEditing(null);
    setFormOpen(true);
  }, []);

  const openEdit = useCallback((question: QuestionBankItem) => {
    setEditing(question);
    setFormOpen(true);
  }, []);

  const handleSortChange = useCallback((field: string) => {
    setSort((current) =>
      current.field === field
        ? { field: field as QuestionSortField, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { field: field as QuestionSortField, direction: 'asc' }
    );
  }, []);

  const handleSubmit = useCallback(
    async (draft: QuestionDraft) => {
      setSaving(true);
      try {
        if (editing) {
          const updated = await updateQuestion(editing.id, draft);
          if (!updated) throw new Error('This question no longer exists.');
          await logAudit({ userId, action: 'update', entityType: 'question', entityId: editing.id });
          notify.success('Question updated', preview(draft.questionText, 40));
        } else {
          const created = await createQuestion(draft);
          await logAudit({ userId, action: 'create', entityType: 'question', entityId: created.id });
          notify.success('Question added', preview(draft.questionText, 40));
        }
        setFormOpen(false);
        setEditing(null);
        reloadAll();
      } catch (error) {
        notify.error('Could not save question', toErrorMessage(error));
      } finally {
        setSaving(false);
      }
    },
    [editing, reloadAll, userId]
  );

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteQuestion(deleteTarget.id);
      await logAudit({ userId, action: 'delete', entityType: 'question', entityId: deleteTarget.id });
      notify.success('Question deleted', preview(deleteTarget.questionText, 40));
      setDeleteTarget(null);
      reloadAll();
    } catch (error) {
      notify.error('Could not delete question', toErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, reloadAll, userId]);

  const columns = useMemo<TableColumn<QuestionBankItem>[]>(
    () => [
      {
        key: 'questionText',
        header: 'Question',
        render: (value, row) => (
          <div>
            <p className="text-slate-800" title={row.questionText}>
              {preview(String(value))}
            </p>
            {row.answerText && (
              <p className="mt-0.5 text-xs text-slate-400" title={row.answerText}>
                Answer key available
              </p>
            )}
          </div>
        ),
      },
      { key: 'subject', header: 'Subject', sortable: true, render: (value) => String(value) },
      { key: 'className', header: 'Class', render: (value) => (value ? String(value) : '—') },
      { key: 'type', header: 'Type', align: 'center', render: (value) => TYPE_LABELS[value as QuestionBankType] },
      {
        key: 'difficulty',
        header: 'Difficulty',
        align: 'center',
        sortable: true,
        render: (value) => (
          <Badge tone={DIFFICULTY_TONES[value as QuestionBankDifficulty]}>{String(value)}</Badge>
        ),
      },
      { key: 'marks', header: 'Marks', align: 'center', sortable: true },
      {
        key: 'updatedAt',
        header: 'Updated',
        sortable: true,
        render: (value) => formatDate(String(value)),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (_value, row) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Edit question from ${row.subject}`}
              onClick={() => openEdit(row)}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete question from ${row.subject}`}
              onClick={() => setDeleteTarget(row)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ),
      },
    ],
    [openEdit]
  );

  const hasFilters = Boolean(debouncedQuery || subjectFilter || typeFilter || difficultyFilter);

  return (
    <div>
      <PageHeader
        title="Q-Bank"
        description="Master question bank for examination papers. Questions are reusable across exams — papers select from the bank, they never own the records."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setPaperOpen(true)}>Generate question paper</Button>
            <Button onClick={openCreate} icon={<Plus className="h-4 w-4" />}>
              Add question
            </Button>
          </div>
        }
      />

      <QuestionPaperDialog
        open={paperOpen}
        defaultSubject={subjectFilter}
        onClose={() => setPaperOpen(false)}
      />

      {questionsAsync.error && (
        <div className="mb-4">
          <ErrorState message={questionsAsync.error} onRetry={questionsAsync.reload} />
        </div>
      )}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard label="Questions" value={formatNumber(total)} tone="primary" hint="Entire bank" />
        <StatCard label="Subjects" value={formatNumber(subjectCount)} />
        <StatCard
          label="Matching"
          value={formatNumber(filteredTotal)}
          hint={hasFilters ? 'Current filters' : 'No filters applied'}
        />
      </div>

      <Card>
        <CardHeader
          title="Questions"
          description={
            hasFilters ? `${formatNumber(filteredTotal)} question(s) match the current filters.` : 'All questions in the bank.'
          }
          actions={
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Select
                label="Subject"
                className="min-w-[12rem]"
                value={subjectFilter}
                options={subjectOptions}
                placeholder="All subjects"
                onChange={(event) => setSubjectFilter(event.target.value)}
              />
              <Select
                label="Type"
                className="min-w-[10rem]"
                value={typeFilter}
                options={[
                  { value: 'short', label: TYPE_LABELS.short },
                  { value: 'long', label: TYPE_LABELS.long },
                  { value: 'mcq', label: TYPE_LABELS.mcq },
                ]}
                placeholder="All types"
                onChange={(event) => setTypeFilter(event.target.value)}
              />
              <Select
                label="Difficulty"
                className="min-w-[10rem]"
                value={difficultyFilter}
                options={[
                  { value: 'easy', label: 'Easy' },
                  { value: 'moderate', label: 'Moderate' },
                  { value: 'hard', label: 'Hard' },
                ]}
                placeholder="Any"
                onChange={(event) => setDifficultyFilter(event.target.value)}
              />
              <Input
                label="Search"
                className="min-w-[12rem]"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Question text, subject…"
              />
            </div>
          }
        />
        <CardBody className="p-0">
          <DataTable
            columns={columns}
            rows={questions}
            rowKey={(row) => row.id}
            loading={questionsAsync.loading}
            sort={sort}
            onSortChange={handleSortChange}
            dense
            emptyTitle={hasFilters ? 'No matching questions' : 'The question bank is empty'}
            emptyDescription={
              hasFilters
                ? 'Try clearing the filters or the search box.'
                : 'Add the first question to start building examination papers.'
            }
            emptyAction={
              !hasFilters ? (
                <Button variant="outline" onClick={openCreate} icon={<Plus className="h-4 w-4" />}>
                  Add question
                </Button>
              ) : undefined
            }
          />
        </CardBody>
        {filteredTotal > 0 && (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={filteredTotal}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        )}
      </Card>

      <QuestionFormDialog
        open={formOpen}
        question={editing}
        saving={saving}
        onCancel={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSubmit={(draft) => void handleSubmit(draft)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete question"
        tone="danger"
        confirmLabel="Delete"
        loading={deleting}
        message={
          deleteTarget ? `Delete this ${deleteTarget.subject} question? This cannot be undone.` : undefined
        }
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

interface QuestionFormValues {
  subject: string;
  className: string;
  type: QuestionBankType;
  difficulty: QuestionBankDifficulty;
  marks: string;
  questionText: string;
  answerText: string;
}

const EMPTY_FORM: QuestionFormValues = {
  subject: '',
  className: '',
  type: 'short',
  difficulty: 'moderate',
  marks: '2',
  questionText: '',
  answerText: '',
};

function toFormValues(question: QuestionBankItem | null): QuestionFormValues {
  if (!question) return { ...EMPTY_FORM };
  return {
    subject: question.subject,
    className: question.className ?? '',
    type: question.type,
    difficulty: question.difficulty,
    marks: String(question.marks),
    questionText: question.questionText,
    answerText: question.answerText ?? '',
  };
}

function QuestionFormDialog({
  open,
  question,
  saving,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  question: QuestionBankItem | null;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (draft: QuestionDraft) => void;
}) {
  const [values, setValues] = useState<QuestionFormValues>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValues(toFormValues(question));
    setError(null);
  }, [open, question]);

  const update = (field: keyof QuestionFormValues) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues((previous) => ({ ...previous, [field]: event.target.value }));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values.subject.trim()) {
      setError('Subject is required.');
      return;
    }
    if (!values.questionText.trim()) {
      setError('Question text is required.');
      return;
    }
    const marks = Number.parseInt(values.marks, 10);
    if (!Number.isFinite(marks) || marks < 1) {
      setError('Marks must be a whole number of at least 1.');
      return;
    }
    setError(null);

    const className = values.className.trim();
    const answerText = values.answerText.trim();
    onSubmit({
      subject: values.subject,
      questionText: values.questionText.trim(),
      type: values.type,
      difficulty: values.difficulty,
      marks,
      className: className ? className : undefined,
      answerText: answerText ? answerText : undefined,
    });
  }

  const isNew = !question;

  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="lg"
      dismissible={!saving}
      title={isNew ? 'Add question' : 'Edit question'}
      description={isNew ? 'Add a question to the master bank. It stays reusable across examination papers.' : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="question-form" loading={saving} icon={<FileQuestion className="h-4 w-4" />}>
            {isNew ? 'Add question' : 'Save changes'}
          </Button>
        </>
      }
    >
      <form id="question-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Subject"
            value={values.subject}
            onChange={update('subject')}
            required
            hint="Reuse an existing subject so the filter stays tidy."
          />
          <Input label="Class" value={values.className} onChange={update('className')} hint="Optional." />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="Type"
            value={values.type}
            onChange={(event) => setValues((previous) => ({ ...previous, type: event.target.value as QuestionBankType }))}
            options={[
              { value: 'short', label: TYPE_LABELS.short },
              { value: 'long', label: TYPE_LABELS.long },
              { value: 'mcq', label: TYPE_LABELS.mcq },
            ]}
          />
          <Select
            label="Difficulty"
            value={values.difficulty}
            onChange={(event) =>
              setValues((previous) => ({ ...previous, difficulty: event.target.value as QuestionBankDifficulty }))
            }
            options={[
              { value: 'easy', label: 'Easy' },
              { value: 'moderate', label: 'Moderate' },
              { value: 'hard', label: 'Hard' },
            ]}
          />
          <Input
            label="Marks"
            type="number"
            min={1}
            value={values.marks}
            onChange={update('marks')}
            required
          />
        </div>
        <Textarea
          label="Question"
          value={values.questionText}
          onChange={update('questionText')}
          required
          rows={4}
          placeholder="State the question as it should appear in the paper."
        />
        <Textarea
          label="Answer key"
          value={values.answerText}
          onChange={update('answerText')}
          rows={3}
          hint="Optional. Used as the marking guide when papers are composed."
        />
        {error && (
          <p className={cn('text-xs', 'text-red-600')} role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
