/**
 * Supervisor Allocation page (/supervision).
 *
 * Imports the college supervision workbook (.xlsx — "Sheet1" carries the
 * faculty master and the availability columns the college edits), keeps that
 * availability up to date in the workspace and allocates supervisors to exam
 * rooms by availability and workload. Every saved allocation becomes an
 * immutable version; the Supervision Chart exports (Excel / PDF / Word) are
 * built from the saved versions.
 *
 * Audit metadata carries identifiers and counts only — never faculty names.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, FileText, Trash2, Upload, Users } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { Select } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import type { ExamSession, Room, SupervisionAllocation, SupervisionAssignment, SupervisionDataset, SupervisionFaculty, TableColumn } from '@/types';
import {
  allocateSupervisors,
  parseSupervisionWorkbook,
  type ParsedSupervisionWorkbook,
  type SupervisionAssignPlan,
} from '@/services/supervision/engine';
import {
  createSupervisionDataset,
  deleteAllocation,
  deleteSupervisionDataset,
  listAllocations,
  listSupervisionDatasets,
  saveAllocation,
  supervisionCounts,
  updateSupervisionDataset,
} from '@/services/repositories/supervision';
import { listExamSessions } from '@/services/repositories/exams';
import { getRoomsByIds } from '@/services/repositories/rooms';
import {
  buildSupervisionChartDocx,
  buildSupervisionChartPdf,
  buildSupervisionChartWorkbook,
} from '@/services/documents/supervisionChart';
import { sha256HexOfBuffer } from '@/services/security/crypto';
import { logAudit } from '@/services/audit';
import { downloadBlob, sanitizeFileName } from '@/utils/download';
import { formatDate, formatNumber } from '@/utils/format';
import { newId } from '@/utils/id';
import { toErrorMessage } from '@/utils/errors';
import { cn } from '@/utils/cn';
import { notify } from '@/stores/useUIStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useAsync } from '@/hooks/useAsync';

type ExportFormat = 'workbook' | 'pdf' | 'docx';

/** A parsed workbook waiting for the duplicate-import confirmation. */
interface PendingImport {
  dataset: ParsedSupervisionWorkbook;
  fileHash: string;
  fileName: string;
  duplicate: SupervisionDataset;
}

/** Everything needed to show and save one allocation plan. */
interface PlanContext {
  dataset: SupervisionDataset;
  exam: ExamSession;
  dateLabel: string;
  plan: SupervisionAssignPlan;
}

const EXAM_STATUSES = new Set(['draft', 'completed']);

const EXPORT_BUTTONS: { format: ExportFormat; label: string }[] = [
  { format: 'workbook', label: 'Excel (.xlsx)' },
  { format: 'pdf', label: 'PDF' },
  { format: 'docx', label: 'Word (.docx)' },
];

function facultyCountOf(dataset: SupervisionDataset): number {
  return dataset.departments.reduce((sum, group) => sum + group.faculties.length, 0);
}

/** Resolve a faculty name from the workbook master (display only). */
function facultyNameOf(dataset: SupervisionDataset, facultyId: string): string {
  for (const group of dataset.departments) {
    const found = group.faculties.find((faculty) => faculty.id === facultyId);
    if (found) return found.name;
  }
  return 'Unknown faculty';
}

