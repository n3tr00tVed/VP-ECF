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
import { buildAttendanceSheetGroupsWorkbook, type AttendanceCellSizes } from '@/services/documents/attendanceSheet';
import { buildAttendanceFromUploadedFormat } from '@/services/documents/attendanceSheetFromTemplate';
import { generateDocument } from '@/services/documents/engine';
import { buildDatasetRows, listDatasetOptions, type DatasetOption } from '@/services/documents/studentDatasetRows';
import { FIXED_MAX_BENCHES, FIXED_ROOM_PRESETS } from '@/services/rooms/presets';
import { getLatestArrangement } from '@/services/repositories/seating';
import { listRooms } from '@/services/repositories/rooms';
import { listSupervisionDatasets } from '@/services/repositories/supervision';
import { listTemplates } from '@/services/repositories/templates';

/**
 * Attendance Sheet (MSBTE Form 17 — "Format for Attendance Report").
 *
 * Uses only the uploaded Attendance Sheet copy; each checked room produces its
 * own sheet with "Examination Block No" replaced by that room. Student data can
 * come from the seating arrangement or a selected Student Database.
 */

const FORM_HEADERS = [
  'Sr. \nNo.',
  'Exam. \nSeat No.',
  'Sr. No. of Main \nAnswer Book',
  'Sr. No. of  \nSuppliments Issued',
  'Signature of the\nCandidate',
];

const DEFAULT_ROOM_NAMES = FIXED_ROOM_PRESETS.flatMap((g) => g.rooms.map((r) => r.name));

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

async function readTemplateCellSizes(template: any): Promise<AttendanceCellSizes | undefined> {
  try {
    if (!template?.sourceFileData || template.sourceFormat !== 'xlsx') return undefined;
    const bin = atob(template.sourceFileData);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer);
    const sheet = wb.worksheets[0];
    if (!sheet) return undefined;
    const columnWidths = [1, 2, 3, 4, 5].map((c) => Number(sheet.getColumn(c).width) || undefined);
    return {
      columnWidths: columnWidths.every((w) => w === undefined) ? undefined : columnWidths.map((w) => w ?? 12),
      headerRowHeight: sheet.getRow(9).height ? Number(sheet.getRow(9).height) : undefined,
      dataRowHeight: sheet.getRow(10).height ? Number(sheet.getRow(10).height) : undefined,
    };
  } catch { return undefined; }
}

async function renderWorkbookPreview(filledBlob: Blob): Promise<Array<{ room: string; html: string }>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await filledBlob.arrayBuffer());
  return wb.worksheets.map((sheet) => {
    const maxRow = Math.min(sheet.rowCount, 120);
    const maxCol = Math.min(Math.max(sheet.columnCount, 5), 16);
    const mergeMap = new Map<string, { colSpan: number; rowSpan: number; skip: boolean }>();
    for (const merge of sheet.model.merges ?? []) {
      const [r1, c1, r2, c2] = merge.split(':').map((part) => {
        const m = part.match(/([A-Z]+)(\d+)/);
        if (!m) return [0, 0];
        let col = 0;
        for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
        return [Number(m[2]), col];
      }) as unknown as [number, number, number, number];
      for (let r = r1; r <= Math.min(r2, maxRow); r++) {
        for (let c = c1; c <= Math.min(c2, maxCol); c++) {
          mergeMap.set(`${r}:${c}`, { colSpan: c2 - c1 + 1, rowSpan: r2 - r1 + 1, skip: !(r === r1 && c === c1) });
        }
      }
    }
    const widths = Array.from({ length: maxCol }, (_, i) => Math.round((Number(sheet.getColumn(i + 1).width) || 12) * 7 + 6));
    const trs: string[] = [];
    for (let r = 1; r <= maxRow; r++) {
      const row = sheet.getRow(r);
      const height = row.height ? Math.round(Number(row.height) * 1.333) : 24;
      const cells: string[] = [];
      for (let c = 1; c <= maxCol; c++) {
        const merge = mergeMap.get(`${r}:${c}`);
        if (merge?.skip) continue;
        const value = row.getCell(c).value;
        const text = value == null ? '' : typeof value === 'object' && 'richText' in value
          ? (value as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('')
          : typeof value === 'object' && 'text' in value
            ? String((value as ExcelJS.CellHyperlinkValue).text ?? '')
            : String(value);
        const attrs = [
          'class="border border-slate-800 px-1 py-0.5 whitespace-pre-line align-middle"',
          merge ? `colspan="${merge.colSpan}" rowspan="${merge.rowSpan}"` : '',
          String(row.getCell(c).alignment?.horizontal ?? '').includes('center') ? 'style="text-align:center"' : '',
        ].filter(Boolean).join(' ');
        cells.push(`<td ${attrs}>${escapeHtml(text)}</td>`);
      }
      trs.push(`<tr style="height:${height}px">${cells.join('')}</tr>`);
    }
    const colgroup = `<colgroup>${widths.map((w) => `<col style="width:${w}px"/>`).join('')}</colgroup>`;
    return { room: sheet.name, html: `<table class="border-collapse text-[12px]" style="font-family:Aptos Narrow,Arial Narrow,sans-serif">${colgroup}<tbody>${trs.join('')}</tbody></table>` };
  });
}

