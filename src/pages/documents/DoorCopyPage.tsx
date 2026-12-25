import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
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
import { buildRows, type FieldMeta, type RowContext } from '@/services/documents/context';
import { buildDoorCopyWorkbook } from '@/services/documents/doorCopy';
import { fillXlsxTemplate } from '@/services/documents/xlsx';
import { replaceAcademicYearInXlsxBlob } from '@/services/documents/workbookYear';
import { generateDocument } from '@/services/documents/engine';
import { listRooms } from '@/services/repositories/rooms';
import { buildDatasetRows, listDatasetOptions, listAllDatasetClassNames, type DatasetOption } from '@/services/documents/studentDatasetRows';
import { FIXED_MAX_BENCHES, FIXED_ROOM_PRESETS } from '@/services/rooms/presets';
import { getLatestArrangement } from '@/services/repositories/seating';
import { listActiveTemplates } from '@/services/repositories/templates';
import type { DocumentTemplate } from '@/types';

/**
 * Door Copy — exact college workbook layout ("26 27 DOOR COPY.xlsx"),
 * or the uploaded Door Copy template's own format when one is selected.
 *
 * One worksheet (and one preview card) per room, with 12 rows per column
 * group of BENCH | COURSE | ROLL NO.
 */

const ROWS_PER_GROUP = 12;
type Row = RowContext;

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** Render the filled uploaded workbook as a paper-style HTML preview. */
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

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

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
        <EmptyState title="No students match the selected filters" description="Select blocks or rooms to preview the door copy." />
      ) : (
        rooms.map((room) => {
          const classes = [...new Set(room.students.map((s) => s.className))]
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
            .join('/');
          const groups = Math.max(3, Math.ceil(room.students.length / ROWS_PER_GROUP));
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
  const templateState = useAsync(() => listActiveTemplates('door_copy'), []);
  const roomsState = useAsync(() => listRooms(), []);
  const datasetState = useAsync(() => listDatasetOptions(), []);
  const allDatasetClassesState = useAsync(() => listAllDatasetClassNames(), []);
  const templates = useMemo(() => templateState.data ?? [], [templateState.data]);
  const allRooms = useMemo(() => roomsState.data ?? [], [roomsState.data]);
  const arrangement = arrangementState.data;

  const [roomsSelected, setRoomsSelected] = useState<string[]>([]);
  const [datasetKey, setDatasetKey] = useState('');
  const [className, setClassName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [examName, setExamName] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [uploadedPreviewHtml, setUploadedPreviewHtml] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setExamName(exam?.name ?? '');
    setAcademicYear(settings.defaultAcademicYear ?? '');
  }, [settings.defaultAcademicYear]);

  useEffect(() => {
    setRoomsSelected([]);
    setClassName('');
  }, [exam?.id]);

  useEffect(() => {
    if (!templateId && templates.length > 0) {
      setTemplateId((templates.find((t) => t.isDefault && t.isActive) ?? templates[0]).id);
    }
  }, [templates, templateId]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === templateId),
    [templates, templateId]
  );
  const hasMappedUpload = Boolean(selectedTemplate?.sourceFileData && selectedTemplate.mapping && Object.keys(selectedTemplate.mapping.fields ?? {}).length > 0);

  const scope = useMemo(() => arrangement ? buildRows(arrangement) : [], [arrangement]);
  const datasetOptions: DatasetOption[] = useMemo(() => datasetState.data ?? [], [datasetState.data]);
  const selectedDataset = useMemo(() => datasetOptions.find((d) => d.key === datasetKey), [datasetOptions, datasetKey]);
  const classOptions = useMemo(() => {
    const names = new Set<string>([
      ...scope.map((r) => r.className).filter(Boolean),
      ...(allDatasetClassesState.data ?? []),
    ]);
    if (selectedDataset) for (const st of selectedDataset.students) if (st.className) names.add(st.className);
    return [...names].sort().map((v) => ({ value: v, label: v }));
  }, [scope, selectedDataset, allDatasetClassesState.data]);
  const roomOptions = useMemo(() => {
    const set = new Map<string, string>();
    for (const rm of allRooms as any[]) {
      const name = rm.roomNumber || rm.name || rm.id;
      if (name) set.set(name, rm.block ? `${rm.block} - ${name}` : name);
    }
    return [...set.entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true })).map(([value, label]) => ({ value, label }));
  }, [allRooms]);

  const roomList = useMemo(() => {
    const map = new Map<string, { name: string; id: string; block: string; capacity: number }>();
    for (const rm of allRooms as any[]) {
      const name = rm.roomNumber || rm.name || rm.id;
      if (!name) continue;
      map.set(name, { name, id: rm.id, block: rm.block || '', capacity: Number(rm.capacity) || FIXED_MAX_BENCHES[name.toUpperCase()] || 40 });
    }
    for (const g of FIXED_ROOM_PRESETS) {
      for (const r of g.rooms) {
        if (!map.has(r.name)) map.set(r.name, { name: r.name, id: r.name, block: g.block, capacity: r.capacity });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [allRooms]);

  const rows = useMemo(() => {
    if (selectedDataset) {
      const targets = roomsSelected.length > 0
        ? roomList.filter((r) => roomsSelected.includes(r.name))
        : roomList;
      const byRoom = buildDatasetRows(selectedDataset.students, targets, 2, className);
      return [...byRoom.values()].flat();
    }
    if (!arrangement) return [];
    return buildRows(arrangement, {
      rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
      className: className || undefined,
    });
  }, [arrangement, selectedDataset, roomList, roomsSelected, className]);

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

  const meta = useMemo(() => ({
    exam: { ...exam!, name: examName, academicYear, date: exam?.date ?? '' },
    settings,
    rows,
    room: roomsSelected[0] || undefined,
    rooms: roomsSelected.length > 0 ? roomsSelected : undefined,
    className: className || undefined,
  } as FieldMeta), [exam, examName, academicYear, settings, rows, roomsSelected, className]);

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
    if (rows.length === 0 || !arrangement) {
      notify.error('No students match the selected filters');
      return;
    }
    setBusy(true);
    try {
      if (hasMappedUpload && selectedTemplate) {
        const result = await generateDocument({
          exam: meta.exam,
          settings,
          arrangement,
          type: 'door_copy',
          template: selectedTemplate,
          generatedBy: 'Local user',
          format: selectedTemplate.sourceFormat === 'pdf' ? 'pdf' : selectedTemplate.sourceFormat === 'docx' ? 'docx' : 'xlsx',
          filters: { rooms: roomsSelected, className: className || undefined },
        });
        downloadBlob(result.blob, result.document.fileName);
      } else {
        const blob = await buildDoorCopyWorkbook(rows, meta);
        downloadBlob(blob, 'Door Copy.xlsx');
      }
      notify.success('Door copy downloaded');
    } catch (e) {
      notify.error('Could not generate door copy', toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadCombined() {
    const combinedRows = selectedDataset
      ? [...buildDatasetRows(selectedDataset.students, roomList, 2, className).values()].flat()
      : scope;
    if (combinedRows.length === 0) {
      notify.error('No students found for combined door copy');
      return;
    }
    setBusy(true);
    try {
      if (hasMappedUpload && selectedTemplate?.sourceFormat === 'xlsx') {
        const roomNames = [...new Set(combinedRows.map((r) => r.room).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const zip = new PizZip();
        for (const room of roomNames) {
          const roomRows = combinedRows.filter((r) => r.room === room);
          const blob = await replaceAcademicYearInXlsxBlob(await fillXlsxTemplate(
            base64ToArrayBuffer(selectedTemplate.sourceFileData || ''),
            roomRows,
            selectedTemplate.mapping!,
            { ...meta, rows: roomRows, room, rooms: [room] }
          ), settings.defaultAcademicYear);
          zip.file(`${room} - Door Copy.xlsx`, await blob.arrayBuffer());
        }
        downloadBlob(new Blob([zip.generate({ type: 'blob' })], { type: 'application/zip' }), 'Door Copies Combined.zip');
      } else {
        const blob = await buildDoorCopyWorkbook(combinedRows, { ...meta, rows: combinedRows });
        downloadBlob(blob, 'Door Copy Combined.xlsx');
      }
      notify.success('Combined door copy downloaded');
    } catch (e) {
      notify.error('Could not generate combined door copy', toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Door Copy"
        description="One worksheet per room in the college Door Copy format (12 rows per column group of BENCH | COURSE | ROLL NO), or your uploaded format."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=door_copy">
              <Button variant="outline" size="sm">Upload Door Copy format</Button>
            </Link>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4 mr-2" />Print preview
            </Button>
            <Button size="sm" disabled={busy || rows.length === 0} onClick={() => void handleDownload()}>
              <Download className="h-4 w-4 mr-2" />Download Door Copy
            </Button>
            <Button variant="outline" size="sm" disabled={busy || scope.length === 0} onClick={() => void handleDownloadCombined()}>
              <Download className="h-4 w-4 mr-2" />Download combined (all rooms)
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Door Copy filters" description="Choose rooms from Blocks & Rooms." />
          <CardBody className="space-y-3">
            <Select
              label="Template"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              options={[{ value: '', label: 'Built-in Door Copy format' }, ...templates.map((t) => ({ value: t.id, label: t.name || t.sourceFileName || t.id }))]}
            />
            <Select
              label="Student Database"
              value={datasetKey}
              onChange={(e) => setDatasetKey(e.target.value)}
              options={[{ value: '', label: 'Seating arrangement (default)' }, ...datasetOptions.map((d) => ({ value: d.key, label: d.label }))]}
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
              <p className="text-xs text-slate-500">Academic year: <span className="font-medium text-slate-700">{academicYear || '—'}</span> (from Settings)</p>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Door Copy Preview"
            description={hasMappedUpload
              ? `Using uploaded format: ${selectedTemplate?.name ?? ''} · ${rows.length} student(s)`
              : `${rooms.length} room sheet(s) · ${rows.length} student(s)`}
          />
          <CardBody>
            {hasMappedUpload && uploadedPreviewHtml ? (
              <div id="door-copy-preview" className="form-preview-print overflow-auto rounded border border-slate-300 bg-white p-4 text-slate-900" dangerouslySetInnerHTML={{ __html: uploadedPreviewHtml }} />
            ) : (
              <DoorCopyPreview rooms={rooms} heading={heading} examTitle={examTitle} />
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