export function SupervisionPage() {
  const userId = useAuthStore((state) => state.user?.id) ?? 'system';
  const fileInputRef = useRef<HTMLInputElement>(null);

  const datasetsAsync = useAsync(() => listSupervisionDatasets(), []);
  const examsAsync = useAsync(() => listExamSessions(), []);
  const datasets = useMemo(() => datasetsAsync.data ?? [], [datasetsAsync.data]);
  const exams = useMemo(() => examsAsync.data ?? [], [examsAsync.data]);
  const bookableExams = useMemo(
    () => exams.filter((exam) => EXAM_STATUSES.has(exam.status)),
    [exams]
  );
  const { setData: setDatasets, reload: reloadDatasets } = datasetsAsync;

  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [selectedExamId, setSelectedExamId] = useState('');
  const [dateLabel, setDateLabel] = useState('');
  const [supervisorsPerRoom, setSupervisorsPerRoom] = useState(1);
  const [supervisorsMode, setSupervisorsMode] = useState<'1' | '2' | '3' | 'custom'>('1');
  const [customPerRoom, setCustomPerRoom] = useState<Record<string, number>>({});
  const [importing, setImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [planState, setPlanState] = useState<PlanContext | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SupervisionAllocation | null>(null);
  const [deletingAllocation, setDeletingAllocation] = useState(false);
  const [datasetDeleteOpen, setDatasetDeleteOpen] = useState(false);
  const [deletingDataset, setDeletingDataset] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);

  const dataset = useMemo(
    () => datasets.find((item) => item.id === selectedDatasetId),
    [datasets, selectedDatasetId]
  );
  const exam = useMemo(
    () => bookableExams.find((item) => item.id === selectedExamId),
    [bookableExams, selectedExamId]
  );

  // Default to the newest import once the list loads.
  useEffect(() => {
    if (!selectedDatasetId && datasets.length > 0) setSelectedDatasetId(datasets[0]!.id);
  }, [datasets, selectedDatasetId]);

  // The availability labels belong to the selected workbook.
  const effectiveDateLabel =
    dateLabel && dataset?.dates.includes(dateLabel) ? dateLabel : dataset?.dates[0] ?? '';

  const examRoomsAsync = useAsync(
    () => (exam ? getRoomsByIds(exam.rooms) : Promise.resolve([] as Room[])),
    [exam]
  );
  const examRooms = examRoomsAsync.data ?? [];

  const planRooms = useMemo(() => {
    if (!planState) return [];
    const byRoom = new Map<string, { roomName: string; block: string; supervisors: string[] }>();
    for (const entry of planState.plan.roomAssignments) {
      const key = entry.roomId;
      if (!byRoom.has(key)) {
        byRoom.set(key, { roomName: entry.roomName, block: entry.block, supervisors: [] });
      }
      byRoom.get(key)!.supervisors.push(facultyNameOf(planState.dataset, entry.facultyId));
    }
    return Array.from(byRoom.values());
  }, [planState]);

  const allocationsAsync = useAsync(
    () =>
      dataset
        ? listAllocations(dataset.id, selectedExamId || undefined)
        : Promise.resolve([] as SupervisionAllocation[]),
    [dataset?.id, selectedExamId]
  );
  const allocations = allocationsAsync.data ?? [];
  const { reload: reloadAllocations } = allocationsAsync;

  // -------------------------------------------------------------------------
  // Workbook import
  // -------------------------------------------------------------------------

  const openFilePicker = useCallback(() => fileInputRef.current?.click(), []);

  const createImport = useCallback(
    async (parsed: ParsedSupervisionWorkbook, fileHash: string, fileName: string) => {
      const facultyCount = parsed.departments.reduce((sum, group) => sum + group.faculties.length, 0);
      const created = await createSupervisionDataset({
        title: parsed.title,
        dates: parsed.dates,
        departments: parsed.departments,
        availability: parsed.availability,
        sourceFileName: fileName,
        fileHash,
      });
      await logAudit({
        userId,
        action: 'import',
        entityType: 'supervision_dataset',
        entityId: created.id,
        metadata: { facultyCount, dates: created.dates.length },
      });
      notify.success('Workbook imported', `${facultyCount} faculty across ${created.dates.length} date(s).`);
      setPendingImport(null);
      setSelectedDatasetId(created.id);
      reloadDatasets();
    },
    [reloadDatasets, userId]
  );

  const handleFileSelected = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (!file.name.toLowerCase().endsWith('.xlsx')) {
        notify.warning(
          'Unsupported workbook',
          'Import the college supervision workbook as .xlsx — legacy .xls and macro-enabled .xlsm files are rejected.'
        );
        return;
      }
      setImporting(true);
      try {
        const buffer = await file.arrayBuffer();
        const parsed = parseSupervisionWorkbook(buffer);
        const fileHash = await sha256HexOfBuffer(buffer);
        const duplicate = datasets.find((item) => item.fileHash === fileHash);
        if (duplicate) {
          setPendingImport({ dataset: parsed, fileHash, fileName: file.name, duplicate });
          return;
        }
        await createImport(parsed, fileHash, file.name);
      } catch (error) {
        notify.error('Could not import workbook', toErrorMessage(error));
      } finally {
        setImporting(false);
      }
    },
    [createImport, datasets]
  );

  const handleConfirmImport = useCallback(async () => {
    if (!pendingImport) return;
    setImporting(true);
    try {
      await createImport(pendingImport.dataset, pendingImport.fileHash, pendingImport.fileName);
    } catch (error) {
      notify.error('Could not import workbook', toErrorMessage(error));
    } finally {
      setImporting(false);
    }
  }, [createImport, pendingImport]);

  // -------------------------------------------------------------------------
  // Availability editor (optimistic; no audit per toggle to avoid log spam)
  // -------------------------------------------------------------------------

  const handleToggleAvailability = useCallback(
    async (faculty: SupervisionFaculty, label: string) => {
      if (!dataset) return;
      const previous = dataset.availability;
      const current = previous[faculty.id]?.[label] ?? false;
      const nextAvailability = { ...previous, [faculty.id]: { ...previous[faculty.id], [label]: !current } };
      setAvailabilityBusy(true);
      // Optimistic update — visible immediately, rolled back when saving fails.
      setDatasets(datasets.map((item) => (item.id === dataset.id ? { ...item, availability: nextAvailability } : item)));
      try {
        await updateSupervisionDataset(dataset.id, { availability: nextAvailability });
        logAudit({
          userId,
          action: 'update',
          entityType: 'supervision_dataset',
          entityId: dataset.id,
          // Identifiers only — no faculty names reach the audit log.
          metadata: { dateLabel: label, available: !current },
        });
        notify.success(
          'Availability updated',
          `${faculty.name} on ${label}: ${!current ? 'available' : 'unavailable'}`
        );
      } catch (error) {
        setDatasets(datasets.map((item) => (item.id === dataset.id ? { ...item, availability: previous } : item)));
        notify.error('Could not save availability', toErrorMessage(error));
      } finally {
        setAvailabilityBusy(false);
      }
    },
    [dataset, datasets, setDatasets, userId]
  );

  // -------------------------------------------------------------------------
  // Allocation plan + save
  // -------------------------------------------------------------------------

  const handleAllocate = useCallback(async () => {
    if (!dataset || !exam || !effectiveDateLabel) return;
    setPlanning(true);
    try {
      const rooms = await getRoomsByIds(exam.rooms);
      const existingLoad = await supervisionCounts(dataset.id);
      const plan = allocateSupervisors(
        dataset,
        rooms,
        effectiveDateLabel,
        existingLoad,
        supervisorsPerRoom,
        supervisorsMode === 'custom' ? customPerRoom : undefined
      );
      setPlanState({ dataset, exam, dateLabel: effectiveDateLabel, plan });
    } catch (error) {
      notify.error('Could not allocate supervisors', toErrorMessage(error));
    } finally {
      setPlanning(false);
    }
  }, [dataset, exam, effectiveDateLabel, supervisorsPerRoom, supervisorsMode, customPerRoom]);

  const handleSavePlan = useCallback(async () => {
    if (!planState) return;
    setSavingPlan(true);
    try {
      const roomCount = planState.plan.roomAssignments.length;
      const reliefCount = planState.plan.relief.length;
      const assignments: SupervisionAssignment[] = [
        ...planState.plan.roomAssignments.map((entry) => ({
          id: newId(),
          facultyId: entry.facultyId,
          kind: 'room' as const,
          roomId: entry.roomId,
          roomName: entry.roomName,
          block: entry.block,
        })),
        ...planState.plan.relief.map((entry) => ({
          id: newId(),
          facultyId: entry.facultyId,
          kind: 'relief' as const,
        })),
      ];
      const saved = await saveAllocation({
        datasetId: planState.dataset.id,
        examSessionId: planState.exam.id,
        date: planState.exam.date,
        session: planState.exam.session,
        dateLabel: planState.dateLabel,
        assignments,
        createdBy: userId,
      });
      await logAudit({
        userId,
        action: 'create',
        entityType: 'supervision_allocation',
        entityId: saved.id,
        metadata: { rooms: roomCount, relief: reliefCount, version: saved.version, dateLabel: planState.dateLabel },
      });
      notify.success('Allocation saved', `Version ${saved.version} — ${roomCount} room(s), ${reliefCount} relief duty.`);
      setPlanState(null);
      reloadAllocations();
    } catch (error) {
      notify.error('Could not save allocation', toErrorMessage(error));
    } finally {
      setSavingPlan(false);
    }
  }, [planState, reloadAllocations, userId]);

  const handleDeleteAllocation = useCallback(async () => {
    if (!deleteTarget) return;
    setDeletingAllocation(true);
    try {
      await deleteAllocation(deleteTarget.id);
      await logAudit({
        userId,
        action: 'delete',
        entityType: 'supervision_allocation',
        entityId: deleteTarget.id,
        metadata: { version: deleteTarget.version, dateLabel: deleteTarget.dateLabel },
      });
      notify.success('Allocation deleted', `Version ${deleteTarget.version} was removed.`);
      setDeleteTarget(null);
      reloadAllocations();
    } catch (error) {
      notify.error('Could not delete allocation', toErrorMessage(error));
    } finally {
      setDeletingAllocation(false);
    }
  }, [deleteTarget, reloadAllocations, userId]);

  // -------------------------------------------------------------------------
  // Exports + dataset deletion
  // -------------------------------------------------------------------------

  const handleExport = useCallback(
    async (format: ExportFormat) => {
      if (!dataset) return;
      setExporting(format);
      try {
        const allocations = await listAllocations(dataset.id);
        const blob =
          format === 'workbook'
            ? await buildSupervisionChartWorkbook(dataset, allocations)
            : format === 'pdf'
              ? await buildSupervisionChartPdf(dataset, allocations)
              : await buildSupervisionChartDocx(dataset, allocations);
        const extension = format === 'workbook' ? 'xlsx' : format;
        downloadBlob(blob, sanitizeFileName(`${dataset.title} Supervision Chart.${extension}`));
        await logAudit({
          userId,
          action: 'export',
          entityType: 'supervision_dataset',
          entityId: dataset.id,
          metadata: { format: extension, allocations: allocations.length },
        });
        notify.success('Export ready', `${dataset.title} Supervision Chart.${extension}`);
      } catch (error) {
        notify.error('Could not export supervision chart', toErrorMessage(error));
      } finally {
        setExporting(null);
      }
    },
    [dataset, userId]
  );

  const handleDeleteDataset = useCallback(async () => {
    if (!dataset) return;
    setDeletingDataset(true);
    try {
      await deleteSupervisionDataset(dataset.id);
      await logAudit({
        userId,
        action: 'delete',
        entityType: 'supervision_dataset',
        entityId: dataset.id,
        metadata: { departments: dataset.departments.length, dates: dataset.dates.length },
      });
      notify.success('Workbook deleted', `${dataset.title} was removed.`);
      setDatasetDeleteOpen(false);
      setSelectedDatasetId('');
      reloadDatasets();
    } catch (error) {
      notify.error('Could not delete workbook', toErrorMessage(error));
    } finally {
      setDeletingDataset(false);
    }
  }, [dataset, reloadDatasets, userId]);

  // -------------------------------------------------------------------------
  // Derived options + columns
  // -------------------------------------------------------------------------

  const datasetOptions = useMemo(
    () => datasets.map((item) => ({ value: item.id, label: item.title })),
    [datasets]
  );
  const examOptions = useMemo(
    () =>
      bookableExams.map((item) => ({
        value: item.id,
        label: `${item.name} — ${formatDate(item.date)} · ${item.session}`,
      })),
    [bookableExams]
  );
  const dateOptions = useMemo(
    () => (dataset?.dates ?? []).map((label) => ({ value: label, label })),
    [dataset?.dates]
  );

  const historyColumns = useMemo<TableColumn<SupervisionAllocation>[]>(
    () => [
      { key: 'date', header: 'Date', render: (value, row) => formatDate(row.date || String(value)) },
      { key: 'dateLabel', header: 'Workbook date' },
      { key: 'session', header: 'Session' },
      { key: 'version', header: 'Version', align: 'center', render: (_value, row) => <Badge tone="primary">v{row.version}</Badge> },
      {
        key: 'rooms',
        header: 'Rooms covered',
        align: 'center',
        render: (_value, row) => row.assignments.filter((entry) => entry.kind === 'room').length,
      },
      {
        key: 'relief',
        header: 'Relief',
        align: 'center',
        render: (_value, row) => row.assignments.filter((entry) => entry.kind === 'relief').length,
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (_value, row) => (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete allocation version ${row.version} of ${row.dateLabel}`}
            onClick={() => setDeleteTarget(row)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        ),
      },
    ],
    []
  );

  const hasDatasets = datasets.length > 0;

  return (
    <div>
      <PageHeader
        title="Supervisor Allocation"
        description="Import the college supervision workbook, keep faculty availability updated, and allocate supervisors to exam rooms."
        actions={
          <Button onClick={openFilePicker} loading={importing} icon={<Upload className="h-4 w-4" />}>
            Import workbook
          </Button>
        }
      />

      {/* Hidden picker — the header button opens it; only .xlsx is accepted and
          legacy .xls / macro .xlsm names are rejected before parsing. */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void handleFileSelected(file);
        }}
      />

      {datasetsAsync.error && (
        <div className="mb-4">
          <ErrorState message={datasetsAsync.error} onRetry={datasetsAsync.reload} />
        </div>
      )}

      {examsAsync.error && (
        <div className="mb-4">
          <ErrorState message={examsAsync.error} onRetry={examsAsync.reload} />
        </div>
      )}

      {!hasDatasets && !datasetsAsync.loading ? (
        <Card>
          <CardBody>
            <EmptyState
              title="No supervision workbook imported"
              description={`Import a supervision workbook in the college format ("Supervision Chart … .xlsx"). Sheet1 must carry a title row containing "Supervision" above the Sr. No. | Name of Faculty | Deparment columns, followed by one column per exam date. The ✓ marks under each date become the availability the allocation uses.`}
              icon={<Users className="h-8 w-8" />}
              action={
                <Button onClick={openFilePicker} loading={importing} icon={<Upload className="h-4 w-4" />}>
                  Import workbook
                </Button>
              }
            />
          </CardBody>
        </Card>
      ) : null}

      {hasDatasets && !dataset ? <LoadingBlock label="Loading workbook…" /> : null}

      {dataset && (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <StatCard label="Faculty" value={formatNumber(facultyCountOf(dataset))} tone="primary" hint="Faculty in the workbook" />
            <StatCard label="Departments" value={formatNumber(dataset.departments.length)} />
            <StatCard label="Dates" value={formatNumber(dataset.dates.length)} hint={`${dataset.dates[0] ?? ''}${dataset.dates.length > 1 ? ` … ${dataset.dates[dataset.dates.length - 1] ?? ''}` : ''}`} />
          </div>

          <Card className="mb-5">
            <CardHeader
              title="Workbook"
              description={`${dataset.title} • ${dataset.sourceFileName} • imported ${formatDate(dataset.importedAt)}`}
              actions={
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <Select
                    label="Workbook"
                    className="min-w-[16rem]"
                    value={selectedDatasetId}
                    options={datasetOptions}
                    onChange={(event) => setSelectedDatasetId(event.target.value)}
                  />
                  <Button variant="outline" onClick={() => setDatasetDeleteOpen(true)} icon={<Trash2 className="h-4 w-4" />}>
                    Delete
                  </Button>
                </div>
              }
            />
          </Card>

          <Card className="mb-5">
            <CardHeader
              title="Faculty availability"
              description={`Availability of ${formatNumber(facultyCountOf(dataset))} faculty member(s). Toggles save immediately.`}
            />
            <CardBody className="space-y-5">
              {dataset.departments.map((group, groupIndex) => (
                <section key={`${group.department}-${groupIndex}`} aria-labelledby={`supervision-department-${groupIndex}`}>
                  <h3 id={`supervision-department-${groupIndex}`} className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800">
                    {group.department}
                    <Badge tone="neutral">{group.faculties.length}</Badge>
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="min-w-full border-collapse text-sm">
                      <caption className="sr-only">Availability of {group.department} faculty</caption>
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                          <th scope="col" className="px-3 py-2">Sr</th>
                          <th scope="col" className="px-3 py-2">Name</th>
                          {dataset.dates.map((label) => (
                            <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 text-center">{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {group.faculties.map((faculty) => (
                          <tr key={faculty.id}>
                            <td className="px-3 py-1.5 text-center tabular-nums text-slate-500">{faculty.srNo}</td>
                            <th scope="row" className="px-3 py-1.5 text-left font-normal text-slate-700">
                              {faculty.name}
                            </th>
                            {dataset.dates.map((label) => {
                              const available = dataset.availability[faculty.id]?.[label] ?? false;
                              return (
                                <td key={label} className="px-2 py-1 text-center">
                                  <button
                                    type="button"
                                    aria-pressed={available}
                                    aria-label={`${faculty.name} available on ${label}`}
                                    className={cn(
                                      'inline-flex h-7 w-7 items-center justify-center rounded-md border text-sm font-semibold transition-colors duration-150',
                                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2',
                                      available
                                        ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                        : 'border-slate-200 bg-white text-slate-300 hover:bg-slate-50'
                                    )}
                                    disabled={availabilityBusy}
                                    onClick={() => void handleToggleAvailability(faculty, label)}
                                  >
                                    {available ? '✓' : ''}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </CardBody>
          </Card>

          <Card className="mb-5">
            <CardHeader
              title="Allocate supervisors"
              description="Pick an exam session and the workbook date label, then generate a least-loaded allocation plan."
            />
            <CardBody className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Select
                  label="Exam session"
                  value={selectedExamId}
                  options={examOptions}
                  placeholder="Select an exam"
                  onChange={(event) => setSelectedExamId(event.target.value)}
                />
                <Select
                  label="Workbook date"
                  value={effectiveDateLabel}
                  options={dateOptions}
                  placeholder="Select a date label"
                  onChange={(event) => setDateLabel(event.target.value)}
                />
                <Select
                  label="Supervisors per room"
                  value={supervisorsMode}
                  options={[
                    { value: '1', label: '1 supervisor' },
                    { value: '2', label: '2 supervisors' },
                    { value: '3', label: '3 supervisors' },
                    { value: 'custom', label: 'Custom (per day / class)...' },
                  ]}
                  onChange={(event) => {
                    const next = event.target.value as '1' | '2' | '3' | 'custom';
                    setSupervisorsMode(next);
                    if (next !== 'custom') {
                      setSupervisorsPerRoom(Number(next));
                    }
                  }}
                  hint="How many faculty to assign to each exam room."
                />
                {supervisorsMode === 'custom' && (
                  <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-800">
                        Custom faculty count per room / class
                      </p>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-500">Default:</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={supervisorsPerRoom}
                          onChange={(event) =>
                            setSupervisorsPerRoom(
                              Math.min(10, Math.max(1, Number(event.target.value) || 1))
                            )
                          }
                          aria-label="Default custom supervisors per room"
                          className="app-input w-20 py-1 text-xs"
                        />
                      </div>
                    </div>
                    {examRooms.length > 0 && (
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {examRooms.map((room) => (
                          <label
                            key={room.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                          >
                            <span className="truncate font-medium text-slate-700">
                              {room.name} ({room.block})
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={customPerRoom[room.id] ?? supervisorsPerRoom}
                              onChange={(event) => {
                                const val = Math.min(10, Math.max(1, Number(event.target.value) || 1));
                                setCustomPerRoom((prev) => ({ ...prev, [room.id]: val }));
                              }}
                              className="app-input w-16 py-1 text-xs text-center"
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-1">
                  <Button
                    onClick={() => void handleAllocate()}
                    loading={planning}
                    disabled={!exam || examRooms.length === 0}
                    icon={<Users className="h-4 w-4" />}
                  >
                    Allocate supervisors
                  </Button>
                </div>
              </div>
              <p className="text-xs text-slate-500" role="status">
                {!exam
                  ? 'Select a draft or completed exam session to see its rooms.'
                  : examRooms.length === 0
                    ? 'This exam session has no rooms assigned yet — add them in Examinations first.'
                    : `${formatNumber(examRooms.length)} room(s) will be covered, one supervisor each, least-loaded faculty first.`}
              </p>
            </CardBody>
          </Card>

          <Card className="mb-5">
            <CardHeader
              title="Allocation history"
              description={
                selectedExamId
                  ? `${formatNumber(allocations.length)} saved version(s) for the selected exam.`
                  : `${formatNumber(allocations.length)} saved version(s) across all exam sessions.`
              }
            />
            <CardBody className="p-0">
              <DataTable
                columns={historyColumns}
                rows={allocations}
                rowKey={(row) => row.id}
                loading={allocationsAsync.loading}
                dense
                caption="Saved supervision allocations"
                emptyTitle="No allocations yet"
                emptyDescription="Generate an allocation plan above and save it as an immutable version."
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Export supervision chart"
              description="Each export reflects the latest allocation version per exam session, in the college workbook layout."
            />
            <CardBody className="flex flex-wrap gap-2">
              {EXPORT_BUTTONS.map((entry) => (
                <Button
                  key={entry.format}
                  variant="outline"
                  loading={exporting === entry.format}
                  disabled={!dataset || Boolean(exporting) && exporting !== entry.format}
                  icon={entry.format === 'workbook' ? <FileSpreadsheet className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                  onClick={() => void handleExport(entry.format)}
                >
                  {entry.label}
                </Button>
              ))}
            </CardBody>
          </Card>
        </>
      )}

      {/* Allocation plan preview */}
      <Modal
        open={planState !== null}
        onClose={() => {
          if (!savingPlan) setPlanState(null);
        }}
        title="Allocation plan"
        size="lg"
        dismissible={!savingPlan}
        description={
          planState
            ? `${planState.exam.name} — ${formatDate(planState.exam.date)} · ${planState.exam.session} · workbook date "${planState.dateLabel}"`
            : undefined
        }
        footer={
          <>
            <Button variant="outline" disabled={savingPlan} onClick={() => setPlanState(null)}>
              Cancel
            </Button>
            <Button loading={savingPlan} onClick={() => void handleSavePlan()}>
              Save as version
            </Button>
          </>
        }
      >
        {planState && (
          <div className="space-y-4">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">Rooms</h3>
              <DataTable
                columns={[
                  { key: 'roomName', header: 'Room' },
                  { key: 'block', header: 'Block' },
                  {
                    key: 'supervisors',
                    header: 'Supervisors',
                    render: (value) => (value as string[]).join(', '),
                  },
                ]}
                rows={planRooms.map((room) => ({
                  roomName: room.roomName,
                  block: room.block,
                  supervisors: room.supervisors,
                }))}
                rowKey={(row) => row.roomName}
                dense
                caption="Planned room supervisors"
              />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">
                Relief duty <Badge tone="info">{planState.plan.relief.length}</Badge>
              </h3>
              {planState.plan.relief.length === 0 ? (
                <p className="text-sm text-slate-500">Every available faculty member received a room.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {planState.plan.relief.map((entry) => (
                    <Badge key={entry.facultyId} tone="info">
                      {entry.name} · {entry.department}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Saving writes a new immutable version for this exam session; earlier versions are kept for the audit trail.
            </p>
          </div>
        )}
      </Modal>

      {/* Duplicate import warning */}
      <ConfirmDialog
        open={pendingImport !== null}
        title="Workbook already imported"
        confirmLabel="Import again"
        loading={importing}
        message={
          pendingImport
            ? `This workbook was already imported as "${pendingImport.duplicate.title}" on ${formatDate(pendingImport.duplicate.importedAt)}. Import it again as a separate copy?`
            : undefined
        }
        onConfirm={() => void handleConfirmImport()}
        onCancel={() => setPendingImport(null)}
      />

      {/* Delete one allocation version */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete allocation"
        tone="danger"
        confirmLabel="Delete version"
        loading={deletingAllocation}
        message={
          deleteTarget
            ? `Delete version ${deleteTarget.version} (${formatDate(deleteTarget.date)} · ${deleteTarget.session})? This cannot be undone.`
            : undefined
        }
        onConfirm={() => void handleDeleteAllocation()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Delete the whole workbook import */}
      <ConfirmDialog
        open={datasetDeleteOpen}
        title="Delete workbook"
        tone="danger"
        confirmLabel="Delete workbook"
        loading={deletingDataset}
        message={
          dataset
            ? `Delete "${dataset.title}"? The faculty master and availability are removed. Saved allocation versions stay on record.`
            : undefined
        }
        onConfirm={() => void handleDeleteDataset()}
        onCancel={() => setDatasetDeleteOpen(false)}
      />
    </div>
  );
}
