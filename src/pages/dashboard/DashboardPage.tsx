import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  DoorOpen,
  FileText,
  GraduationCap,
  LayoutGrid,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';

import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { DataTable } from '@/components/ui/Table';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAsync } from '@/hooks/useAsync';
import { useExamStore } from '@/stores/useExamStore';
import { listAuditLogs } from '@/services/audit';
import { listDocuments } from '@/services/repositories/documents';
import { listActiveRooms, listRooms } from '@/services/repositories/rooms';
import { getLatestArrangement } from '@/services/repositories/seating';
import { countStudents, listDatasets } from '@/services/repositories/students';
import { listTemplates } from '@/services/repositories/templates';
import type { AuditLog, DocumentTemplate, ExamSessionStatus, StudentDataset, TableColumn } from '@/types';
import { formatDate, formatDateTime, formatNumber, to12Hour } from '@/utils/format';
import { Rocket, Sparkles } from 'lucide-react';

const AutoSetupWizard = lazy(() =>
  import('@/components/setup/AutoSetupWizard').then(module => ({ default: module.AutoSetupWizard }))
);

const EXAM_LINKS: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/seating', label: 'Seating chart', icon: LayoutGrid },
  { to: '/gate-copy', label: 'Gate copy', icon: ShieldCheck },
  { to: '/door-copy', label: 'Door copy', icon: DoorOpen },
  { to: '/attendance', label: 'Attendance sheet', icon: CalendarCheck },
  { to: '/documents', label: 'All documents', icon: FileText },
];

const WORKFLOW: { step: number; title: string; description: string; to: string; linkLabel: string }[] = [
  {
    step: 1,
    title: 'Create an examination',
    description: 'Define the term, session, dates and rooms.',
    to: '/examinations',
    linkLabel: 'Examinations',
  },
  {
    step: 2,
    title: 'Import students',
    description: 'Upload the student list for the examination dataset.',
    to: '/students',
    linkLabel: 'Students',
  },
  {
    step: 3,
    title: 'Configure rooms',
    description: 'Set up blocks, rooms and capacities.',
    to: '/rooms',
    linkLabel: 'Blocks & Rooms',
  },
  {
    step: 4,
    title: 'Generate seating',
    description: 'Assign students to rooms deterministically.',
    to: '/seating',
    linkLabel: 'Seating chart',
  },
  {
    step: 5,
    title: 'Generate documents',
    description: 'Produce gate copies, door copies and attendance sheets.',
    to: '/documents',
    linkLabel: 'Documents',
  },
];

function statusTone(status: ExamSessionStatus): BadgeTone {
  switch (status) {
    case 'completed':
      return 'success';
    default:
      return 'neutral';
  }
}

const ACTIVITY_COLUMNS: TableColumn<AuditLog>[] = [
  { key: 'timestamp', header: 'When', render: (_value, row) => formatDateTime(row.timestamp) },
  { key: 'action', header: 'Action', render: (_value, row) => <Badge tone="neutral">{row.action}</Badge> },
  { key: 'entityType', header: 'Entity', render: (_value, row) => row.entityType },
];

