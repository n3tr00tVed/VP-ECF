/**
 * Students page.
 *
 * Browse datasets imported from Excel, search/filter/sort the records, manage
 * individual students, and download templates or dataset exports.
 *
 * Data access is delegated entirely to the student repository.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { Download, FileSpreadsheet, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/Feedback';
import { Input, Select } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable, Pagination } from '@/components/ui/Table';
import { ImportWizard } from '@/components/excel/ImportWizard';
import type { Student, TableColumn } from '@/types';
import {
  countStudents,
  createStudent,
  deleteStudent,
  getAllStudentsForDataset,
  listClassNames,
  listDatasets,
  listStudents,
  updateStudent,
  type StudentDraft,
} from '@/services/repositories/students';
import { buildBlankTemplate, exportStudentsToWorkbook } from '@/services/excel/template';
import { downloadBlob } from '@/utils/download';
import { DEPARTMENT_OPTIONS, DIVISION_OPTIONS } from '@/utils/departments';
import { formatDate, formatNumber } from '@/utils/format';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useUi';

interface SortState {
  field: keyof Student;
  direction: 'asc' | 'desc';
}

export function StudentsPage() {
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 250);
  const [classFilter, setClassFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<SortState>({ field: 'registerNumber', direction: 'asc' });

  const [wizardOpen, setWizardOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Student | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const datasetsAsync = useAsync(() => listDatasets(), []);
  const datasets = useMemo(() => datasetsAsync.data ?? [], [datasetsAsync.data]);

  // Keep a valid dataset selected whenever the list changes.
  useEffect(() => {
    if (selectedDatasetId && datasets.some((dataset) => dataset.id === selectedDatasetId)) return;
    setSelectedDatasetId(datasets[0]?.id ?? '');
  }, [datasets, selectedDatasetId]);

  const classesAsync = useAsync(
    () => listClassNames(selectedDatasetId || undefined),
    [selectedDatasetId]
  );
  const classNames = useMemo(() => classesAsync.data ?? [], [classesAsync.data]);

  const totalAsync = useAsync(
    () => countStudents(selectedDatasetId || undefined),
    [selectedDatasetId]
  );
  const totalStudents = totalAsync.data ?? 0;

  const studentsAsync = useAsync(
    () =>
      listStudents(
        {
          datasetId: selectedDatasetId || undefined,
          className: classFilter || undefined,
          query: debouncedQuery || undefined,
        },
        {
          page,
          pageSize,
          sortField: sort.field,
          sortDirection: sort.direction,
        }
      ),
    [selectedDatasetId, classFilter, debouncedQuery, page, pageSize, sort.field, sort.direction]
  );

  const students = studentsAsync.data?.rows ?? [];
  const total = studentsAsync.data?.total ?? 0;

  // `reload` from useAsync is stable, so this callback never needs to change.
  const { reload: reloadDatasets } = datasetsAsync;
  const { reload: reloadClasses } = classesAsync;
  const { reload: reloadTotal } = totalAsync;
  const { reload: reloadStudents } = studentsAsync;
  const reloadAll = useCallback(() => {
    reloadDatasets();
    reloadClasses();
    reloadTotal();
    reloadStudents();
  }, [reloadDatasets, reloadClasses, reloadTotal, reloadStudents]);

  // Jump back to the first page whenever the result set changes shape.
  useEffect(() => {
    setPage(1);
  }, [selectedDatasetId, debouncedQuery, classFilter]);

  // Keep the current page in range after deletions shrink the result set.
  useEffect(() => {
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    if (page > pageCount) setPage(pageCount);
  }, [total, pageSize, page]);

  const selectedDataset = useMemo(
    () => datasets.find((dataset) => dataset.id === selectedDatasetId) ?? null,
    [datasets, selectedDatasetId]
  );

  const datasetOptions = useMemo(
    () => [{ value: '', label: 'All datasets' }, ...datasets.map((dataset) => ({ value: dataset.id, label: `${dataset.name} — ${dataset.fileName}` }))],
    [datasets]
  );

  const classOptions = useMemo(
    () => [{ value: '', label: 'All classes' }, ...classNames.map((name) => ({ value: name, label: name }))],
    [classNames]
  );

  const openCreate = useCallback(() => {
    setEditing(null);
    setFormOpen(true);
  }, []);

  const openEdit = useCallback((student: Student) => {
    setEditing(student);
    setFormOpen(true);
  }, []);

  const handleSortChange = useCallback((field: string) => {
    setSort((previous) => {
      const nextField = field as keyof Student;
      if (previous.field === nextField) {
        return { field: nextField, direction: previous.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { field: nextField, direction: 'asc' };
    });
  }, []);

  const columns = useMemo<TableColumn<Student>[]>(
    () => [
      { key: 'registerNumber', header: 'Roll No', sortable: true, width: 150 },
      { key: 'name', header: 'Name', sortable: true },
      { key: 'className', header: 'Class', sortable: true, width: 150 },
      { key: 'division', header: 'Division', width: 110, render: (value) => (value ? String(value) : '—') },
      { key: 'subject', header: 'Subject', width: 180, render: (value) => (value ? String(value) : '—') },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        width: 120,
        render: (_value, row) => (
          <div className="flex justify-end gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Edit ${row.name}`}
              onClick={() => openEdit(row)}
              icon={<Pencil className="h-4 w-4" />}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete ${row.name}`}
              onClick={() => setDeleteTarget(row)}
              icon={<Trash2 className="h-4 w-4" />}
            />
          </div>
        ),
      },
    ],
    [openEdit]
  );

  const handleDownloadTemplate = useCallback(() => {
    try {
      downloadBlob(buildBlankTemplate(), 'student-import-template.xlsx');
      notify.success('Template downloaded', 'Fill it in and import it back here.');
    } catch (error) {
      notify.error('Could not build template', toErrorMessage(error));
    }
  }, []);

  const handleExport = useCallback(async () => {
    if (!selectedDatasetId) return;
    setExporting(true);
    try {
      const datasetStudents = await getAllStudentsForDataset(selectedDatasetId);
      const blob = exportStudentsToWorkbook(datasetStudents, selectedDataset?.name ?? 'Students');
      downloadBlob(blob, `${selectedDataset?.name ?? 'students'}.xlsx`);
      notify.success('Export ready', `${datasetStudents.length} students exported.`);
    } catch (error) {
      notify.error('Export failed', toErrorMessage(error));
    } finally {
      setExporting(false);
    }
  }, [selectedDatasetId, selectedDataset]);

  const handleSubmit = useCallback(
    async (draft: StudentDraft) => {
      if (!editing && !selectedDatasetId) {
        notify.error('No dataset selected', 'Import or select a dataset before adding students.');
        return;
      }
      setSaving(true);
      try {
        if (editing) {
          const updated = await updateStudent(editing.id, draft);
          if (!updated) throw new Error('This student no longer exists.');
          notify.success('Student updated', draft.name);
        } else {
          await createStudent(selectedDatasetId, draft);
          notify.success('Student added', draft.name);
        }
        setFormOpen(false);
        setEditing(null);
        reloadAll();
      } catch (error) {
        notify.error('Could not save student', toErrorMessage(error));
      } finally {
        setSaving(false);
      }
    },
    [editing, selectedDatasetId, reloadAll]
  );

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteStudent(deleteTarget.id);
      notify.success('Student deleted', deleteTarget.name);
      setDeleteTarget(null);
      reloadAll();
    } catch (error) {
      notify.error('Could not delete student', toErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, reloadAll]);

  const handleImported = useCallback(
    (datasetId: string) => {
      setSelectedDatasetId(datasetId);
      reloadAll();
    },
    [reloadAll]
  );

  const hasFilters = Boolean(debouncedQuery || classFilter);
  const hasDatasets = datasets.length > 0;

  return (
    <div>
      <PageHeader
        title="Students"
        description="Import student lists from Excel and manage the records used for seating."
        actions={
          <>
            <Button
              variant="outline"
              onClick={handleDownloadTemplate}
              icon={<Download className="h-4 w-4" />}
            >
              Download blank template
            </Button>
            <Button
              variant="outline"
              onClick={() => void handleExport()}
              loading={exporting}
              disabled={!selectedDatasetId}
              icon={<FileSpreadsheet className="h-4 w-4" />}
            >
              Export dataset
            </Button>
            <Button variant="secondary" onClick={openCreate} disabled={!selectedDatasetId} icon={<Plus className="h-4 w-4" />}>
              Add student
            </Button>
            <Button onClick={() => setWizardOpen(true)} icon={<Plus className="h-4 w-4" />}>
              Import students
            </Button>
          </>
        }
      />

      {datasetsAsync.error && (
        <div className="mb-4">
          <ErrorState message={datasetsAsync.error} onRetry={datasetsAsync.reload} />
        </div>
      )}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Students"
          value={formatNumber(totalStudents)}
          hint={selectedDataset ? selectedDataset.name : 'All datasets'}
          tone="primary"
        />
        <StatCard label="Classes" value={formatNumber(classNames.length)} />
        <StatCard label="Datasets" value={formatNumber(datasets.length)} />
      </div>

      {!hasDatasets && !datasetsAsync.loading ? (
        <EmptyState
          title="No student data yet"
          description="Import an Excel workbook to create your first dataset, or download the blank template to prepare your data."
          icon={<Users className="h-8 w-8" />}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="outline" onClick={handleDownloadTemplate} icon={<Download className="h-4 w-4" />}>
                Download blank template
              </Button>
              <Button onClick={() => setWizardOpen(true)} icon={<Plus className="h-4 w-4" />}>
                Import students
              </Button>
            </div>
          }
        />
      ) : (
        <Card>
          <CardHeader
            title="Student records"
            description={
              selectedDataset
                ? `${selectedDataset.fileName} • uploaded ${formatDate(selectedDataset.uploadedAt)}`
                : 'Select a dataset to view its students.'
            }
            actions={
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Select
                  label="Dataset"
                  className="min-w-[15rem]"
                  value={selectedDatasetId}
                  options={datasetOptions}
                  placeholder="Select a dataset"
                  onChange={(event) => setSelectedDatasetId(event.target.value)}
                />
                <Select
                  label="Class"
                  className="min-w-[10rem]"
                  value={classFilter}
                  options={classOptions}
                  onChange={(event) => setClassFilter(event.target.value)}
                />
                <Input
                  label="Search"
                  className="min-w-[12rem]"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Roll No, name, class…"
                />
              </div>
            }
          />
          <CardBody className="p-0">
            <DataTable
              columns={columns}
              rows={students}
              rowKey={(row) => row.id}
              loading={studentsAsync.loading}
              sort={sort}
              onSortChange={handleSortChange}
              emptyTitle={hasFilters ? 'No matching students' : 'No students in this dataset'}
              emptyDescription={
                hasFilters
                  ? 'Try clearing the search box or the class filter.'
                  : 'Import students from Excel or add one manually.'
              }
              emptyAction={
                !hasFilters ? (
                  <Button variant="outline" onClick={openCreate} disabled={!selectedDatasetId} icon={<Plus className="h-4 w-4" />}>
                    Add student
                  </Button>
                ) : undefined
              }
            />
          </CardBody>
          {total > 0 && (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          )}
        </Card>
      )}

      <StudentFormDialog
        open={formOpen}
        student={editing}
        classNames={classNames}
        saving={saving}
        onCancel={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSubmit={(draft) => void handleSubmit(draft)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete student"
        tone="danger"
        confirmLabel="Delete"
        loading={deleting}
        message={
          deleteTarget
            ? `Delete ${deleteTarget.name} (${deleteTarget.registerNumber})? This cannot be undone.`
            : undefined
        }
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ImportWizard open={wizardOpen} onClose={() => setWizardOpen(false)} onImported={handleImported} />
    </div>
  );
}

interface StudentFormValues {
  registerNumber: string;
  name: string;
  className: string;
  division: string;
  subject: string;
  department: string;
  semester: string;
  section: string;
  email: string;
  phone: string;
}

const EMPTY_FORM: StudentFormValues = {
  registerNumber: '',
  name: '',
  className: '',
  division: '',
  subject: '',
  department: '',
  semester: '',
  section: '',
  email: '',
  phone: '',
};

function optional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function toFormValues(student: Student | null): StudentFormValues {
  if (!student) return { ...EMPTY_FORM };
  return {
    registerNumber: student.registerNumber,
    name: student.name,
    className: student.className,
    division: student.division ?? '',
    subject: student.subject ?? '',
    department: student.department ?? '',
    semester: student.semester !== undefined ? String(student.semester) : '',
    section: student.section ?? '',
    email: student.email ?? '',
    phone: student.phone ?? '',
  };
}

function StudentFormDialog({
  open,
  student,
  classNames,
  saving,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  student: Student | null;
  classNames: string[];
  saving: boolean;
  onCancel: () => void;
  onSubmit: (draft: StudentDraft) => void;
}) {
  const [values, setValues] = useState<StudentFormValues>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValues(toFormValues(student));
    setError(null);
  }, [open, student]);

  const update =
    (field: keyof StudentFormValues) => (event: ChangeEvent<HTMLInputElement>) =>
      setValues((previous) => ({ ...previous, [field]: event.target.value }));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values.registerNumber.trim() || !values.name.trim() || !values.className.trim()) {
      setError('Roll No, Student Name and Class are required.');
      return;
    }
    setError(null);

    const semesterDigits = values.semester.replace(/[^0-9]/g, '');
    const semester = semesterDigits ? Number.parseInt(semesterDigits, 10) : undefined;

    onSubmit({
      registerNumber: values.registerNumber.trim(),
      name: values.name.trim(),
      className: values.className.trim(),
      division: optional(values.division),
      subject: optional(values.subject),
      department: optional(values.department),
      semester,
      section: optional(values.section),
      email: optional(values.email),
      phone: optional(values.phone),
    });
  }

  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="md"
      dismissible={!saving}
      title={student ? 'Edit student' : 'Add student'}
      description="Only Excel/import fields are shown (Roll No, Student Name, Class)."
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="student-form" loading={saving}>
            {student ? 'Save changes' : 'Add student'}
          </Button>
        </>
      }
    >
      <form id="student-form" onSubmit={handleSubmit} className="grid gap-4" noValidate>
        <Input
          label="Roll No"
          value={values.registerNumber}
          onChange={update('registerNumber')}
          required
          autoComplete="off"
        />
        <Input label="Student Name" value={values.name} onChange={update('name')} required autoComplete="off" />
        <div>
          <Input
            label="Class"
            value={values.className}
            onChange={update('className')}
            required
            list="student-class-options"
            autoComplete="off"
            placeholder="e.g. CSE-3A"
          />
          <datalist id="student-class-options">
            {classNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>
        <Select
          label="Department"
          value={values.department}
          options={DEPARTMENT_OPTIONS}
          onChange={(e) => setValues((prev) => ({ ...prev, department: e.target.value }))}
        />
        <Select
          label="Division"
          value={values.division}
          options={DIVISION_OPTIONS}
          onChange={(e) => setValues((prev) => ({ ...prev, division: e.target.value }))}
        />
        {error && (
          <p className="text-xs text-red-600" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
