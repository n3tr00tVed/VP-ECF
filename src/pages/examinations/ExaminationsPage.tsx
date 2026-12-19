import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Pencil, Plus, Trash2 } from 'lucide-react';

import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/Feedback';
import { Checkbox, Field, Input, Select } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAsync } from '@/hooks/useAsync';
import { useAuthStore } from '@/stores/useAuthStore';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { notify } from '@/stores/useUIStore';
import { logAudit } from '@/services/audit';
import {
  createExamSession,
  deleteExamSession,
  duplicateExamSession,
  updateExamSession,
  type ExamDraft,
} from '@/services/repositories/exams';
import { listRooms } from '@/services/repositories/rooms';
import { getLatestArrangement } from '@/services/repositories/seating';
import { countStudents, listDatasets } from '@/services/repositories/students';
import type { AppSettings, ExamSession, ExamSessionStatus, TableColumn } from '@/types';
import { toErrorMessage } from '@/utils/errors';
import { formatDate, formatNumber } from '@/utils/format';

const SEMESTER_OPTIONS = Array.from({ length: 8 }, (_, index) => ({
  value: String(index + 1),
  label: `Semester ${index + 1}`,
}));

const EXAM_TYPE_OPTIONS = ['Internal', 'Semester End', 'Practical'].map((value) => ({
  value,
  label: value,
}));

const STATUS_OPTIONS: { value: ExamSessionStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'completed', label: 'Completed' },
];

const SESSION_OPTIONS = ['Morning', 'Afternoon'].map((value) => ({
  value,
  label: value,
}));

interface ExamFormState {
  name: string;
  academicYear: string;
  semester: number;
  examType: string;
  date: string;
  session: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  datasetId: string;
  rooms: string[];
  status: ExamSessionStatus;
}

function emptyExamForm(settings: AppSettings): ExamFormState {
  return {
    name: '',
    academicYear: settings.defaultAcademicYear,
    semester: settings.defaultSemester,
    examType: 'Internal',
    date: '',
    session: 'Morning',
    startTime: '09:00',
    endTime: '12:00',
    durationMinutes: 180,
    datasetId: '',
    rooms: [],
    status: 'draft',
  };
}

function minutesBetween(start: string, end: string): number {
  const startParts = start.split(':');
  const endParts = end.split(':');
  if (startParts.length < 2 || endParts.length < 2) return 0;
  const startHour = Number(startParts[0]);
  const startMinute = Number(startParts[1]);
  const endHour = Number(endParts[0]);
  const endMinute = Number(endParts[1]);
  if ([startHour, startMinute, endHour, endMinute].some((value) => Number.isNaN(value))) return 0;
  return Math.max(0, endHour * 60 + endMinute - (startHour * 60 + startMinute));
}

function validateExam(form: ExamFormState): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.name.trim()) errors.name = 'Enter an examination name.';
  if (!form.academicYear.trim()) errors.academicYear = 'Enter the academic year.';
  else if (!/^\d{4}-\d{4}$/.test(form.academicYear.trim()))
    errors.academicYear = 'Use the format YYYY-YYYY (e.g. 2024-2025).';
  if (!Number.isInteger(form.semester) || form.semester < 1 || form.semester > 8)
    errors.semester = 'Choose a semester between 1 and 8.';
  if (!form.date) errors.date = 'Choose the examination date.';
  if (!form.startTime) errors.startTime = 'Set the start time.';
  if (!form.endTime) errors.endTime = 'Set the end time.';
  else if (form.startTime && form.endTime <= form.startTime) errors.endTime = 'The end time must be after the start time.';
  if (!Number.isFinite(form.durationMinutes) || form.durationMinutes <= 0)
    errors.durationMinutes = 'Enter a positive duration in minutes.';
  return errors;
}

function statusTone(status: ExamSessionStatus): BadgeTone {
  switch (status) {
    case 'completed':
      return 'success';
    default:
      return 'neutral';
  }
}