export function DashboardPage() {
  const navigate = useNavigate();
  const [autoOpen, setAutoOpen] = useState(false);
  const exams = useExamStore((state) => state.exams);
  const examsLoading = useExamStore((state) => state.loading);
  const selectedExamId = useExamStore((state) => state.selectedExamId);
  const loadExams = useExamStore((state) => state.load);

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  const selectedExam = useMemo(
    () => exams.find((exam) => exam.id === selectedExamId),
    [exams, selectedExamId]
  );

  const overview = useAsync(async () => {
    const [datasets, totalStudents, rooms, activeRooms, documents, templates, activity] = await Promise.all([
      listDatasets(),
      countStudents(),
      listRooms(),
      listActiveRooms(),
      listDocuments(),
      listTemplates(),
      listAuditLogs({ limit: 8 }),
    ]);
    return { datasets, totalStudents, rooms, activeRooms, documents, templates, activity };
  }, []);

  const examDetail = useAsync(async () => {
    if (!selectedExamId) return null;
    const [arrangement, documents] = await Promise.all([
      getLatestArrangement(selectedExamId),
      listDocuments(selectedExamId),
    ]);
    return { arrangement, documents };
  }, [selectedExamId]);

  const data = overview.data;

  function refresh() {
    void loadExams();
    overview.reload();
    examDetail.reload();
  }

  useEffect(() => {
    const onFocus = () => refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const header = (
    <PageHeader
      title="Dashboard"
      description="Overview of examinations, student data, rooms, seating and generated documents."
      actions={
        <Button variant="outline" size="sm" onClick={refresh}>
          Refresh
        </Button>
      }
    />
  );

  if (overview.loading && !data) {
    return (
      <>
        {header}
        <LoadingBlock label="Loading dashboard…" />
      </>
    );
  }

  if (overview.error && !data) {
    return (
      <>
        {header}
        <ErrorState message={overview.error} onRetry={overview.reload} />
      </>
    );
  }

  const outdatedCount = data ? data.documents.filter((document) => document.status === 'outdated').length : 0;
  const detail = examDetail.data ?? null;
  const arrangement = detail?.arrangement;
  const currentExamDocs = detail?.documents ?? [];
  const showOnboarding = !examsLoading && exams.length === 0;

  return (
    <>
      {header}

      <Card className="mb-4 overflow-hidden border-emerald-200 bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 text-white shadow-lg">
        <CardBody className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wide">
              <Sparkles className="h-3.5 w-3.5" /> New
            </div>
            <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-4xl">Auto Setup</h2>
            <p className="mt-1 max-w-2xl text-base md:text-lg text-emerald-50">
              Upload your files once and let the system handle mapping, formats, rooms, timetable, supervisors, exam creation, seating, and document generation automatically.
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-sm text-emerald-50/95">
              <span className="rounded-full bg-white/15 px-3 py-1.5">1. Upload file</span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">2. Select sheets</span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">3. Add all formats</span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">4. Rooms</span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">5. Time Table</span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">6. Supervisors</span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">7. Exam</span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">8. Review & run</span>
            </div>
          </div>
          <div className="shrink-0">
            <Button onClick={() => setAutoOpen(true)} className="bg-white text-emerald-700 hover:bg-emerald-50 font-semibold shadow-md">
              <Rocket className="h-4 w-4 mr-2" /> Start Auto Setup
            </Button>
            <p className="mt-2 text-[11px] text-emerald-50/90">Student files and format files are saved in Templates.</p>
          </div>
        </CardBody>
      </Card>

      {autoOpen && (
        <Suspense fallback={null}>
          <AutoSetupWizard open={autoOpen} onClose={() => setAutoOpen(false)} onCompleted={refresh} />
        </Suspense>
      )}

      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <button type="button" onClick={() => navigate('/examinations')} className="text-left transition-transform hover:-translate-y-0.5">
          <StatCard
            label="Examinations"
            value={formatNumber(exams.length)}
            hint={selectedExam ? `Selected: ${selectedExam.name}` : 'None selected'}
          />
        </button>
        <button type="button" onClick={() => navigate('/students')} className="text-left transition-transform hover:-translate-y-0.5">
          <StatCard
            label="Student datasets"
            value={formatNumber(data?.datasets.length ?? 0)}
            hint={`${formatNumber(data?.totalStudents ?? 0)} students`}
          />
        </button>
        <button type="button" onClick={() => navigate('/rooms')} className="text-left transition-transform hover:-translate-y-0.5">
          <StatCard
            label="Rooms"
            value={`${formatNumber(data?.activeRooms.length ?? 0)} / ${formatNumber(data?.rooms.length ?? 0)}`}
            hint="Active / total"
          />
        </button>
        <button type="button" onClick={() => navigate('/documents')} className="text-left transition-transform hover:-translate-y-0.5">
          <StatCard label="Documents generated" value={formatNumber(data?.documents.length ?? 0)} tone="primary" />
        </button>
        <button type="button" onClick={() => navigate('/documents')} className="text-left transition-transform hover:-translate-y-0.5">
          <StatCard
            label="Outdated documents"
            value={formatNumber(outdatedCount)}
            tone={outdatedCount > 0 ? 'warning' : 'default'}
            hint={outdatedCount > 0 ? 'Regenerate after seating changes' : 'All up to date'}
          />
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {showOnboarding ? (
          <Card className="lg:col-span-2">
            <CardHeader
              title="Get started"
              description="There are no examinations yet. Follow these five steps to produce your first examination pack."
            />
            <CardBody>
              <ol className="space-y-3">
                {WORKFLOW.map((item) => (
                  <li key={item.step} className="flex items-start gap-3">
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-50 text-xs font-semibold text-primary-700"
                      aria-hidden="true"
                    >
                      {item.step}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-medium text-slate-800">{item.title}</p>
                      <p className="text-sm text-slate-500">{item.description}</p>
                    </div>
                    <Link
                      to={item.to}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary-700 hover:underline"
                    >
                      {item.linkLabel}
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        ) : (
          <Card className="lg:col-span-2">
            <CardHeader
              title="Current examination"
              description={selectedExam ? undefined : 'No examination selected yet.'}
              actions={
                selectedExam ? <Badge tone={statusTone(selectedExam.status)}>{selectedExam.status}</Badge> : undefined
              }
            />
            <CardBody className="space-y-4">
              {selectedExam ? (
                <>
                  <div>
                    <p className="text-xl font-semibold text-slate-900">{selectedExam.name}</p>
                    <p className="mt-0.5 text-base text-slate-600">
                      {formatDate(selectedExam.date)} · {selectedExam.session} · {to12Hour(selectedExam.startTime)}–
                      {to12Hour(selectedExam.endTime)}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-500">
                      Academic year {selectedExam.academicYear} · Semester {selectedExam.semester} ·{' '}
                      {selectedExam.examType}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span>
                      Arrangement version:{' '}
                      <span className="font-medium text-slate-800">
                        {arrangement ? `v${arrangement.version}` : 'none yet'}
                      </span>
                    </span>
                    <span>
                      Documents: <span className="font-medium text-slate-800">{formatNumber(currentExamDocs.length)}</span>
                    </span>
                    {arrangement && (
                      <span>
                        Students placed:{' '}
                        <span className="font-medium text-slate-800">{formatNumber(arrangement.seaters.length)}</span>
                      </span>
                    )}
                  </div>

                  {!examDetail.loading && !arrangement && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
                      <p className="font-medium">No seating arrangement yet</p>
                      <p className="mt-0.5 text-xs">
                        Generate a seating arrangement before producing gate copies, door copies or attendance sheets.
                      </p>
                      <Button variant="primary" size="sm" className="mt-2" onClick={() => navigate('/seating')}>
                        Generate seating arrangement
                      </Button>
                    </div>
                  )}

                  <div>
                    <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Quick links</p>
                    <div className="flex flex-wrap gap-2">
                      {EXAM_LINKS.map((link) => (
                        <Link
                          key={link.to}
                          to={link.to}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <link.icon className="h-3.5 w-3.5" aria-hidden="true" />
                          {link.label}
                        </Link>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-600">
                  Select an examination to see its seating and documents.{' '}
                  <Link to="/examinations" className="font-medium text-primary-700 hover:underline">
                    Manage examinations
                  </Link>
                </p>
              )}
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Quick actions" description="Jump to the most frequent tasks." />
          <CardBody className="flex flex-col gap-2">
            <Button
              variant="primary"
              className="w-full justify-center"
              onClick={() => navigate('/examinations')}
              icon={<GraduationCap className="h-4 w-4" />}
            >
              New examination
            </Button>
            <Button variant="outline" className="w-full justify-center" onClick={() => navigate('/students')} icon={<Users className="h-4 w-4" />}>
              Import students
            </Button>
            <Button variant="outline" className="w-full justify-center" onClick={() => navigate('/rooms')} icon={<Building2 className="h-4 w-4" />}>
              Configure rooms
            </Button>
            <Button variant="outline" className="w-full justify-center" onClick={() => navigate('/templates')} icon={<FileText className="h-4 w-4" />}>
              Upload template
            </Button>
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Student datasets"
            description="Imported student lists available for seating and document generation."
            actions={
              <Link to="/students" className="text-xs font-medium text-primary-700 hover:underline">
                Manage students
              </Link>
            }
          />
          <CardBody>
            <DataTable<StudentDataset>
              columns={[
                { key: 'name', header: 'Dataset', render: (_v, row) => <span className="font-medium text-slate-900">{row.name}</span> },
                { key: 'academicYear', header: 'Term', render: (_v, row) => `${row.academicYear} · Sem ${row.semester}` },
                { key: 'totalStudents', header: 'Students', render: (_v, row) => formatNumber(row.totalStudents) },
                { key: 'uploadedAt', header: 'Imported', render: (_v, row) => formatDate(row.uploadedAt) },
              ]}
              rows={data?.datasets ?? []}
              rowKey={(row) => row.id}
              emptyTitle="No student datasets yet"
              emptyDescription="Import an Excel student list on the Students page to populate seating and documents."
              caption="Imported student datasets"
            />
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Fed templates & document reflection"
            description="Uploaded templates automatically fill with your student dataset and seating data."
            actions={
              <Link to="/templates" className="text-xs font-medium text-primary-700 hover:underline">
                Manage templates
              </Link>
            }
          />
          <CardBody>
            <DataTable<DocumentTemplate>
              columns={[
                { key: 'name', header: 'Template', render: (_v, row) => <span className="font-medium text-slate-900">{row.name}</span> },
                { key: 'type', header: 'Document type', render: (_v, row) => <Badge tone="neutral">{row.type.replace(/_/g, ' ')}</Badge> },
                { key: 'sourceFormat', header: 'Format', render: (_v, row) => row.sourceFormat.toUpperCase() },
                {
                  key: 'isActive',
                  header: 'Status',
                  render: (_v, row) => (
                    <Badge tone={row.isActive ? 'success' : 'neutral'}>
                      {row.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  ),
                },
              ]}
              rows={data?.templates ?? []}
              rowKey={(row) => row.id}
              emptyTitle="No templates uploaded yet"
              emptyDescription="Upload a .docx, .xlsx, or .pdf template on the Templates page to reflect student data into documents."
              caption="Uploaded document templates"
            />
          </CardBody>
        </Card>
      </div>

      <div className="mt-4">
        <Card>
          <CardHeader
            title="Recent activity"
            description="The last audit entries. No student personal data is recorded here."
          />
          <CardBody>
            <DataTable
              columns={ACTIVITY_COLUMNS}
              rows={data?.activity ?? []}
              rowKey={(row) => row.id}
              emptyTitle="No activity yet"
              emptyDescription="Account and data changes will appear here."
              caption="Recent audit activity"
            />
          </CardBody>
        </Card>
      </div>
    </>
  );
}
