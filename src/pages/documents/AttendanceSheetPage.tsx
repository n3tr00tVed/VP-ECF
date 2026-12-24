import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import ExcelJS from 'exceljs';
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
import { buildRows, type FieldMeta, type RowContext } from '@/services/documents/context';
import { buildAttendanceSheetWorkbook } from '@/services/documents/attendanceSheet';
import { fillXlsxTemplate } from '@/services/documents/xlsx';
import { generateDocument } from '@/services/documents/engine';
import { FIXED_ROOM_PRESETS } from '@/services/rooms/presets';
import { getLatestArrangement } from '@/services/repositories/seating';
import { listRooms } from '@/services/repositories/rooms';
import { listTemplates } from '@/services/repositories/templates';
import type { DocumentTemplate } from '@/types';

/**
 * Attendance Sheet (MSBTE Form 17 — "Format for Attendance Report").
 *
 * Uses only the uploaded Attendance Sheet template; all default rooms are
 * pre-checked and can be toggled via checkboxes.
 */

const FORM_HEADERS = [
  'Sr. \nNo.',
  'Exam. \nSeat No.',
  'Sr. No. of Main \nAnswer Book',
  'Sr. No. of  \nSuppliments Issued',
  'Signature of the\nCandidate',
];

const DEFAULT_ROOM_NAMES = FIXED_ROOM_PRESETS.flatMap((g) => g.rooms.map((r) => r.name));

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