function FormPreview({
  groups,
  instituteName,
  instituteCode,
  examination,
  dateTime,
  subjectName,
  subjectCode,
  supervisorName,
  showStudentData,
  cellSizes,
}: {
  groups: Array<{ room: string; courseLabel: string; students: RowContext[] }>;
  instituteName: string;
  instituteCode: string;
  examination: string;
  dateTime: string;
  subjectName: string;
  subjectCode: string;
  supervisorName: string;
  showStudentData: boolean;
  cellSizes?: AttendanceCellSizes;
}) {
  const widths = (cellSizes?.columnWidths ?? [8, 16, 18, 20, 22]).map((w) => Math.round(w * 7 + 6));
  const headerHeightPx = Math.round((cellSizes?.headerRowHeight ?? 28) * 1.333);
  const dataHeightPx = Math.round((cellSizes?.dataRowHeight ?? 18) * 1.333);
  return (
    <div id="attendance-form-preview" className="form-preview-print space-y-6">
      {groups.length === 0 ? (
        <EmptyState title="No students match the selected filters" description="Select rooms or a student dataset to preview the attendance sheet." />
      ) : (
        groups.map((group) => {
          const slotCount = Math.max(40, group.students.length);
          return (
            <div key={group.room} className="rounded border border-slate-300 bg-white p-4 text-slate-900 shadow-sm">
              <p className="text-center text-[13px]">Maharashtra State Board of Technical Education, Mumbai</p>
              <div className="mt-2 border border-slate-800 text-center text-[13px] font-bold py-1">
                Format for Attendance Report
              </div>
              <div className="mt-2 grid grid-cols-1 gap-1 text-[12px] sm:grid-cols-2">
                <div>Name of Institute: <span className="font-medium">{instituteName}</span></div>
                <div>Institute Code No.: <span className="font-medium">{instituteCode || '-'}</span></div>
                <div>Examination: <span className="font-medium">{examination}</span></div>
                <div>Year-Course-Master: <span className="font-medium">{group.courseLabel}</span></div>
                <div>{dateTime}</div>
                <div>Examination Block No: <span className="font-medium">{group.room}</span></div>
                <div>Name of Subject: <span className="font-medium">{subjectName}</span></div>
                <div>Subject Code No.: <span className="font-medium">{subjectCode}</span></div>
                <div>Name of Supervisor: <span className="font-medium">{supervisorName}</span></div>
              </div>
              <div className="mt-3 overflow-auto">
                <table className="border-collapse text-[12px]" style={{ fontFamily: 'Aptos Narrow, Arial Narrow, sans-serif' }}>
                  <colgroup>
                    {widths.map((w, i) => <col key={i} style={{ width: `${w}px` }} />)}
                  </colgroup>
                  <thead>
                    <tr style={{ height: `${headerHeightPx}px` }}>
                      {FORM_HEADERS.map((h, i) => (
                        <th key={i} className="border border-slate-800 px-1 py-1 text-center font-normal whitespace-pre-line align-middle" style={{ height: `${headerHeightPx}px` }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: slotCount }, (_, i) => {
                      const student = group.students[i];
                      return (
                        <tr key={i} style={{ height: `${dataHeightPx}px` }}>
                          <td className="border border-slate-800 px-1 text-center" style={{ height: `${dataHeightPx}px` }}>{i + 1}</td>
                          <td className="border border-slate-800 px-1 text-center" style={{ height: `${dataHeightPx}px` }}>{student?.registerNumber ?? ''}</td>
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
              {showStudentData && group.students.length > 0 && (
                <div className="mt-6 border-t border-slate-200 pt-3">
                  <p className="mb-2 text-xs font-medium text-slate-600">Student data · {group.room} ({group.students.length})</p>
                  <div className="max-h-64 overflow-auto rounded border border-slate-200">
                    <table className="min-w-full text-xs">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-2 py-1 text-left font-medium text-slate-600">Bench</th>
                          <th className="px-2 py-1 text-left font-medium text-slate-600">Exam Seat No</th>
                          <th className="px-2 py-1 text-left font-medium text-slate-600">Name</th>
                          <th className="px-2 py-1 text-left font-medium text-slate-600">Class</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.students.map((st, i) => (
                          <tr key={i} className="border-t border-slate-100">
                            <td className="px-2 py-1">{st.bench}</td>
                            <td className="px-2 py-1">{st.registerNumber}</td>
                            <td className="px-2 py-1">{st.studentName}</td>
                            <td className="px-2 py-1">{st.className}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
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
  const datasetState = useAsync(() => listDatasetOptions(), []);
  const facultyState = useAsync(() => listSupervisionDatasets(), []);
  const templates = useMemo(() => templateState.data ?? [], [templateState.data]);
  const savedRooms = useMemo(() => roomsState.data ?? [], [roomsState.data]);
  const datasetOptions: DatasetOption[] = useMemo(() => datasetState.data ?? [], [datasetState.data]);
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
  const roomsInitRef = useRef(false);
  useEffect(() => {
    if (roomsInitRef.current || roomsState.loading || roomNames.length === 0) return;
    roomsInitRef.current = true;
    setRoomsSelected(roomNames.map((r) => r.value));
  }, [roomNames, roomsState.loading]);

  const [datasetKey, setDatasetKey] = useState('');
  const [className, setClassName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [supervisorsSelected, setSupervisorsSelected] = useState<string[]>([]);
  const [examination, setExamination] = useState('');
  const [examDate, setExamDate] = useState('');
  const [examTime, setExamTime] = useState('');
  const [instituteName, setInstituteName] = useState('');
  const [instituteCode, setInstituteCode] = useState('');
  const [uploadedPreviews, setUploadedPreviews] = useState<Array<{ room: string; html: string }>>([]);
  const [templateBlob, setTemplateBlob] = useState<Blob | null>(null);
  const [cellSizes, setCellSizes] = useState<AttendanceCellSizes | undefined>(undefined);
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

  useEffect(() => { setClassName(''); }, [exam?.id]);

  useEffect(() => {
    if (!templateId && templates.length > 0) {
      setTemplateId((templates.find((t) => t.isDefault && t.isActive) ?? templates[0]).id);
    }
  }, [templates, templateId]);

  const selectedTemplate = useMemo(() => templates.find((t) => t.id === templateId), [templates, templateId]);
  const hasMappedUpload = Boolean(
    selectedTemplate?.sourceFileData && selectedTemplate.mapping && Object.keys(selectedTemplate.mapping.fields ?? {}).length > 0
  );
  const selectedDataset = useMemo(() => datasetOptions.find((d) => d.key === datasetKey), [datasetOptions, datasetKey]);

  const faculties = useMemo(() => {
    const map = new Map<string, string>();
    for (const ds of facultyState.data ?? []) {
      for (const group of ds.departments ?? []) {
        for (const f of group.faculties ?? []) {
          map.set(f.id, `${f.name}${f.department ? ` (${f.department})` : ''}`);
        }
      }
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
  }, [facultyState.data]);
  const supervisorName = supervisorsSelected
    .map((id) => faculties.find((f) => f.value === id)?.label ?? id)
    .join(', ');

  const scope = useMemo(() => arrangement ? buildRows(arrangement) : [], [arrangement]);
  const classOptions = useMemo(() => {
    const names = new Set<string>(scope.map((r) => r.className).filter(Boolean));
    if (selectedDataset) {
      for (const st of selectedDataset.students) if (st.className) names.add(st.className);
    }
    return [...names].sort().map((v) => ({ value: v, label: v }));
  }, [scope, selectedDataset]);

  const chosenRooms = useMemo(() => {
    const map = new Map<string, { name: string; id: string; block: string; capacity: number }>();
    for (const rm of savedRooms as any[]) {
      const name = rm.roomNumber || rm.name || rm.id;
      if (name && roomsSelected.includes(name)) {
        map.set(name, {
          name,
          id: rm.id,
          block: rm.block || '',
          capacity: Number(rm.capacity) || FIXED_MAX_BENCHES[name.toUpperCase()] || 40,
        });
      }
    }
    for (const name of roomsSelected) {
      if (!map.has(name)) {
        map.set(name, { name, id: name, block: '', capacity: FIXED_MAX_BENCHES[name.toUpperCase()] || 40 });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [savedRooms, roomsSelected]);

  /** Per-room groups: Examination Block No is always the chosen room. */
  const groups = useMemo(() => {
    const datasetByRoom = selectedDataset
      ? buildDatasetRows(selectedDataset.students, chosenRooms, 2, className)
      : null;
    return chosenRooms.map((room) => {
      let students: RowContext[];
      if (datasetByRoom) {
        students = datasetByRoom.get(room.name) ?? [];
      } else {
        students = scope.filter((r) => {
          if (r.room !== room.name && r.roomId !== room.name) return false;
          if (className && !r.className.toUpperCase().startsWith(className.toUpperCase())) return false;
          return true;
        });
      }
      const courseLabel = className || [...new Set(students.map((s) => s.className).filter(Boolean))].join('/');
      return { room: room.name, courseLabel, students };
    });
  }, [chosenRooms, selectedDataset, className, scope]);

  const allRows = useMemo(() => groups.flatMap((g) => g.students), [groups]);
  const dateStr = formatDate(examDate || exam?.date || '');
  const timeStr = examTime ? to12Hour(examTime) : '';
  const dateTime = timeStr ? `Date: ${dateStr}  Time: ${timeStr}` : `Date: ${dateStr}  Time: `;

  const makeMeta = (rows: RowContext[], room: string): FieldMeta => ({
    exam: { ...exam!, name: examination, date: examDate || exam?.date || '', startTime: examTime || exam?.startTime || '' },
    settings,
    rows,
    rooms: [room],
    attendance: { subjectName, subjectCode, supervisorName, blockLabel: room },
  });

  useEffect(() => {
    let active = true;
    setCellSizes(undefined);
    void readTemplateCellSizes(selectedTemplate).then((s) => { if (active) setCellSizes(s); });
    return () => { active = false; };
  }, [selectedTemplate]);

  const useUploadedFormat = Boolean(selectedTemplate?.sourceFileData && selectedTemplate.sourceFormat === 'xlsx');
  const filledGroups = useMemo(() => groups.filter((g) => g.students.length > 0), [groups]);

  useEffect(() => {
    let active = true;
    setUploadedPreviews([]);
    setTemplateBlob(null);
    if (!useUploadedFormat || !selectedTemplate || filledGroups.length === 0) return;
    void (async () => {
      try {
        const blob = await buildAttendanceFromUploadedFormat(
          selectedTemplate.sourceFileData || '',
          filledGroups.map((g) => ({
            sheetName: g.room,
            students: g.students,
            blockLabel: g.room,
            courseLabel: g.courseLabel,
          })),
          makeMeta(allRows, filledGroups[0].room)
        );
        const previews = await renderWorkbookPreview(blob);
        if (active) { setTemplateBlob(blob); setUploadedPreviews(previews); }
      } catch { /* ignore */ }
    })();
    return () => { active = false; };
  }, [useUploadedFormat, selectedTemplate, filledGroups, allRows, examination, examDate, examTime, instituteName, instituteCode, subjectName, subjectCode, supervisorName]);

  async function handleDownload() {
    if (!selectedTemplate) {
      notify.error('Upload and select an Attendance Sheet copy first');
      return;
    }
    const filledGroups = groups.filter((g) => g.students.length > 0);
    if (filledGroups.length === 0) {
      notify.error('No students found for the selected rooms/dataset');
      return;
    }
    setBusy(true);
    try {
      if (useUploadedFormat && selectedTemplate) {
        const blob = templateBlob ?? await buildAttendanceFromUploadedFormat(
          selectedTemplate.sourceFileData || '',
          filledGroups.map((g) => ({
            sheetName: g.room,
            students: g.students,
            blockLabel: g.room,
            courseLabel: g.courseLabel,
          })),
          makeMeta(allRows, filledGroups[0].room)
        );
        downloadBlob(blob, 'Attendance Sheet.xlsx');
      } else if (hasMappedUpload && arrangement) {
        for (const g of filledGroups) {
          const result = await generateDocument({
            exam: makeMeta(g.students, g.room).exam,
            settings,
            arrangement,
            type: 'attendance_sheet',
            template: selectedTemplate,
            generatedBy: 'Local user',
            format: selectedTemplate.sourceFormat === 'pdf' ? 'pdf' : 'docx',
            filters: { rooms: [g.room], className: className || undefined },
          });
          downloadBlob(result.blob, `${g.room} - ${result.document.fileName}`);
        }
      } else {
        const blob = await buildAttendanceSheetGroupsWorkbook(
          filledGroups.map((g) => ({
            sheetName: g.room,
            students: g.students,
            blockLabel: g.room,
            courseLabel: g.courseLabel,
          })),
          makeMeta(allRows, filledGroups[0].room),
          cellSizes
        );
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
        description="Uses your uploaded Attendance Sheet copy. Each checked room becomes its own sheet with Examination Block No set to that room; Sr No runs 1…N; choose a Student Database to build attendance from."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=attendance_sheet">
              <Button variant="outline" size="sm">Upload attendance format</Button>
            </Link>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4 mr-2" />Print preview
            </Button>
            <Button size="sm" disabled={busy || allRows.length === 0 || !selectedTemplate} onClick={() => void handleDownload()}>
              <Download className="h-4 w-4 mr-2" />Download Attendance Sheet
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Form details & filters" description="Select rooms and student data." />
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
            <Select
              label="Student Database"
              value={datasetKey}
              onChange={(e) => setDatasetKey(e.target.value)}
              options={[{ value: '', label: 'Seating arrangement (default)' }, ...datasetOptions.map((d) => ({ value: d.key, label: d.label }))]}
            />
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
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">Allocate Supervisors</label>
                <div className="max-h-40 overflow-auto rounded-md border border-slate-300 bg-white p-2 space-y-1">
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={faculties.length > 0 && supervisorsSelected.length === faculties.length}
                      onChange={() => setSupervisorsSelected(supervisorsSelected.length === faculties.length ? [] : faculties.map((f) => f.value))}
                    />
                    <span>All faculties</span>
                  </label>
                  {faculties.map((f) => {
                    const checked = supervisorsSelected.includes(f.value);
                    return (
                      <label key={f.value} className="flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={checked} onChange={(e) => {
                          setSupervisorsSelected((cur) => {
                            const set = new Set(cur);
                            if (e.target.checked) set.add(f.value); else set.delete(f.value);
                            return Array.from(set);
                          });
                        }} />
                        <span>{f.label}</span>
                      </label>
                    );
                  })}
                  {faculties.length === 0 && <div className="text-xs text-slate-500">No faculties uploaded in Supervision</div>}
                </div>
              </div>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Attendance Report Preview"
            description={useUploadedFormat
              ? `Using uploaded copy (all cells preserved): ${selectedTemplate?.name ?? ''} · ${allRows.length} student(s)`
              : `${groups.filter((g) => g.students.length > 0).length} room sheet(s) · ${allRows.length} student(s)`}
          />
          <CardBody>
            {useUploadedFormat && uploadedPreviews.length > 0 ? (
              <div className="form-preview-print space-y-6">
                {uploadedPreviews.map((p) => (
                  <div key={p.room}>
                    <p className="mb-1 text-xs font-medium text-slate-600">{p.room}</p>
                    <div className="overflow-auto rounded border border-slate-300 bg-white p-4 text-slate-900" dangerouslySetInnerHTML={{ __html: p.html }} />
                  </div>
                ))}
              </div>
            ) : (
              <FormPreview
                groups={groups}
                instituteName={instituteName}
                instituteCode={instituteCode}
                examination={examination}
                dateTime={dateTime}
                subjectName={subjectName}
                subjectCode={subjectCode}
                supervisorName={supervisorName}
                showStudentData={Boolean(selectedDataset)}
                cellSizes={cellSizes}
              />
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
