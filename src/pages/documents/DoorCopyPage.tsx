import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Printer } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Select } from '@/components/ui/Input';
import { EmptyState } from '@/components/ui/Feedback';
import { useAsync } from '@/hooks/useAsync';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { downloadBlob } from '@/utils/download';
import { institutionDocumentHeading } from '@/utils/institution';
import { buildRows } from '@/services/documents/context';
import { buildDoorCopyWorkbook } from '@/services/documents/doorCopy';
import { getLatestArrangement } from '@/services/repositories/seating';
import { listTemplates } from '@/services/repositories/templates';

/**
 * Door Copy — exact college workbook layout ("26 27 DOOR COPY.xlsx").
 *
 * One worksheet (and one preview card) per room, with 12 rows per column
 * group of BENCH | COURSE | ROLL NO.
 */

const ROWS_PER_GROUP = 12;

type Row = ReturnType<typeof buildRows>[number];

function DoorCopyPreview({
  rooms,
  heading,
  examTitle,
}: {
  rooms: Array<{ roomName: string; students: Row[] }>;
  heading: string;
  examTitle: string;
}) {
  return (
    <div id="door-copy-preview" className="form-preview-print space-y-6">
      {rooms.length === 0 ? (
        <EmptyState title="No students match the selected filters" description="Select a block or rooms to preview the door copy." />
      ) : (
        rooms.map((room) => {
          const classes = [...new Set(room.students.map((s) => s.className))]
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
            .join('/');
          const groups = Math.max(1, Math.ceil(room.students.length / ROWS_PER_GROUP));
          return (
            <div key={room.roomName} className="rounded border border-slate-300 bg-white p-4 text-slate-900 shadow-sm">
              <p className="text-[13px] font-bold">{heading}</p>
              <p className="text-[13px] font-bold">{examTitle}</p>
              <p className="mt-3 text-[13px] font-bold">{room.roomName} ({classes})</p>
              <div className="mt-2 overflow-auto">
                <table className="border-collapse text-[12px]">
                  <thead>
                    <tr>
                      {Array.from({ length: groups }, (_, g) => (
                        <g key={g}>
                          <th className="border border-slate-800 px-2 py-1 text-center font-bold">BENCH</th>
                          <th className="border border-slate-800 px-2 py-1 text-center font-bold">COURSE</th>
                          <th className="border border-slate-800 px-2 py-1 text-center font-bold">ROLL NO</th>
                        </g>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: ROWS_PER_GROUP }, (_, i) => (
                      <tr key={i}>
                        {Array.from({ length: groups }, (_, g) => {
                          const idx = g * ROWS_PER_GROUP + i;
                          const student = room.students[idx];
                          return (
                            <g key={g}>
                              <td className="border border-slate-800 px-2 py-1 text-center">{student ? idx + 1 : ''}</td>
                              <td className="border border-slate-800 px-2 py-1">{student?.className ?? ''}</td>
                              <td className="border border-slate-800 px-2 py-1 text-center">{student?.registerNumber ?? ''}</td>
                            </g>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

export function DoorCopyPage() {
  const exam = useExamStore((state) => state.selected());
  const settings = useSettingsStore((state) => state.settings);
  const arrangementState = useAsync(
    () => (exam?.id ? getLatestArrangement(exam.id) : Promise.resolve(undefined)),
    [exam?.id]
  );
  const templateState = useAsync(() => listTemplates('door_copy'), []);
  const templates = useMemo(() => templateState.data ?? [], [templateState.data]);
  const arrangement = arrangementState.data;

  const [block, setBlock] = useState('');
  const [roomsSelected, setRoomsSelected] = useState<string[]>([]);
  const [className, setClassName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [examName, setExamName] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setExamName(exam?.name ?? '');
    setAcademicYear(exam?.academicYear ?? settings.defaultAcademicYear ?? '');
  }, [exam?.id, exam?.name, exam?.academicYear, settings.defaultAcademicYear]);

  useEffect(() => {
    setBlock('');
    setRoomsSelected([]);
    setClassName('');
  }, [exam?.id]);

  useEffect(() => {
    if (!templateId && templates.length > 0) {
      setTemplateId((templates.find((t) => t.isDefault && t.isActive) ?? templates[0]).id);
    }
  }, [templates, templateId]);

  const scope = useMemo(() => arrangement ? buildRows(arrangement) : [], [arrangement]);
  const blockOptions = useMemo(
    () => [...new Set(scope.map((r) => r.block).filter(Boolean))].sort().map((v) => ({ value: v, label: v })),
    [scope]
  );
  const roomOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of scope) {
      if (block && r.block !== block) continue;
      if (r.room) set.add(r.room);
    }
    return [...set].sort().map((v) => ({ value: v, label: v }));
  }, [scope, block]);
  const classOptions = useMemo(
    () => [...new Set(scope.map((r) => r.className).filter(Boolean))].sort().map((v) => ({ value: v, label: v })),
    [scope]
  );

  const rows = useMemo(() => {
    if (!arrangement) return [];
    return buildRows(arrangement, {
      block: block || undefined,
      rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
      className: className || undefined,
    });
  }, [arrangement, block, roomsSelected, className]);

  const rooms = useMemo(() => {
    const map = new Map<string, { roomName: string; students: Row[] }>();
    for (const row of rows) {
      let g = map.get(row.room);
      if (!g) { g = { roomName: row.room, students: [] }; map.set(row.room, g); }
      g.students.push(row);
    }
    return [...map.values()];
  }, [rows]);

  const heading = institutionDocumentHeading(settings);
  const examTitle = `SEATING ARRANGEMENT FOR ${examName.toUpperCase()} (${academicYear})`;

  async function handleDownload() {
    if (rows.length === 0) {
      notify.error('No students match the selected filters');
      return;
    }
    setBusy(true);
    try {
      const meta = {
        exam: { ...exam!, name: examName, academicYear },
        settings,
        rows,
        block: block || undefined,
        room: roomsSelected[0] || undefined,
        rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
        className: className || undefined,
      } as any;
      const blob = await buildDoorCopyWorkbook(rows, meta);
      downloadBlob(blob, 'Door Copy.xlsx');
      notify.success('Door copy downloaded');
    } catch (e) {
      notify.error('Could not generate door copy', toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Door Copy"
        description="One worksheet per room in the college Door Copy format (12 rows per column group of BENCH | COURSE | ROLL NO)."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=door_copy">
              <Button variant="outline" size="sm">Upload Door Copy format</Button>
            </Link>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4 mr-2" />Print preview
            </Button>
            <Button size="sm" disabled={busy || rows.length === 0} onClick={() => void handleDownload()}>
              <Download className="h-4 w-4 mr-2" />Download Excel (Door Copy)
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Door Copy filters" description="Select blocks, rooms or class." />
          <CardBody className="space-y-3">
            <Select
              label="Template"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              options={[{ value: '', label: 'Built-in Door Copy format' }, ...templates.map((t) => ({ value: t.id, label: t.name || t.sourceFileName || t.id }))]}
            />
            <Select
              label="Block"
              placeholder="All blocks"
              value={block}
              options={blockOptions}
              onChange={(e) => { setBlock(e.target.value); setRoomsSelected([]); }}
            />
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Rooms</label>
              <div className="max-h-40 overflow-auto rounded-md border border-slate-300 bg-white p-2 space-y-1">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={roomsSelected.length === 0} onChange={() => setRoomsSelected([])} />
                  <span>All rooms</span>
                </label>
                {roomOptions.map((opt) => {
                  const checked = roomsSelected.includes(opt.value);
                  return (
                    <label key={opt.value} className="flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={checked} onChange={(e) => {
                        setRoomsSelected((cur) => {
                          const set = new Set(cur);
                          if (e.target.checked) set.add(opt.value); else set.delete(opt.value);
                          return Array.from(set);
                        });
                      }} />
                      <span>{opt.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <Select
              label="Class"
              placeholder="All classes"
              value={className}
              options={classOptions}
              onChange={(e) => setClassName(e.target.value)}
            />
            <div className="border-t border-slate-200 pt-3 space-y-3">
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">Examination name</span>
                <input className="app-input" value={examName} onChange={(e) => setExamName(e.target.value)} />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">Academic year</span>
                <input className="app-input" value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} />
              </label>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Door Copy Preview" description={`${rooms.length} room sheet(s) · ${rows.length} student(s)`} />
          <CardBody>
            <DoorCopyPreview rooms={rooms} heading={heading} examTitle={examTitle} />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
