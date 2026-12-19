import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, FileSpreadsheet, Sparkles, Wand2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { Input, Select } from '@/components/ui/Input';
import { useAsync } from '@/hooks/useAsync';
import { readWorkbook, readSheetRows } from '@/services/excel/parser';
import { autoMapColumns, type TargetField } from '@/services/excel/mapping';
import { validateImportRows } from '@/services/excel/validation';
import { createDataset, getAllStudentsForDataset } from '@/services/repositories/students';
import { createRoom, listRooms } from '@/services/repositories/rooms';
import { createExamSession } from '@/services/repositories/exams';
import { generateSeating } from '@/services/seating/engine';
import { saveArrangement, getLatestArrangement } from '@/services/repositories/seating';
import { generateDocument, downloadDocument } from '@/services/documents/engine';
import { createTemplate, listTemplates } from '@/services/repositories/templates';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import type { DocumentTemplate, Room } from '@/types';
import { FIXED_ROOM_PRESETS } from '@/services/rooms/presets';
import { DEPARTMENT_OPTIONS, DIVISION_OPTIONS } from '@/utils/departments';

type Step = 'upload' | 'sheets' | 'formats' | 'rooms' | 'exam' | 'review';

type Props = {
  open: boolean;
  onClose: () => void;
  onCompleted: () => void;
};

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export function AutoSetupWizard({ open, onClose, onCompleted }: Props) {
  const loadExams = useExamStore((s) => s.load);
  const selectExam = useExamStore((s) => s.select);
  const settings = useSettingsStore((s) => s.settings);

  const [step, setStep] = useState<Step>('upload');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [files, setFiles] = useState<File[]>([]);
  const file = files[0] ?? null;
  const [mapping, setMapping] = useState<Record<string, TargetField | ''>>({});
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [sheetName, setSheetName] = useState<string>('');
  const [sheets, setSheets] = useState<{ name: string; headers: string[]; rows: Record<string, string>[] }[]>([]);
  const [importMode, setImportMode] = useState<'single' | 'all'>('single');
  const [datasetName, setDatasetName] = useState('Auto Setup Students');
  const [formatFiles, setFormatFiles] = useState<File[]>([]);


  const ROOM_PRESETS = FIXED_ROOM_PRESETS;
  const [selectedPresetRooms, setSelectedPresetRooms] = useState<Record<string, boolean>>(() => {
    const m: Record<string, boolean> = {};
    for (const g of ROOM_PRESETS) for (const r of g.rooms) m[`${g.block}__${r.name}`] = true;
    return m;
  });
  const [presetRoomConfig, setPresetRoomConfig] = useState<Record<string, { benches: number; className: string }>>(() => {
    const m: Record<string, { benches: number; className: string }> = {};
    for (const g of ROOM_PRESETS) for (const r of g.rooms) m[`${g.block}__${r.name}`] = { benches: r.capacity, className: '' };
    return m;
  });

  const [examName, setExamName] = useState('New Examination');
  const [examDate, setExamDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [session, setSession] = useState<'morning' | 'afternoon'>('morning');
  const [department, setDepartment] = useState('');
  const [division, setDivision] = useState('');

  const roomsAsync = useAsync(() => listRooms(), []);
  const existingRooms = roomsAsync.data ?? [];
  const templatesAsync = useAsync(() => listTemplates(), []);
  const hasTemplates = (templatesAsync.data ?? []).length > 0;

  useEffect(() => {
    if (open) {
      templatesAsync.reload();
      roomsAsync.reload();
    }
  }, [open]);

  // If templates already exist, skip format upload step automatically.
  useEffect(() => {
    if (open && hasTemplates && step === 'formats' && formatFiles.length === 0) {
      setStep('rooms');
    }
  }, [open, hasTemplates, step, formatFiles.length]);

  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setBusy(false);
    setError(null);
    setFiles([]);
    setMapping({});
    setHeaders([]);
    setRows([]);
    setSheetName('');
    setSheets([]);
    setImportMode('single');
    setFormatFiles([]);
  }, [open]);

  const validation = useMemo(() => {
    if (importMode === 'all') {
      if (sheets.length === 0) return null;
      let totalRows = 0, validRows = 0, invalidRows = 0;
      const students: any[] = [];
      for (const sh of sheets) {
        const m = autoMapColumns(sh.headers);
        const v = validateImportRows(sh.rows, m, [], { skipDuplicates: true });
        totalRows += v.totalRows;
        validRows += v.validRows;
        invalidRows += v.invalidRows;
        students.push(...v.students);
      }
      return { totalRows, validRows, invalidRows, students } as any;
    }
    if (!rows.length || !headers.length) return null;
    return validateImportRows(rows, mapping, [], { skipDuplicates: true });
  }, [importMode, sheets, rows, headers, mapping]);

  const availableClasses = useMemo<string[]>(() => {
    const students = (validation as any)?.students ?? [];
    return ([...new Set(students.map((s: any) => String(s.className || '')).filter(Boolean))] as string[])
      .sort((a, b) => a.localeCompare(b));
  }, [validation]);

  function loadSheet(sheet: { name: string; headers: string[]; rows: Record<string, string>[] }) {
    setHeaders(sheet.headers);
    setRows(sheet.rows);
    setMapping(autoMapColumns(sheet.headers));
    setSheetName(sheet.name);
  }

  async function handleFiles(selected: File[]) {
    setError(null);
    setFiles(selected);
    if (selected.length === 0) return;
    setBusy(true);
    try {
      const loaded: { name: string; headers: string[]; rows: Record<string, string>[] }[] = [];
      for (const f of selected) {
        const parsed = await readWorkbook(f);
        for (const sh of parsed.sheets) {
          loaded.push({
            name: selected.length > 1 ? `${f.name.replace(/\.[^.]+$/, '')} — ${sh.name}` : sh.name,
            headers: sh.headers,
            rows: readSheetRows(parsed.workbook, sh.name),
          });
        }
      }
      if (loaded.length === 0) throw new Error('No worksheet found in the selected file(s).');
      setSheets(loaded);
      setImportMode('single'); // if many sheets, ask user to choose single or all
      loadSheet(loaded[0]);
      setDatasetName((selected[0]?.name.replace(/\.[^.]+$/, '') || 'Auto Setup Students') + (selected.length > 1 ? ' (Multiple Files)' : ''));

      // If only one sheet total, keep it as default for all rooms by prefilling class when detectable.
      if (loaded.length === 1) {
        const only = loaded[0];
        const mapped = autoMapColumns(only.headers);
        const v = validateImportRows(only.rows, mapped, [], { skipDuplicates: true } as any);
        const classes = [...new Set(((v as any).students || []).map((s: any) => String(s.className || '')).filter(Boolean))] as string[];
        const defaultClass = classes.length === 1 ? classes[0] : '';
        if (defaultClass) {
          setPresetRoomConfig((prev) => {
            const next = { ...prev };
            for (const k of Object.keys(next)) next[k] = { ...next[k], className: next[k].className || defaultClass };
            return next;
          });
        }
      }
    } catch (e) {
      setError(toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveUploadedAsTemplate(selected: File, type: DocumentTemplate['type'] = 'source_file') {
    const ext = (selected.name.split('.').pop() || '').toLowerCase();
    if (!['xlsx', 'docx', 'pdf'].includes(ext)) {
      throw new Error(`Unsupported format file type: .${ext || 'unknown'}`);
    }
    if (selected.size > 20 * 1024 * 1024) {
      throw new Error(`Format file "${selected.name}" is larger than 20 MB.`);
    }
    const base64 = await toBase64(selected);
    const format = ext === 'pdf' ? 'pdf' : ext === 'docx' ? 'docx' : 'xlsx';
    const template: Omit<DocumentTemplate, 'id' | 'createdAt' | 'updatedAt'> = {
      name: selected.name.replace(/\.[^.]+$/, '') || 'Uploaded File',
      type,
      sourceFormat: format as any,
      sourceFileName: selected.name,
      sourceFileData: base64,
      fields: [],
      mapping: { fields: {} },
      detectedPlaceholders: [],
      version: 1,
      isDefault: false,
      isActive: true,
      isProvisional: false,
    };
    await createTemplate(template);
  }

  function guessTemplateType(name: string): DocumentTemplate['type'] {
    const n = name.toLowerCase();
    if (n.includes('door')) return 'door_copy';
    if (n.includes('gate')) return 'gate_copy';
    if (n.includes('attendance') || n.includes('attendence')) return 'attendance_sheet';
    if (n.includes('supervision')) return 'supervision_chart';
    if (n.includes('qpaper') || n.includes('question')) return 'question_paper';
    if (n.includes('seating')) return 'seating_chart';
    return 'source_file';
  }

  async function runAutoSetup() {
    if (files.length === 0) { setError('Upload at least one student Excel file first.'); return; }
    if (!validation || validation.validRows === 0) { setError('No valid student rows found. Check column mapping.'); return; }
    if (formatFiles.length > 20) { setError('Too many format files selected (max 20).'); return; }
    const tooLarge = formatFiles.find((f) => f.size > 20 * 1024 * 1024);
    if (tooLarge) { setError(`Format file "${tooLarge.name}" is larger than 20 MB.`); return; }
    setBusy(true);
    setError(null);
    try {
      for (const f of files) {
        try { await saveUploadedAsTemplate(f, 'source_file'); } catch { /* non-fatal for student source */ }
      }
      for (const f of formatFiles) {
        await saveUploadedAsTemplate(f, guessTemplateType(f.name)); // strict: validates type/size
      }

      const baseName = datasetName.trim() || 'Auto Setup Students';
      const academicYear = settings.defaultAcademicYear || '2025-2026';
      const semester = settings.defaultSemester || 1;

      // When all sheets are selected, save each sheet as its own dataset (separately)
      // so every sheet is added to the student database individually.
      if (importMode === 'all' && sheets.length > 1) {
        for (const sh of sheets) {
          const m = autoMapColumns(sh.headers);
          const v = validateImportRows(sh.rows, m, [], { skipDuplicates: true });
          if (v.validRows === 0) continue;
          await createDataset({
            name: `${baseName} — ${sh.name}`,
            academicYear,
            semester,
            fileName: file.name,
            fileHash: `${file.name}-${file.size}-${file.lastModified}-${sh.name}`,
            students: (v.students || []).map((s: any) => ({ ...s, department: s.department || department || undefined, division: s.division || division || undefined })),
          });
        }
      }

      const finalStudents = (validation.students || []).map((s: any) => ({
        ...s,
        department: s.department || department || undefined,
        division: s.division || division || undefined,
      }));

      // Combined dataset used for this exam setup (all selected sheets together).
      const ds = await createDataset({
        name: importMode === 'all' && sheets.length > 1 ? `${baseName} (All Sheets)` : baseName,
        academicYear,
        semester,
        fileName: file.name,
        fileHash: `${file.name}-${file.size}-${file.lastModified}`,
        students: finalStudents,
      });

      let rooms: Room[] = existingRooms;
      if (rooms.length === 0) {
        const created: Room[] = [];

        const selected = ROOM_PRESETS.flatMap((g) => g.rooms
          .filter((r) => selectedPresetRooms[`${g.block}__${r.name}`])
          .map((r) => ({ block: g.block, name: r.name, capacity: r.capacity })));
        if (selected.length === 0) throw new Error('Select at least one room.');
        for (const item of selected) {
          const key = `${item.block}__${item.name}`;
          const cfg = presetRoomConfig[key] ?? { benches: item.capacity, className: '' };
          const roomCap = Math.min(Math.max(1, Number(cfg.benches) || item.capacity), item.capacity);
          const room = await createRoom({
            name: item.name,
            roomNumber: item.name,
            block: item.block,
            assignedClass: cfg.className || undefined,
            floor: item.block === 'Second Floor' ? 2 : 0,
            capacity: roomCap,
            benches: roomCap,
            seatsPerBench: 1,
            rows: roomCap,
            cols: 1,
            features: [],
            isActive: true,
          } as any);
          created.push(room);
        }
        rooms = created;
      }

      const exam = await createExamSession({
        name: examName.trim() || 'New Examination',
        academicYear: settings.defaultAcademicYear || '2025-2026',
        semester: settings.defaultSemester || 1,
        examType: 'internal',
        date: examDate,
        session,
        startTime: session === 'morning' ? '09:30' : '13:30',
        endTime: session === 'morning' ? '11:00' : '15:00',
        durationMinutes: 90,
        datasetId: ds.id,
        rooms: rooms.map((r) => r.id),
        status: 'draft',
      } as any);

      const students = await getAllStudentsForDataset(ds.id);
      const seatingResult = generateSeating({
        students,
        rooms,
        config: {
          strategy: 'serial',
          roomFillOrder: 'capacity-desc',
          studentsPerBench: 1,
          alternateClasses: false,
          skipEmptySeats: false,
          fillGaps: false,
          strictCapacity: true,
        } as any,
        examSessionId: exam.id,
        assignedBy: 'auto-setup',
        version: 1,
      });

      await saveArrangement({
        examSessionId: exam.id,
        seaters: seatingResult.seaters,
        strategy: 'sequential',
        strategyConfig: {
          strategy: 'sequential',
          skipEmptySeats: false,
        } as any,
        metadata: {
          totalStudents: students.length,
          totalAssigned: seatingResult.seaters.length,
          totalUnassigned: seatingResult.unassigned.length,
          roomsUsed: seatingResult.usedRooms.length,
          generationTimeMs: 0,
          warnings: seatingResult.unassigned.length > 0 ? [`${seatingResult.unassigned.length} student(s) could not be seated.`] : [],
        } as any,
        generatedBy: 'auto-setup',
        changeType: 'generated',
        changeDescription: 'Auto setup generated seating',
      });

      const arrangement = await getLatestArrangement(exam.id);
      const docTypes = ['gate_copy', 'door_copy', 'attendance_sheet', 'supervision_chart'] as const;
      if (arrangement) {
        for (const type of docTypes) {
          try {
            const res = await generateDocument({
              exam,
              settings,
              arrangement,
              type,
              generatedBy: 'auto-setup',
              filters: {},
            } as any);
            if (res?.document) {
              try { await downloadDocument(res.document); } catch { /* download may be blocked by browser */ }
            }
          } catch {
            // continue; generation may require specific context/templates
          }
        }
      }

      await loadExams();
      selectExam(exam.id);
      notify.success('Auto setup complete', `Exam "${exam.name}" created with seating and documents.`);
      onCompleted();
      onClose();
    } catch (e) {
      setError(toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const canNextFromUpload = Boolean(file && validation && validation.validRows > 0);

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="Auto Setup Wizard" size="lg">
      <div className="space-y-5">
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Sparkles className="h-4 w-4 text-emerald-600" />
          <span>Upload once. We’ll import students, set up rooms, create an exam, generate seating, and prepare documents.</span>
        </div>

        <div className="grid grid-cols-6 gap-2 text-xs">
          {([
            ['upload','Upload'],
            ['sheets','Sheets'],
            ['formats','Formats'],
            ['rooms','Rooms'],
            ['exam','Exam'],
            ['review','Review'],
          ] as [Step,string][]).map(([s, label], i) => (
            <div key={s} className={`rounded-full px-3 py-1 text-center ${step===s ? 'bg-emerald-100 text-emerald-800 font-semibold' : 'bg-slate-100 text-slate-500'}`}>
              {i+1}. {label}
            </div>
          ))}
        </div>

        {error && <Alert tone="error" title="Setup error">{error}</Alert>}

        {step === 'upload' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50/50 p-5">
              <label className="block text-sm font-medium text-slate-800 mb-2">Student Excel file(s) (.xlsx)</label>
              <input
                type="file"
                accept=".xlsx"
                multiple
                onChange={(e) => void handleFiles(Array.from(e.target.files ?? []))}
                className="block w-full text-sm"
              />
              <p className="mt-2 text-xs text-slate-500">Upload one or more student workbooks. Uploaded files will also be saved in Templates as source files.</p>
            </div>
            {files.length > 0 && (
              <div className="rounded-lg bg-white border p-3 text-sm text-slate-700 space-y-1">
                <div className="font-medium flex items-center gap-2"><FileSpreadsheet className="h-4 w-4 text-emerald-600" />{files.length} file(s) selected</div>
                <ul className="text-xs text-slate-500 list-disc pl-5">
                  {files.map((f) => <li key={f.name+f.size}>{f.name}</li>)}
                </ul>
                <div className="text-xs text-slate-500">{sheets.length} sheet{sheets.length === 1 ? '' : 's'} detected total</div>
              </div>
            )}
            <Input label="Dataset name" value={datasetName} onChange={(e) => setDatasetName(e.target.value)} />
          </div>
        )}

        {step === 'sheets' && (
          <div className="space-y-4">
            {!file || sheets.length === 0 ? (
              <Alert tone="warning">Upload a student Excel file first.</Alert>
            ) : (
              <div className="rounded-lg bg-white border p-3 space-y-3">
                <div className="font-medium flex items-center gap-2 text-sm text-slate-700"><FileSpreadsheet className="h-4 w-4 text-emerald-600" />{file.name}</div>
                {sheets.length > 1 && <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">Multiple sheets detected. Please select one sheet, or choose <b>All sheets together</b>.</div>}
                <div className="flex flex-wrap gap-3 text-sm">
                  <label className="inline-flex items-center gap-2">
                    <input type="radio" name="sheetMode" checked={importMode==='single'} onChange={() => { setImportMode('single'); if (sheets[0]) loadSheet(sheets.find(s=>s.name===sheetName) ?? sheets[0]); }} />
                    Selected sheet
                  </label>
                  {sheets.length > 1 && (
                    <label className="inline-flex items-center gap-2">
                      <input type="radio" name="sheetMode" checked={importMode==='all'} onChange={() => setImportMode('all')} />
                      All sheets together ({sheets.length})
                    </label>
                  )}
                </div>

                {importMode === 'single' ? (
                  <Select
                    label="Sheet"
                    value={sheetName}
                    onChange={(e) => {
                      const sh = sheets.find((x) => x.name === e.target.value);
                      if (sh) loadSheet(sh);
                    }}
                    options={sheets.map((sh) => ({ value: sh.name, label: `${sh.name} (${sh.rows.length} rows)` }))}
                  />
                ) : (
                  <div className="text-xs text-slate-600 bg-slate-50 rounded p-2 space-y-1">
                    <div className="font-medium text-slate-700">All sheets will be imported together (combined for this exam) and each sheet will also be saved separately as its own dataset.</div>
                    <ul className="list-disc pl-4">
                      {sheets.map((s) => (<li key={s.name}>{s.name} — {s.rows.length} row(s)</li>))}
                    </ul>
                  </div>
                )}

                <div className="text-xs text-slate-500">
                  {importMode === 'all'
                    ? <>Sheets: {sheets.length} • Total rows: {sheets.reduce((n,s)=>n+s.rows.length,0)} • Valid students: {validation?.validRows ?? 0}</>
                    : <>Sheet: {sheetName || '—'} • Rows: {rows.length} • Valid students: {validation?.validRows ?? 0}</>}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 'formats' && (
          <div className="space-y-4">
            {hasTemplates && (
              <Alert tone="success">Templates already exist ({(templatesAsync.data ?? []).length}). You can continue, or upload more format files.</Alert>
            )}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
              <label className="block text-sm font-medium text-slate-800">Add all format files {hasTemplates ? '(optional)' : '(required)'}</label>
              <input
                type="file"
                multiple
                accept=".xlsx,.docx,.pdf"
                onChange={(e) => setFormatFiles(Array.from(e.target.files ?? []))}
                className="block w-full text-sm"
              />
              <p className="text-xs text-slate-600">Select all format/template files from the <code>formats</code> folder (door copy, gate copy, attendance, supervision chart, question paper, etc.). Only .xlsx/.docx/.pdf are accepted. They will be saved in Templates.</p>
            </div>
            {formatFiles.length > 0 ? (
              <div className="rounded-lg border bg-white p-3 text-sm text-slate-700">
                <div className="font-medium mb-2">{formatFiles.length} format file(s) selected</div>
                <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600">
                  {formatFiles.map((f) => <li key={f.name + f.size}>{f.name}</li>)}
                </ul>
              </div>
            ) : (
              <Alert tone={hasTemplates ? 'info' : 'warning'}>{hasTemplates ? 'No new format files selected. Existing templates will be used.' : 'Format files are required. Please upload all required format files to continue.'}</Alert>
            )}
          </div>
        )}

        {step === 'rooms' && (
          <div className="space-y-4">
            <Alert tone="info">{existingRooms.length > 0 ? `${existingRooms.length} existing room(s) found. Auto Setup will reuse them.` : 'Select the default blocks/rooms to use.'}</Alert>
            {existingRooms.length === 0 && (
              <div className="space-y-3">
                {ROOM_PRESETS.map((group) => {
                  const allSelected = group.rooms.every((r) => selectedPresetRooms[`${group.block}__${r.name}`]);
                  return (
                    <div key={group.block} className="rounded-lg border bg-white p-3">
                      <div className="flex items-center justify-between gap-3 mb-3">
                        <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelectedPresetRooms((prev) => {
                                const next = { ...prev };
                                for (const r of group.rooms) next[`${group.block}__${r.name}`] = checked;
                                return next;
                              });
                            }}
                          />
                          {group.block}
                        </label>
                        <span className="text-xs text-slate-500">{group.rooms.filter((r) => selectedPresetRooms[`${group.block}__${r.name}`]).length}/{group.rooms.length} selected</span>
                      </div>
                      <div className="space-y-2">
                        {group.rooms.map((r) => {
                          const key = `${group.block}__${r.name}`;
                          const selected = Boolean(selectedPresetRooms[key]);
                          const cfg = presetRoomConfig[key] ?? { benches: r.capacity, className: '' };
                          return (
                            <div key={key} className={`grid gap-2 items-end rounded-md border px-2 py-2 sm:grid-cols-[auto_90px_minmax(0,1fr)_140px] ${selected ? 'bg-emerald-50/40 border-emerald-100' : 'bg-slate-50 border-slate-100 opacity-70'}`}>
                              <label className="inline-flex items-center gap-2 text-sm text-slate-800 pt-2">
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={(e) => setSelectedPresetRooms((prev) => ({ ...prev, [key]: e.target.checked }))}
                                />
                                <span className="font-medium">{r.name}</span>
                              </label>
                              <div className="text-xs text-slate-500 pb-2">Max: {r.capacity}</div>
                              <Select
                                label="Class"
                                value={cfg.className}
                                disabled={!selected}
                                onChange={(e) => setPresetRoomConfig((prev) => ({ ...prev, [key]: { ...cfg, className: e.target.value } }))}
                                options={[{ value: '', label: 'Select class (optional)' }, ...availableClasses.map((c) => ({ value: c, label: c }))]}
                              />
                              <Select
                                label="Benches"
                                value={String(cfg.benches)}
                                disabled={!selected}
                                onChange={(e) => setPresetRoomConfig((prev) => ({ ...prev, [key]: { ...cfg, benches: Number(e.target.value) } }))}
                                options={Array.from({ length: r.capacity }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                <div className="text-xs text-slate-500">Select rooms, assign class (optional), and choose benches (cannot exceed each room max).</div>
              </div>
            )}
          </div>
        )}

        {step === 'exam' && (
          <div className="grid grid-cols-2 gap-3">
            <Input label="Exam name" value={examName} onChange={(e) => setExamName(e.target.value)} />
            <Input label="Date" type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
            <Select label="Session" value={session} onChange={(e) => setSession(e.target.value as any)} options={[
              { value: 'morning', label: 'Morning' },
              { value: 'afternoon', label: 'Afternoon' },
            ]} />
            <Select label="Department" value={department} onChange={(e) => setDepartment(e.target.value)} options={DEPARTMENT_OPTIONS} />
            <Select label="Division" value={division} onChange={(e) => setDivision(e.target.value)} options={DIVISION_OPTIONS} />
            <div className="rounded-lg bg-slate-50 border p-3 text-xs text-slate-600 self-end col-span-2">
              Seating, gate copy, door copy, attendance and supervision will be generated.
            </div>
          </div>
        )}

        {step === 'review' && (
          <div className="space-y-3">
            <div className="rounded-xl border bg-white p-4">
              <div className="font-semibold text-slate-900 mb-2 flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-600" />Ready to run</div>
              <ul className="text-sm text-slate-700 space-y-1">
                <li>• Students: <b>{validation?.validRows ?? 0}</b> valid rows from <b>{file?.name}</b>{importMode === 'all' ? <> (all {sheets.length} sheets together + each sheet saved separately)</> : null}</li>
                <li>• Rooms: <b>{existingRooms.length > 0
                  ? `${existingRooms.length} existing`
                  : `${ROOM_PRESETS.flatMap((g) => g.rooms.map((r) => `${g.block}__${r.name}`)).filter((k) => selectedPresetRooms[k]).length} selected preset room(s) (fixed max benches per room)`}</b></li>
                <li>• Exam: <b>{examName}</b> on <b>{examDate}</b> ({session})</li>
                <li>• Output: seating + gate copy + door copy + attendance + supervision (saved in Documents & auto-downloaded)</li>
                <li>• Uploaded file will be saved in Templates</li>
                <li>• Format files: <b>{formatFiles.length > 0 ? `${formatFiles.length} file(s) will be saved as templates` : (hasTemplates ? `using ${(templatesAsync.data ?? []).length} existing template(s)` : 'none')}</b></li>
              </ul>
            </div>
          </div>
        )}

        <div className="flex justify-between pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>
          <div className="flex gap-2">
            {step !== 'upload' && (
              <Button
                variant="outline"
                onClick={() => setStep(
                  step === 'review' ? 'exam' :
                  step === 'exam' ? 'rooms' :
                  step === 'rooms' ? (hasTemplates ? 'sheets' : 'formats') :
                  step === 'formats' ? 'sheets' :
                  'upload'
                )}
                disabled={busy}
              >
                Back
              </Button>
            )}
            {step !== 'review' ? (
              <Button
                onClick={() => setStep(
                  step === 'upload' ? 'sheets' :
                  step === 'sheets' ? (hasTemplates ? 'rooms' : 'formats') :
                  step === 'formats' ? 'rooms' :
                  step === 'rooms' ? 'exam' :
                  'review'
                )}
                disabled={busy || (step === 'upload' && !file) || (step === 'sheets' && !canNextFromUpload) || (step === 'formats' && !hasTemplates && formatFiles.length === 0)}
              >
                Next <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
            ) : (
              <Button onClick={() => void runAutoSetup()} disabled={busy} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                <Wand2 className="h-4 w-4 mr-2" /> {busy ? 'Setting up...' : 'Run Auto Setup'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