export function ExaminationsPage() {
  const exams = useExamStore((state) => state.exams);
  const selectedExamId = useExamStore((state) => state.selectedExamId);
  const select = useExamStore((state) => state.select);
  const examsLoading = useExamStore((state) => state.loading);
  const examsError = useExamStore((state) => state.error);
  const loadExams = useExamStore((state) => state.load);
  const settings = useSettingsStore((state) => state.settings);
  const userId = useAuthStore((state) => state.user?.id) ?? 'system';

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  const datasets = useAsync(() => listDatasets(), []);
  const rooms = useAsync(() => listRooms(), []);

  const examSignature = exams.map((exam) => exam.id).join('|');
  const details = useAsync(async () => {
    const result: Record<string, { studentCount: number; arrangementVersion: number | null }> = {};
    await Promise.all(
      exams.map(async (exam) => {
        const [studentCount, arrangement] = await Promise.all([
          exam.datasetId ? countStudents(exam.datasetId) : Promise.resolve(0),
          getLatestArrangement(exam.id),
        ]);
        result[exam.id] = { studentCount, arrangementVersion: arrangement?.version ?? null };
      })
    );
    return result;
  }, [examSignature]);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ExamFormState>(() => emptyExamForm(settings));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [duplicateTarget, setDuplicateTarget] = useState<ExamSession | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExamSession | null>(null);
  const [busy, setBusy] = useState(false);

  function openCreate() {
    setEditingId(null);
    setForm(emptyExamForm(settings));
    setErrors({});
    setFormOpen(true);
  }

  function openEdit(exam: ExamSession) {
    setEditingId(exam.id);
    setForm({
      name: exam.name,
      academicYear: exam.academicYear,
      semester: exam.semester,
      examType: exam.examType,
      date: exam.date,
      session: exam.session,
      startTime: exam.startTime,
      endTime: exam.endTime,
      durationMinutes: exam.durationMinutes,
      datasetId: exam.datasetId,
      rooms: [...exam.rooms],
      status: exam.status,
    });
    setErrors({});
    setFormOpen(true);
  }

  function handleTimeChange(key: 'startTime' | 'endTime', value: string) {
    setForm((current) => {
      const next = { ...current, [key]: value };
      const suggested = minutesBetween(next.startTime, next.endTime);
      return suggested > 0 ? { ...next, durationMinutes: suggested } : next;
    });
  }

  function toggleRoom(roomId: string, checked: boolean) {
    setForm((current) => ({
      ...current,
      rooms: checked ? [...current.rooms, roomId] : current.rooms.filter((id) => id !== roomId),
    }));
  }

  function selectExam(exam: ExamSession) {
    select(exam.id);
    notify.success('Examination selected', exam.name);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const validation = validateExam(form);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    setSaving(true);
    try {
      const draft: ExamDraft = {
        name: form.name.trim(),
        academicYear: form.academicYear.trim(),
        semester: form.semester,
        examType: form.examType,
        date: form.date,
        session: form.session.trim(),
        startTime: form.startTime,
        endTime: form.endTime,
        durationMinutes: form.durationMinutes,
        datasetId: form.datasetId,
        rooms: form.rooms,
        status: form.status,
      };
      if (editingId) {
        await updateExamSession(editingId, draft);
        await logAudit({
          userId,
          action: 'update',
          entityType: 'examSession',
          entityId: editingId,
          metadata: { name: draft.name },
        });
        notify.success('Examination updated', draft.name);
      } else {
        const created = await createExamSession(draft);
        await logAudit({
          userId,
          action: 'create',
          entityType: 'examSession',
          entityId: created.id,
          metadata: { name: created.name },
        });
        notify.success('Examination created', created.name);
      }
      await loadExams();
      setFormOpen(false);
    } catch (error) {
      notify.error('Could not save examination', toErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDuplicate() {
    const target = duplicateTarget;
    if (!target) return;
    setBusy(true);
    try {
      const copy = await duplicateExamSession(target.id);
      if (copy) {
        await logAudit({
          userId,
          action: 'create',
          entityType: 'examSession',
          entityId: copy.id,
          metadata: { duplicatedFrom: target.id },
        });
        notify.success('Examination duplicated', 'Assign a student dataset before generating seating.');
      }
      await loadExams();
    } catch (error) {
      notify.error('Could not duplicate examination', toErrorMessage(error));
    } finally {
      setBusy(false);
      setDuplicateTarget(null);
    }
  }

  async function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    setBusy(true);
    try {
      await deleteExamSession(target.id);
      await logAudit({
        userId,
        action: 'delete',
        entityType: 'examSession',
        entityId: target.id,
        metadata: { name: target.name },
      });
      notify.success('Examination deleted', target.name);
      await loadExams();
    } catch (error) {
      notify.error('Could not delete examination', toErrorMessage(error));
    } finally {
      setBusy(false);
      setDeleteTarget(null);
    }
  }

  const datasetOptions = (datasets.data ?? []).map((dataset) => ({
    value: dataset.id,
    label: `${dataset.name} (${dataset.academicYear}, Sem ${dataset.semester}) · ${formatNumber(dataset.totalStudents)} students`,
  }));

  const columns: TableColumn<ExamSession>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (_value, row) => (
        <div className="flex items-center gap-2">
          <span className="font-medium text-slate-800">{row.name}</span>
          {row.id === selectedExamId && <Badge tone="primary">Selected</Badge>}
        </div>
      ),
    },
    { key: 'academicYear', header: 'Academic year' },
    { key: 'semester', header: 'Semester', render: (_value, row) => `Semester ${row.semester}` },
    { key: 'examType', header: 'Type' },
    { key: 'date', header: 'Date', render: (_value, row) => formatDate(row.date) },
    { key: 'session', header: 'Session' },
    {
      key: 'status',
      header: 'Status',
      render: (_value, row) => <Badge tone={statusTone(row.status)}>{row.status}</Badge>,
    },
    {
      key: 'students',
      header: 'Students',
      align: 'right',
      render: (_value, row) => {
        const info = details.data?.[row.id];
        if (!info) return details.loading ? '…' : '—';
        return formatNumber(info.studentCount);
      },
    },
    {
      key: 'arrangement',
      header: 'Arrangement',
      align: 'center',
      render: (_value, row) => {
        const info = details.data?.[row.id];
        if (!info) return details.loading ? '…' : '—';
        return info.arrangementVersion ? `v${info.arrangementVersion}` : 'None';
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (_value, row) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            size="icon"
            variant={row.id === selectedExamId ? 'primary' : 'ghost'}
            aria-label={`Select ${row.name}`}
            title="Select examination"
            onClick={() => selectExam(row)}
            icon={<Check className="h-3.5 w-3.5" />}
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Edit ${row.name}`}
            title="Edit"
            onClick={() => openEdit(row)}
            icon={<Pencil className="h-3.5 w-3.5" />}
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Duplicate ${row.name}`}
            title="Duplicate"
            onClick={() => setDuplicateTarget(row)}
            icon={<Copy className="h-3.5 w-3.5" />}
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Delete ${row.name}`}
            title="Delete"
            className="text-red-600 hover:bg-red-50"
            onClick={() => setDeleteTarget(row)}
            icon={<Trash2 className="h-3.5 w-3.5" />}
          />
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Examinations"
        description="Create and manage examination cycles. Each cycle keeps its own dataset, rooms, seating and documents."
        breadcrumb={<span>Management</span>}
        actions={
          <Button onClick={openCreate} icon={<Plus className="h-4 w-4" />}>
            New examination
          </Button>
        }
      />

      {examsError && <ErrorState message={examsError} onRetry={() => void loadExams()} />}

      <div className="mt-4">
        <Card>
          <DataTable
            columns={columns}
            rows={exams}
            rowKey={(row) => row.id}
            loading={examsLoading && exams.length === 0}
            emptyTitle="No examinations yet"
            emptyDescription="Create your first examination to begin building a seating plan and documents."
            emptyAction={
              <Button onClick={openCreate} icon={<Plus className="h-4 w-4" />}>
                New examination
              </Button>
            }
            caption="Examinations"
          />
        </Card>
      </div>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? 'Edit examination' : 'New examination'}
        description="Fields marked with * are required."
        size="lg"
        dismissible={!saving}
        footer={
          <>
            <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="exam-form" loading={saving}>
              {editingId ? 'Save changes' : 'Create examination'}
            </Button>
          </>
        }
      >
        <form id="exam-form" onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Examination name"
              required
              value={form.name}
              error={errors.name}
              placeholder="e.g. Winter Examination 2026"
              onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            />
            <Input
              label="Academic year"
              required
              value={form.academicYear}
              error={errors.academicYear}
              hint="Format YYYY-YYYY"
              placeholder="2024-2025"
              onChange={(event) => setForm((current) => ({ ...current, academicYear: event.target.value }))}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Select
              label="Semester"
              required
              value={String(form.semester)}
              error={errors.semester}
              options={SEMESTER_OPTIONS}
              onChange={(event) => setForm((current) => ({ ...current, semester: Number(event.target.value) }))}
            />
            <Select
              label="Examination type"
              value={form.examType}
              options={EXAM_TYPE_OPTIONS}
              onChange={(event) => setForm((current) => ({ ...current, examType: event.target.value }))}
            />
            <Select
              label="Status"
              value={form.status}
              options={STATUS_OPTIONS}
              onChange={(event) =>
                setForm((current) => ({ ...current, status: event.target.value as ExamSessionStatus }))
              }
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Date"
              type="date"
              required
              value={form.date}
              error={errors.date}
              onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))}
            />
            <Select
              label="Session"
              required
              value={form.session}
              options={SESSION_OPTIONS}
              onChange={(event) =>
                setForm((current) => ({ ...current, session: event.target.value }))
              }
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              label="Start time"
              type="time"
              required
              value={form.startTime}
              error={errors.startTime}
              onChange={(event) => handleTimeChange('startTime', event.target.value)}
            />
            <Input
              label="End time"
              type="time"
              required
              value={form.endTime}
              error={errors.endTime}
              onChange={(event) => handleTimeChange('endTime', event.target.value)}
            />
            <Input
              label="Duration (minutes)"
              type="number"
              min={1}
              required
              value={form.durationMinutes}
              error={errors.durationMinutes}
              hint="Auto-suggested from the times"
              onChange={(event) =>
                setForm((current) => ({ ...current, durationMinutes: Number(event.target.value) }))
              }
            />
          </div>

          <Select
            label="Student dataset"
            value={form.datasetId}
            options={datasetOptions}
            placeholder="None yet"
            hint={
              datasets.data && datasets.data.length === 0
                ? 'No datasets yet — import students first.'
                : 'The examination draws its students from this dataset.'
            }
            onChange={(event) => setForm((current) => ({ ...current, datasetId: event.target.value }))}
          />

          <Field label="Rooms" hint="Rooms available for seating in this examination.">
            {rooms.loading ? (
              <p className="text-xs text-slate-500">Loading rooms…</p>
            ) : (rooms.data?.length ?? 0) === 0 ? (
              <p className="text-xs text-slate-500">No rooms configured yet. Add rooms under Blocks &amp; Rooms.</p>
            ) : (
              <div className="max-h-52 space-y-2 overflow-y-auto rounded-md border border-slate-200 p-3">
                {(rooms.data ?? []).map((room) => (
                  <Checkbox
                    key={room.id}
                    label={`${room.name} · ${room.block} ${room.roomNumber} · capacity ${room.capacity}${
                      room.isActive ? '' : ' (inactive)'
                    }`}
                    checked={form.rooms.includes(room.id)}
                    onChange={(event) => toggleRoom(room.id, event.target.checked)}
                  />
                ))}
              </div>
            )}
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={duplicateTarget !== null}
        title="Duplicate examination"
        message={
          duplicateTarget
            ? `Create a copy of "${duplicateTarget.name}" with the same configuration? The copy has no student dataset and starts as a draft. Seating arrangements and generated documents are not copied.`
            : ''
        }
        confirmLabel="Duplicate"
        tone="primary"
        loading={busy}
        onConfirm={() => void confirmDuplicate()}
        onCancel={() => setDuplicateTarget(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete examination"
        message={
          deleteTarget
            ? `Delete "${deleteTarget.name}"? This cannot be undone. Any seating arrangements and generated documents for this examination remain in the system until they are removed separately.`
            : ''
        }
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}
