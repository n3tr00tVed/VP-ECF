import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Printer } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { EmptyState } from '@/components/ui/Feedback';
import { useAsync } from '@/hooks/useAsync';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { downloadBlob } from '@/utils/download';
import { formatDate, to12Hour } from '@/utils/format';
import { institutionDisplayName } from '@/utils/institution';
import { buildRows } from '@/services/documents/context';
import { buildAttendanceSheetWorkbook } from '@/services/documents/attendanceSheet';
import { getLatestArrangement } from '@/services/repositories/seating';
import { listTemplates } from '@/services/repositories/templates';

/**
 * Attendance Sheet (MSBTE Form 17 — "Format for Attendance Report").
 *
 * The UI mirrors the printed form: institute/exam/room metadata at the top,
 * followed by the 5-column attendance table (Sr No = bench number, repeated
 * for students sharing a bench) and supervisor signature footer.
 */

const FORM_HEADERS = [
  'Sr. \nNo.',
  'Exam. \nSeat No.',
  'Sr. No. of Main \nAnswer Book',
  'Sr. No. of  \nSuppliments Issued',
  'Signature of the\nCandidate',
];

function FormPreview({
  groups,
  instituteName,
  instituteCode,
  examination,
  yearCourseMaster,
  dateTime,
  blockLabel,
  subjectName,
  subjectCode,
  supervisorName,
}: {
  groups: Array<{ className: string; students: ReturnType<typeof buildRows> }>;
  instituteName: string;
  instituteCode: string;
  examination: string;
  yearCourseMaster: string;
  dateTime: string;
  blockLabel: string;
  subjectName: string;
  subjectCode: string;
  supervisorName: string;
}) {
  return (
    <div id="attendance-form-preview" className="form-preview-print space-y-6">
      {groups.length === 0 ? (
        <EmptyState title="No students match the selected filters" description="Select a block, rooms or class to preview the attendance sheet." />
      ) : (
        groups.map((group) => {
          const slotCount = Math.max(40, group.students.length);
          return (
            <div key={group.className} className="rounded border border-slate-300 bg-white p-4 text-slate-900 shadow-sm">
              <p className="text-center text-[13px]">Maharashtra State Board of Technical Education, Mumbai</p>
              <div className="mt-2 border border-slate-800 text-center text-[13px] font-bold py-1">
                Format for Attendance Report
              </div>
              <div className="mt-2 grid grid-cols-1 gap-1 text-[12px] sm:grid-cols-2">
                <div>Name of Institute: <span className="font-medium">{instituteName}</span></div>
                <div>Institute Code No.: <span className="font-medium">{instituteCode || '-'}</span></div>
                <div>Examination: <span className="font-medium">{examination}</span></div>
                <div>Year-Course-Master: <span className="font-medium">{yearCourseMaster}</span></div>
                <div>{dateTime}</div>
                <div>Examination Block No: <span className="font-medium">{blockLabel || '-'}</span></div>
                <div>Name of Subject: <span className="font-medium">{subjectName}</span></div>
                <div>Subject Code No.: <span className="font-medium">{subjectCode}</span></div>
                <div>Name of Supervisor: <span className="font-medium">{supervisorName}</span></div>
              </div>
              <div className="mt-3 overflow-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr>
                      {FORM_HEADERS.map((h, i) => (
                        <th key={i} className="border border-slate-800 px-1 py-1 text-center font-normal whitespace-pre-line align-middle">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: slotCount }, (_, i) => {
                      const student = group.students[i];
                      return (
                        <tr key={i} className="h-6">
                          <td className="border border-slate-800 px-1 text-center">{student?.bench ?? i + 1}</td>
                          <td className="border border-slate-800 px-1 text-center">{student?.registerNumber ?? ''}</td>
                          <td className="border border-slate-800 px-1" />
                          <td className="border border-slate-800 px-1" />
                          <td className="border border-slate-800 px-1" />
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-2">
                <div>No. of Main Answer Books Used: ________________</div>
                <div>No. of Suppliments Used: ________________</div>
              </div>
              <div className="mt-8 grid grid-cols-1 gap-8 text-[12px] sm:grid-cols-2">
                <div>Signature of Block Supervisor</div>
                <div>Signature of Office-In-Charge</div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

export function AttendanceSheetPage() {
  const exam = useExamStore((state) => state.selected());
  const settings = useSettingsStore((state) => state.settings);
  const arrangementState = useAsync(
    () => (exam?.id ? getLatestArrangement(exam.id) : Promise.resolve(undefined)),
    [exam?.id]
  );
  const templateState = useAsync(() => listTemplates('attendance_sheet'), []);
  const templates = useMemo(() => templateState.data ?? [], [templateState.data]);
  const arrangement = arrangementState.data;

  const [block, setBlock] = useState('');
  const [roomsSelected, setRoomsSelected] = useState<string[]>([]);
  const [className, setClassName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [supervisorName, setSupervisorName] = useState('');
  const [examination, setExamination] = useState('');
  const [examDate, setExamDate] = useState('');
  const [examTime, setExamTime] = useState('');
  const [instituteName, setInstituteName] = useState('');
  const [instituteCode, setInstituteCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setExamination(exam?.name ?? '');
    setExamDate(exam?.date ?? '');
    setExamTime(exam?.startTime ?? '');
  }, [exam?.id, exam?.name, exam?.date, exam?.startTime]);

  useEffect(() => {
    setInstituteName(institutionDisplayName(settings.institutionName));
    setInstituteCode(settings.institutionCode ?? '');
  }, [settings.institutionName, settings.institutionCode]);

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
    const set = new Map<string, string>();
    for (const r of scope) {
      if (block && r.block !== block) continue;
      if (r.room) set.set(r.room, r.room);
    }
    return [...set.keys()].sort().map((v) => ({ value: v, label: v }));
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

  const groups = useMemo(() => {
    const map = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = row.className?.trim() || 'Unassigned';
      const list = map.get(key) ?? [];
      list.push(row);
      map.set(key, list);
    }
    return [...map.entries()].map(([classNameKey, students]) => ({ className: classNameKey, students }));
  }, [rows]);

  const dateStr = formatDate(examDate || exam?.date || '');
  const timeStr = examTime ? to12Hour(examTime) : '';
  const dateTime = timeStr ? `Date: ${dateStr}  Time: ${timeStr}` : `Date: ${dateStr}  Time: `;
  const roomNames = [...new Set(rows.map((r) => r.room).filter(Boolean))].join(', ');
  const blockLabel = block ? `${block} - ${roomNames}` : roomNames;

  async function handleDownload() {
    if (rows.length === 0) {
      notify.error('No students match the selected filters');
      return;
    }
    setBusy(true);
    try {
      const meta = {
        exam: { ...exam!, name: examination, date: examDate || exam?.date || '', startTime: examTime || undefined },
        settings,
        rows,
        block: block || undefined,
        room: roomsSelected[0] || undefined,
        rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
        attendance: { subjectName, subjectCode, supervisorName, blockLabel },
      } as any;
      const blob = await buildAttendanceSheetWorkbook(rows, meta);
      const suffix = groupSuffix();
      downloadBlob(blob, `Attendance Sheet${suffix ? ` ${suffix}` : ''}.xlsx`);
      notify.success('Attendance sheet downloaded');
    } catch (e) {
      notify.error('Could not generate attendance sheet', toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function groupSuffix() {
    if (groups.length === 1) return groups[0].className;
    if (block) return block;
    return '';
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Sheet"
        description="MSBTE Form 17 — Format for Attendance Report. Sr No is the bench number; students sharing a bench share the same Sr No and the signature column stays blank."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=attendance_sheet">
              <Button variant="outline" size="sm">Upload attendance format</Button>
            </Link>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4 mr-2" />Print preview
            </Button>
            <Button size="sm" disabled={busy || rows.length === 0} onClick={() => void handleDownload()}>
              <Download className="h-4 w-4 mr-2" />Download Excel (Form 17)
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Form details & filters" description="Select rooms and fill the form header." />
          <CardBody className="space-y-3">
            <Select
              label="Template"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              options={[{ value: '', label: 'Built-in Form 17' }, ...templates.map((t) => ({ value: t.id, label: t.name || t.sourceFileName || t.id }))]}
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
              <Input label="Name of Institute" value={instituteName} onChange={(e) => setInstituteName(e.target.value)} />
              <Input label="Institute Code No." value={instituteCode} onChange={(e) => setInstituteCode(e.target.value)} />
              <Input label="Examination" value={examination} onChange={(e) => setExamination(e.target.value)} />
              <Input label="Date" type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
              <Input label="Time" type="time" value={examTime} onChange={(e) => setExamTime(e.target.value)} />
              <Input label="Name of Subject" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} placeholder="Optional" />
              <Input label="Subject Code No." value={subjectCode} onChange={(e) => setSubjectCode(e.target.value)} placeholder="Optional" />
              <Input label="Name of Supervisor" value={supervisorName} onChange={(e) => setSupervisorName(e.target.value)} placeholder="Optional" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Attendance Report Preview"
            description={`${groups.length} sheet(s) · ${rows.length} student(s)`}
          />
          <CardBody>
            <FormPreview
              groups={groups}
              instituteName={instituteName}
              instituteCode={instituteCode}
              examination={examination}
              yearCourseMaster={className || (groups.length === 1 ? groups[0].className : '')}
              dateTime={dateTime}
              blockLabel={blockLabel}
              subjectName={subjectName}
              subjectCode={subjectCode}
              supervisorName={supervisorName}
            />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