async function renderUploadedTemplatePreview(
  template: DocumentTemplate,
  rows: RowContext[],
  meta: FieldMeta
): Promise<string> {
  const filled = await fillXlsxTemplate(
    base64ToArrayBuffer(template.sourceFileData || ''),
    rows,
    template.mapping!,
    meta
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await filled.arrayBuffer());
  const sheet = (template.mapping?.sheetName ? workbook.getWorksheet(template.mapping.sheetName) : undefined) ?? workbook.worksheets[0];
  if (!sheet) return '';
  const maxRow = Math.min(sheet.rowCount, 60);
  const maxCol = Math.min(sheet.columnCount, 16);
  const trs: string[] = [];
  for (let r = 1; r <= maxRow; r++) {
    const cells: string[] = [];
    const row = sheet.getRow(r);
    for (let c = 1; c <= maxCol; c++) {
      const value = row.getCell(c).value;
      const text = value == null ? '' : typeof value === 'object' && 'richText' in value
        ? (value as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('')
        : String(value);
      cells.push(`<td class="border border-slate-800 px-2 py-0.5 whitespace-pre">${escapeHtml(text)}</td>`);
    }
    trs.push(`<tr>${cells.join('')}</tr>`);
  }
  return `<table class="w-full border-collapse text-[12px]">${trs.join('')}</table>`;
}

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
  groups: Array<{ className: string; students: RowContext[] }>;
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
        <EmptyState title="No students match the selected filters" description="Select rooms or a class to preview the attendance sheet." />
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
  const roomsState = useAsync(() => listRooms(), []);
  const templates = useMemo(() => templateState.data ?? [], [templateState.data]);
  const savedRooms = useMemo(() => roomsState.data ?? [], [roomsState.data]);
  const arrangement = arrangementState.data;

  const roomNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const rm of savedRooms as any[]) {
      const name = rm.roomNumber || rm.name || rm.id;
      if (name) names.set(name, rm.block ? `${rm.block} - ${name}` : name);
    }
    for (const name of DEFAULT_ROOM_NAMES) {
      if (!names.has(name)) names.set(name, name);
    }
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }))
      .map(([value, label]) => ({ value, label }));
  }, [savedRooms]);

  const [roomsSelected, setRoomsSelected] = useState<string[]>(() => DEFAULT_ROOM_NAMES.slice());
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
  const [uploadedPreviewHtml, setUploadedPreviewHtml] = useState<string>('');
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
    setClassName('');
  }, [exam?.id]);

  const roomsInitRef = useRef(false);
  useEffect(() => {
    if (roomsInitRef.current || roomsState.loading || roomNames.length === 0) return;
    roomsInitRef.current = true;
    setRoomsSelected(roomNames.map((r) => r.value));
  }, [roomNames, roomsState.loading]);

  useEffect(() => {
    if (!templateId && templates.length > 0) {
      setTemplateId((templates.find((t) => t.isDefault && t.isActive) ?? templates[0]).id);
    }
  }, [templates, templateId]);

  const selectedTemplate = useMemo(() => templates.find((t) => t.id === templateId), [templates, templateId]);
  const hasMappedUpload = Boolean(
    selectedTemplate?.sourceFileData && selectedTemplate.mapping && Object.keys(selectedTemplate.mapping.fields ?? {}).length > 0
  );

  const scope = useMemo(() => arrangement ? buildRows(arrangement) : [], [arrangement]);
  const classOptions = useMemo(
    () => [...new Set(scope.map((r) => r.className).filter(Boolean))].sort().map((v) => ({ value: v, label: v })),
    [scope]
  );

  const rows = useMemo(() => {
    if (!arrangement) return [];
    return buildRows(arrangement, {
      rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
      className: className || undefined,
    });
  }, [arrangement, roomsSelected, className]);

  const groups = useMemo(() => {
    const map = new Map<string, RowContext[]>();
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
  const roomNamesForLabel = [...new Set(rows.map((r) => r.room).filter(Boolean))].join(', ');

  const meta = useMemo(() => ({
    exam: { ...exam!, name: examination, date: examDate || exam?.date || '', startTime: examTime || undefined },
    settings,
    rows,
    rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
    attendance: { subjectName, subjectCode, supervisorName, blockLabel: roomNamesForLabel },
  } as FieldMeta), [exam, examination, examDate, examTime, settings, rows, roomsSelected, subjectName, subjectCode, supervisorName, roomNamesForLabel]);

  useEffect(() => {
    let active = true;
    setUploadedPreviewHtml('');
    if (!hasMappedUpload || !selectedTemplate || rows.length === 0) return;
    void renderUploadedTemplatePreview(selectedTemplate, rows, meta)
      .then((html) => { if (active) setUploadedPreviewHtml(html); })
      .catch(() => { if (active) setUploadedPreviewHtml(''); });
    return () => { active = false; };
  }, [hasMappedUpload, selectedTemplate, rows, meta]);

  async function handleDownload() {
    if (!selectedTemplate) {
      notify.error('Upload and select an Attendance Sheet copy first');
      return;
    }
    if (rows.length === 0 || !arrangement) {
      notify.error('No students match the selected filters');
      return;
    }
    setBusy(true);
    try {
      if (hasMappedUpload) {
        const result = await generateDocument({
          exam: meta.exam,
          settings,
          arrangement,
          type: 'attendance_sheet',
          template: selectedTemplate,
          generatedBy: 'Local user',
          format: selectedTemplate.sourceFormat === 'pdf' ? 'pdf' : selectedTemplate.sourceFormat === 'docx' ? 'docx' : 'xlsx',
          filters: { rooms: roomsSelected, className: className || undefined },
        });
        downloadBlob(result.blob, result.document.fileName);
      } else {
        const blob = await buildAttendanceSheetWorkbook(rows, meta);
        downloadBlob(blob, 'Attendance Sheet.xlsx');
      }
      notify.success('Attendance sheet downloaded');
    } catch (e) {
      notify.error('Could not generate attendance sheet', toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const allRoomsChecked = roomsSelected.length === roomNames.length && roomNames.length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Sheet"
        description="MSBTE Form 17 — Format for Attendance Report using your uploaded copy. Sr No is the bench number; students sharing a bench share the same Sr No and the signature column stays blank."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=attendance_sheet">
              <Button variant="outline" size="sm">Upload attendance format</Button>
            </Link>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4 mr-2" />Print preview
            </Button>
            <Button size="sm" disabled={busy || rows.length === 0 || !selectedTemplate} onClick={() => void handleDownload()}>
              <Download className="h-4 w-4 mr-2" />Download Attendance Sheet
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Form details & filters" description="Select rooms and fill the form header." />
          <CardBody className="space-y-3">
            <Select
              label="Attendance Copy"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              options={templates.map((t) => ({ value: t.id, label: t.name || t.sourceFileName || t.id }))}
              placeholder={templates.length === 0 ? 'Upload an attendance copy' : 'Select uploaded copy'}
            />
            {templates.length === 0 && (
              <p className="text-xs text-amber-700">
                No attendance copy uploaded yet.{' '}
                <Link className="underline" to="/templates?type=attendance_sheet">Upload one</Link>.
              </p>
            )}
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Rooms (all default rooms)</label>
              <div className="max-h-52 overflow-auto rounded-md border border-slate-300 bg-white p-2 space-y-1">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={allRoomsChecked}
                    onChange={() => setRoomsSelected(allRoomsChecked ? [] : roomNames.map((r) => r.value))}
                  />
                  <span>All rooms</span>
                </label>
                {roomNames.map((opt) => {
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
            description={hasMappedUpload
              ? `Using uploaded copy: ${selectedTemplate?.name ?? ''} · ${rows.length} student(s)`
              : `${groups.length} sheet(s) · ${rows.length} student(s)`}
          />
          <CardBody>
            {hasMappedUpload && uploadedPreviewHtml ? (
              <div id="attendance-form-preview" className="form-preview-print overflow-auto rounded border border-slate-300 bg-white p-4 text-slate-900" dangerouslySetInnerHTML={{ __html: uploadedPreviewHtml }} />
            ) : (
              <FormPreview
                groups={groups}
                instituteName={instituteName}
                instituteCode={instituteCode}
                examination={examination}
                yearCourseMaster={className || (groups.length === 1 ? groups[0].className : '')}
                dateTime={dateTime}
                blockLabel={roomNamesForLabel}
                subjectName={subjectName}
                subjectCode={subjectCode}
                supervisorName={supervisorName}
              />
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
