import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, FileSpreadsheet, Sparkles, Wand2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { Input, Select } from '@/components/ui/Input';
import { useAsync } from '@/hooks/useAsync';
import { autoMapColumns, type TargetField } from '@/services/excel/mapping';
import { validateImportRows } from '@/services/excel/validation';
import { classifyWorkbook, type UploadedWorkbook } from '@/services/excel/uploadClassifier';
import { createDataset, getAllStudentsForDataset, listDatasets } from '@/services/repositories/students';
import { createRoom, listRooms, updateRoom } from '@/services/repositories/rooms';
import { createExamSession } from '@/services/repositories/exams';
import { generateSeating } from '@/services/seating/engine';
import { buildImportedSeaters } from '@/services/seating/import';
import { computeSeatingMetadata, saveArrangement, getLatestArrangement } from '@/services/repositories/seating';
import {
  createSupervisionDataset,
  listAllocations,
  listSupervisionDatasets,
  saveAllocation,
  supervisionCounts,
  updateSupervisionDataset,
} from '@/services/repositories/supervision';
import { allocateSupervisors } from '@/services/supervision/engine';
import { generateDocument, downloadDocument } from '@/services/documents/engine';
import { generateSupervisionChartDocument } from '@/services/documents/supervisionDocument';
import { createTemplate, listTemplates } from '@/services/repositories/templates';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { newId } from '@/utils/id';
import { saveTimetable } from '@/services/repositories/timetables';
import { parseTimetableFile } from '@/services/timetable/import';
import { getCourseOptions } from '@/services/timetable/courses';
import type {
  DocumentTemplate,
  Room,
  SupervisionAssignment,
  SupervisionDataset,
} from '@/types';
import { FIXED_MAX_BENCHES, FIXED_ROOM_PRESETS } from '@/services/rooms/presets';
import { DEPARTMENT_OPTIONS, DIVISION_OPTIONS } from '@/utils/departments';

type Step = 'upload' | 'sheets' | 'formats' | 'rooms' | 'timetable' | 'supervision' | 'exam' | 'review';

interface RoomChoice {
  key: string;
  block: string;
  name: string;
  /** Hard ceiling for the benches dropdown. */
  maxBenches: number;
  /** Existing workspace room, when this choice maps to one. */
  existing?: Room;
}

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

function templateTypeForUpload(upload: UploadedWorkbook): DocumentTemplate['type'] {
  if (upload.kind === 'seating') return 'seating_chart';
  if (upload.kind === 'supervision') return 'supervision_chart';
  return 'source_file';
}

function uploadKindLabel(kind: UploadedWorkbook['kind']): string {
  if (kind === 'seating') return 'Seating chart';
  if (kind === 'supervision') return 'Supervision';
  return 'Students';
}

/** Match a workbook availability column label (e.g. "21-Sep") to an ISO exam date. */
function matchDateLabel(labels: string[], isoDate: string): string | undefined {
  if (!labels.length) return undefined;
  const date = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return undefined;
  const day = date.getDate();
  const monthShort = date.toLocaleString('en-US', { month: 'short' }).toLowerCase();
  const monthLong = date.toLocaleString('en-US', { month: 'long' }).toLowerCase();
  const monthNum = date.getMonth() + 1;
  const iso = `${date.getFullYear()}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const candidate = labels.find((label) => {
    const text = label.trim().toLowerCase();
    if (!text) return false;
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text === iso;
    const dayMatch = new RegExp(`(^|\\D)${day}(\\D|$)`).test(text);
    const monthMatch = text.includes(monthShort) || text.includes(monthLong);
    return dayMatch && monthMatch;
  });
  if (candidate) return candidate;

  return labels.find((label) => {
    const text = label.trim();
    return new RegExp(`(^|\\D)0?${day}\\s*[/\\-.]\\s*0?${monthNum}(\\D|$)`).test(text);
  });
}

export function AutoSetupWizard({ open, onClose, onCompleted }: Props) {
  const loadExams = useExamStore((s) => s.load);
  const selectExam = useExamStore((s) => s.select);
  const settings = useSettingsStore((s) => s.settings);
  const authUserId = useAuthStore((s) => s.user?.id) ?? 'auto-setup';

  const [step, setStep] = useState<Step>('upload');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [uploads, setUploads] = useState<UploadedWorkbook[]>([]);
  const studentUploads = uploads.filter((u) => u.kind === 'students');
  const seatingUploads = uploads.filter((u) => u.kind === 'seating');
  const supervisionUploads = uploads.filter((u) => u.kind === 'supervision');
  const allSeatingRows = seatingUploads.flatMap((u) => u.seating ?? []);
  const file = studentUploads[0]?.file ?? uploads[0]?.file ?? null;
  const [mapping, setMapping] = useState<Record<string, TargetField | ''>>({});
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [sheetName, setSheetName] = useState<string>('');
  const [sheets, setSheets] = useState<{ name: string; headers: string[]; rows: Record<string, string>[] }[]>([]);
  const [importMode, setImportMode] = useState<'single' | 'all'>('single');
  const [datasetName, setDatasetName] = useState('Auto Setup Students');
  const [formatFiles, setFormatFiles] = useState<File[]>([]);
  const [deptTimetableFormats, setDeptTimetableFormats] = useState<{ IF?: File; CO?: File; TE?: File }>({});


  const ROOM_PRESETS = FIXED_ROOM_PRESETS;
  const [selectedPresetRooms, setSelectedPresetRooms] = useState<Record<string, boolean>>(() => {
    const m: Record<string, boolean> = {};
    for (const g of ROOM_PRESETS) for (const r of g.rooms) m[`${g.block}__${r.name}`] = true;
    return m;
  });
  const [presetRoomConfig, setPresetRoomConfig] = useState<Record<string, { benches: number; classes: string[] }>>(() => {
    const m: Record<string, { benches: number; classes: string[] }> = {};
    for (const g of ROOM_PRESETS) for (const r of g.rooms) m[`${g.block}__${r.name}`] = { benches: r.capacity, classes: [] };
    return m;
  });

  const [examName, setExamName] = useState('New Examination');
  const [examTerm, setExamTerm] = useState<'WINTER' | 'SUMMER'>('WINTER');
  const [examDate, setExamDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [session, setSession] = useState<'morning' | 'afternoon'>('morning');
  const [department, setDepartment] = useState('');
  const [division, setDivision] = useState('');

  // Timetable step
  const [ttDepartment, setTtDepartment] = useState<'IF'|'CO'|'TE'>('IF');
  const [ttSemester, setTtSemester] = useState<number>(1);
  const [ttDivision, setTtDivision] = useState<'A'|'B'|'C'|'D'>('A');
  const [ttClassLabel, setTtClassLabel] = useState('Class: IF1K - A/B/C/D');
  const [ttTitle, setTtTitle] = useState('Timetable IF1K A');
  const [ttRows, setTtRows] = useState([{ id: newId(), date: '', time: '', courseCode: '', courseName: '' }]);
  const [ttImported, setTtImported] = useState<Awaited<ReturnType<typeof parseTimetableFile>>>([]);
  const [ttUploadedNames, setTtUploadedNames] = useState<string[]>([]);

  // Supervision step
  const [supervisionDatasetId, setSupervisionDatasetId] = useState('');
  const [supervisionDateLabel, setSupervisionDateLabel] = useState('');
  const [supervisorsMode, setSupervisorsMode] = useState<'1' | '2' | '3' | 'custom'>('1');
  const [supervisorsPerRoom, setSupervisorsPerRoom] = useState(1);
  const [customPerRoom, setCustomPerRoom] = useState<Record<string, number>>({});
  const [supervisionTouched, setSupervisionTouched] = useState(false);
  const [supervisionAvailability, setSupervisionAvailability] = useState<Record<string, Record<string, boolean>>>({});
  const [supervisionAvailabilitySourceId, setSupervisionAvailabilitySourceId] = useState('');
  const [supervisionAllocationMode, setSupervisionAllocationMode] = useState<'balanced' | 'random'>('random');
  const [supervisionPreviewSeed, setSupervisionPreviewSeed] = useState(0);

  const roomsAsync = useAsync(() => listRooms(), []);
  const existingRooms = roomsAsync.data ?? [];
  const supervisionDatasetsAsync = useAsync(() => listSupervisionDatasets(), []);
  const supervisionDatasets = supervisionDatasetsAsync.data ?? [];

  const selectedUploadedSupervision = useMemo(
    () => supervisionUploads.find((_, i) => supervisionDatasetId === `upload:${i}`) ?? null,
    [supervisionUploads, supervisionDatasetId]
  );
  const selectedSavedSupervision = useMemo(
    () => supervisionDatasets.find((d) => d.id === supervisionDatasetId) ?? null,
    [supervisionDatasets, supervisionDatasetId]
  );
  const supervisionDates = selectedUploadedSupervision?.supervision?.dates ?? selectedSavedSupervision?.dates ?? [];
  const effectiveSupervisionDateLabel =
    supervisionDateLabel && supervisionDates.includes(supervisionDateLabel)
      ? supervisionDateLabel
      : matchDateLabel(supervisionDates, examDate) ?? supervisionDates[0] ?? '';


  // Blocks/rooms offered by the wizard: the fixed college presets plus any
  // custom rooms already in the workspace. Existing rooms are merged into
  // their preset entry so a selection updates the room instead of duplicating it.
  const roomGroups = useMemo(() => {
    const groups = new Map<string, Map<string, RoomChoice>>();
    const addChoice = (choice: RoomChoice) => {
      const rooms = groups.get(choice.block) ?? new Map<string, RoomChoice>();
      const existing = rooms.get(choice.key);
      rooms.set(choice.key, existing ? { ...existing, existing: choice.existing ?? existing.existing } : choice);
      groups.set(choice.block, rooms);
    };

    for (const group of ROOM_PRESETS) {
      for (const room of group.rooms) {
        addChoice({
          key: `${group.block}__${room.name}`,
          block: group.block,
          name: room.name,
          maxBenches: room.capacity,
        });
      }
    }

    for (const room of existingRooms) {
      const preset = ROOM_PRESETS.find(
        (group) =>
          group.block === room.block &&
          group.rooms.some((item) => item.name === room.name || item.name === room.roomNumber)
      )?.rooms.find((item) => item.name === room.name || item.name === room.roomNumber);
      const key = preset ? `${room.block}__${preset.name}` : `${room.block}__${room.name || room.roomNumber}`;
      const fixedMax = FIXED_MAX_BENCHES[(room.name || room.roomNumber).toUpperCase()];
      addChoice({
        key,
        block: room.block,
        name: preset?.name ?? (room.name || room.roomNumber),
        maxBenches: preset?.capacity ?? fixedMax ?? Math.max(1, room.benches || room.capacity || 1),
        existing: room,
      });
    }

    const order = new Map<string, number>(ROOM_PRESETS.map((group, index) => [group.block, index]));
    return [...groups.entries()]
      .map(([block, rooms]) => ({
        block,
        rooms: [...rooms.values()].sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => (order.get(a.block) ?? 999) - (order.get(b.block) ?? 999) || a.block.localeCompare(b.block));
  }, [existingRooms]);

  const selectedRoomCount = useMemo(
    () =>
      roomGroups.reduce(
        (total, group) =>
          total + group.rooms.filter((room) => selectedPresetRooms[room.key] ?? true).length,
        0
      ),
    [roomGroups, selectedPresetRooms]
  );

  const supervisionPreview = useMemo(() => {
    const base = selectedUploadedSupervision?.supervision
      ? ({
          id: 'preview',
          title: selectedUploadedSupervision.supervision.title,
          dates: selectedUploadedSupervision.supervision.dates,
          departments: selectedUploadedSupervision.supervision.departments,
          availability: selectedUploadedSupervision.supervision.availability,
          sourceFileName: selectedUploadedSupervision.file.name,
          fileHash: selectedUploadedSupervision.fileHash,
          importedAt: '',
          updatedAt: '',
        } as SupervisionDataset)
      : selectedSavedSupervision;
    if (!base || !effectiveSupervisionDateLabel) return null;
    const dataset = { ...base, availability: supervisionAvailabilitySourceId === supervisionDatasetId ? supervisionAvailability : base.availability } as SupervisionDataset;
    const selectedRooms = roomGroups
      .flatMap((g) => g.rooms)
      .filter((r) => selectedPresetRooms[r.key] ?? true)
      .map((r) => ({
        id: r.existing?.id ?? r.key,
        name: r.name,
        roomNumber: r.name,
        block: r.block,
        capacity: r.existing?.capacity ?? (presetRoomConfig[r.key]?.benches ?? r.maxBenches),
        floor: r.existing?.floor ?? 0,
        rows: r.existing?.rows ?? 1,
        cols: r.existing?.cols ?? 1,
        benches: r.existing?.benches ?? (presetRoomConfig[r.key]?.benches ?? r.maxBenches),
        seatsPerBench: r.existing?.seatsPerBench ?? 1,
        features: r.existing?.features ?? [],
        isActive: true,
      } as Room));
    if (selectedRooms.length === 0) return { available: 0, required: 0, plan: null, reason: 'Select rooms to preview allocation.' };
    try {
      const customPerRoomById = supervisorsMode === 'custom'
        ? Object.fromEntries(selectedRooms.map((room) => {
            const key = `${room.block}__${room.name}`;
            return [room.id, Math.max(1, Number(customPerRoom[key] ?? 1))];
          }))
        : undefined;
      const perRoom = Math.max(1, supervisorsPerRoom || 1);
      const plan = allocateSupervisors(dataset, selectedRooms, effectiveSupervisionDateLabel, {}, perRoom, customPerRoomById, department || undefined, supervisionAllocationMode);
      const required = selectedRooms.reduce((sum, room) => {
        const key = `${room.block}__${room.name}`;
        const n = supervisorsMode === 'custom' ? Math.max(1, Number(customPerRoom[key] ?? 1)) : perRoom;
        return sum + n;
      }, 0);
      const deptNeedle = department.trim().toLowerCase();
      const available = dataset.departments
        .flatMap((g) => g.faculties.filter((f) => !deptNeedle || (f.department || g.department || '').trim().toLowerCase() === deptNeedle || (g.department || '').trim().toLowerCase() === deptNeedle))
        .filter((f) => Boolean((supervisionAvailabilitySourceId === supervisionDatasetId ? supervisionAvailability : dataset.availability)?.[f.id]?.[effectiveSupervisionDateLabel])).length;
      return { available, required, plan, reason: null as string | null };
    } catch (e) {
      return { available: 0, required: 0, plan: null, reason: toErrorMessage(e) };
    }
  }, [selectedUploadedSupervision, selectedSavedSupervision, effectiveSupervisionDateLabel, roomGroups, selectedPresetRooms, presetRoomConfig, supervisorsMode, supervisorsPerRoom, customPerRoom, department, supervisionAvailability, supervisionAvailabilitySourceId, supervisionDatasetId, supervisionAllocationMode, supervisionPreviewSeed]);


  // Prefill the benches/classes controls from existing rooms once per open, so
  // saving from the wizard keeps each room's current configuration by default.
  const roomsHydratedRef = useRef(false);
  useEffect(() => {
    if (!open) {
      roomsHydratedRef.current = false;
      return;
    }
    if (roomsHydratedRef.current || existingRooms.length === 0) return;
    roomsHydratedRef.current = true;
    setPresetRoomConfig((prev) => {
      const next = { ...prev };
      for (const choice of roomGroups.flatMap((group) => group.rooms)) {
        if (!choice.existing) continue;
        const maxBenches = Math.max(1, choice.maxBenches);
        const classes = choice.existing.assignedClasses?.length
          ? choice.existing.assignedClasses
          : choice.existing.assignedClass
            ? [choice.existing.assignedClass]
            : [];
        next[choice.key] = {
          benches: Math.min(Math.max(1, choice.existing.benches || maxBenches), maxBenches),
          classes,
        };
      }
      return next;
    });
  }, [open, existingRooms, roomGroups]);
  const allClassesAsync = useAsync(async () => {
    const datasets = await listDatasets();
    const all = (await Promise.all(datasets.map((d) => getAllStudentsForDataset(d.id)))).flat();
    return [...new Set(all.map((s) => s.className).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }, []);
  const templatesAsync = useAsync(() => listTemplates(), []);
  // Only real document formats count here — uploaded data workbooks are stored
  // as `source_file` templates and must not make the Formats step look done.
  const formatTemplates = (templatesAsync.data ?? []).filter(
    (template) => template.type !== 'source_file' && !template.isProvisional
  );
  const hasTemplates = formatTemplates.length > 0;

  useEffect(() => {
    if (open) {
      templatesAsync.reload();
      roomsAsync.reload();
      allClassesAsync.reload();
      supervisionDatasetsAsync.reload();
      setSupervisionTouched(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (supervisionTouched) return;
    if (supervisionDatasetId) return;
    if (supervisionUploads.length > 0) setSupervisionDatasetId('upload:0');
    else if (supervisionDatasets.length > 0) setSupervisionDatasetId(supervisionDatasets[0].id);
  }, [open, supervisionTouched, supervisionDatasetId, supervisionUploads, supervisionDatasets]);

  useEffect(() => {
    if (!supervisionDatasetId) return;
    const dates = selectedUploadedSupervision?.supervision?.dates ?? selectedSavedSupervision?.dates ?? [];
    const match = matchDateLabel(dates, examDate);
    setSupervisionDateLabel((prev) => (prev && dates.includes(prev) ? prev : (match ?? dates[0] ?? '')));
  }, [supervisionDatasetId, examDate, selectedUploadedSupervision, selectedSavedSupervision]);

  useEffect(() => {
    const sourceId = supervisionDatasetId || '';
    const dataset = selectedUploadedSupervision?.supervision
      ? { availability: selectedUploadedSupervision.supervision.availability }
      : selectedSavedSupervision;
    if (!sourceId || !dataset) {
      if (!sourceId) {
        setSupervisionAvailability({});
        setSupervisionAvailabilitySourceId('');
      }
      return;
    }
    if (supervisionAvailabilitySourceId === sourceId) return;
    const cloned: Record<string, Record<string, boolean>> = {};
    for (const [fid, row] of Object.entries(dataset.availability ?? {})) cloned[fid] = { ...(row ?? {}) };
    setSupervisionAvailability(cloned);
    setSupervisionAvailabilitySourceId(sourceId);
  }, [supervisionDatasetId, selectedUploadedSupervision, selectedSavedSupervision, supervisionAvailabilitySourceId]);

  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setBusy(false);
    setError(null);
    setUploads([]);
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
    const classes = new Set<string>();
    for (const value of allClassesAsync.data ?? []) {
      if (value.trim()) classes.add(value.trim());
    }
    for (const room of existingRooms) {
      for (const value of room.assignedClasses ?? (room.assignedClass ? [room.assignedClass] : [])) {
        if (value.trim()) classes.add(value.trim());
      }
    }
    const students = (validation as any)?.students ?? [];
    for (const s of students) {
      const value = String(s.className || '').trim();
      if (value) classes.add(value);
    }
    for (const upload of uploads) {
      for (const draft of upload.studentDrafts ?? []) {
        const value = String(draft.className || '').trim();
        if (value) classes.add(value);
      }
      for (const row of upload.seating ?? []) {
        const value = String(row.className || '').trim();
        if (value) classes.add(value);
      }
    }
    return [...classes].sort((a, b) => a.localeCompare(b));
  }, [validation, uploads, allClassesAsync.data, existingRooms]);

  const hasStudentRows = Boolean(validation && validation.validRows > 0);
  const hasImportableUpload =
    hasStudentRows || allSeatingRows.length > 0 || supervisionUploads.length > 0;

  function loadSheet(sheet: { name: string; headers: string[]; rows: Record<string, string>[] }) {
    setHeaders(sheet.headers);
    setRows(sheet.rows);
    setMapping(autoMapColumns(sheet.headers));
    setSheetName(sheet.name);
  }

  async function handleFiles(selected: File[]) {
    setError(null);
    if (selected.length === 0) {
      setUploads([]);
      setSheets([]);
      return;
    }
    setBusy(true);
    const classified: UploadedWorkbook[] = [];
    const failures: string[] = [];
    try {
      for (const f of selected) {
        try {
          classified.push(await classifyWorkbook(f));
        } catch (caught) {
          failures.push(`${f.name}: ${toErrorMessage(caught)}`);
        }
      }
      setUploads(classified);
      if (classified.length === 0) {
        setSheets([]);
        setHeaders([]);
        setRows([]);
        setMapping({});
        setSheetName('');
        setError(failures.join(' · '));
        return;
      }

      const studentFiles = classified.filter((u) => u.kind === 'students');
      const nameCounts = new Map<string, number>();
      for (const upload of studentFiles) {
        for (const sheet of upload.sheets) {
          nameCounts.set(sheet.name, (nameCounts.get(sheet.name) ?? 0) + 1);
        }
      }
      const loaded: { name: string; headers: string[]; rows: Record<string, string>[] }[] = [];
      for (const upload of studentFiles) {
        const base = upload.file.name.replace(/\.[^.]+$/, '');
        for (const sheet of upload.sheets) {
          const needsPrefix = studentFiles.length > 1 || (nameCounts.get(sheet.name) ?? 0) > 1;
          loaded.push({
            name: needsPrefix ? `${base} — ${sheet.name}` : sheet.name,
            headers: sheet.headers,
            rows: sheet.rows,
          });
        }
      }
      setSheets(loaded);
      setImportMode('single'); // if many sheets, ask user to choose single or all
      if (loaded[0]) {
        loadSheet(loaded[0]);
      } else {
        setHeaders([]);
        setRows([]);
        setMapping({});
        setSheetName('');
      }

      const firstFile = (studentFiles[0] ?? classified[0])!.file;
      setDatasetName(
        (firstFile.name.replace(/\.[^.]+$/, '') || 'Auto Setup Students') +
          (classified.length > 1 ? ' (Multiple Files)' : '')
      );

      // Reflect every uploaded data file in Templates immediately.
      for (const upload of classified) {
        try {
          await saveUploadedAsTemplate(upload.file, templateTypeForUpload(upload), true);
        } catch {
          /* template mirroring is non-fatal */
        }
      }

      // If all student uploads resolve to one class, prefill the room class.
      const classes = [
        ...new Set(
          studentFiles
            .flatMap((upload) => upload.studentDrafts ?? [])
            .map((student) => String(student.className || '').trim())
            .filter(Boolean)
        ),
      ];
      const defaultClass = classes.length === 1 ? classes[0]! : '';
      if (defaultClass) {
        setPresetRoomConfig((prev) => {
          const next = { ...prev };
          for (const k of Object.keys(next)) {
            next[k] = {
              ...next[k],
              classes: next[k].classes.length > 0 ? next[k].classes : [defaultClass],
            };
          }
          return next;
        });
      }

      if (failures.length > 0) {
        setError(failures.join(' · '));
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveUploadedAsTemplate(
    selected: File,
    type: DocumentTemplate['type'] = 'source_file',
    dedupe = false
  ) {
    if (dedupe) {
      try {
        const existing = await listTemplates();
        if (existing.some((t) => t.sourceFileName === selected.name && t.type === type)) return;
      } catch {
        /* fall through and try the save */
      }
    }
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

  async function handleFormatFiles(selected: File[]) {
    setError(null);
    if (selected.length === 0) {
      setFormatFiles([]);
      return;
    }
    const failures: string[] = [];
    const saved: File[] = [];
    for (const f of selected) {
      try {
        await saveUploadedAsTemplate(f, guessTemplateType(f.name), true);
        saved.push(f);
      } catch (caught) {
        failures.push(`${f.name}: ${toErrorMessage(caught)}`);
      }
    }
    // Only files that actually landed in Templates stay selected, so the run
    // step never re-validates (or fails on) a file that was already rejected.
    setFormatFiles(saved);
    templatesAsync.reload();
    if (failures.length > 0) setError(failures.join(' · '));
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
    if (uploads.length === 0) {
      setError('Upload at least one workbook (.xlsx): student list, seating chart or supervision chart.');
      return;
    }
    if (!hasImportableUpload) {
      setError(
        'No usable data was found in the uploaded workbooks. Upload a student list, seating chart or supervision workbook (or check the selected sheet/mapping).'
      );
      return;
    }
    if (formatFiles.length > 20) { setError('Too many format files selected (max 20).'); return; }
    const tooLarge = formatFiles.find((f) => f.size > 20 * 1024 * 1024);
    if (tooLarge) { setError(`Format file "${tooLarge.name}" is larger than 20 MB.`); return; }
    setBusy(true);
    setError(null);
    const warnings: string[] = [];
    try {
      // 1. Mirror every uploaded data file + format file into Templates.
      for (const upload of uploads) {
        try { await saveUploadedAsTemplate(upload.file, templateTypeForUpload(upload), true); } catch { /* non-fatal */ }
      }
      for (const f of formatFiles) {
        await saveUploadedAsTemplate(f, guessTemplateType(f.name), true); // strict: validates type/size
      }

      const baseName = datasetName.trim() || 'Auto Setup Students';
      const academicYear = settings.defaultAcademicYear || '2025-2026';
      const semester = settings.defaultSemester || 1;

      // 2. Students module: create the dataset(s) from student sheets.
      let ds: Awaited<ReturnType<typeof createDataset>> | undefined;
      let finalStudentCount = 0;
      const studentSource = studentUploads[0];
      if (hasStudentRows && validation) {
        // When all sheets are selected, save each sheet as its own dataset
        // (separately) so every sheet is added to the student database.
        if (importMode === 'all' && sheets.length > 1) {
          for (const sh of sheets) {
            const m = autoMapColumns(sh.headers);
            const v = validateImportRows(sh.rows, m, [], { skipDuplicates: true });
            if (v.validRows === 0) continue;
            await createDataset({
              name: `${baseName} — ${sh.name}`,
              academicYear,
              semester,
              fileName: studentSource?.file.name ?? file?.name ?? sh.name,
              fileHash: `${studentSource?.file.name ?? file?.name}-${studentSource?.file.size ?? file?.size ?? 0}-${studentSource?.file.lastModified ?? file?.lastModified ?? 0}-${sh.name}`,
              students: (v.students || []).map((s: any) => ({ ...s, department: s.department || department || undefined, division: s.division || division || undefined })),
            });
          }
        }

        const finalStudents = (validation.students || []).map((s: any) => ({
          ...s,
          department: s.department || department || undefined,
          division: s.division || division || undefined,
        }));
        finalStudentCount = finalStudents.length;

        // Combined dataset used for this exam setup (all selected sheets together).
        ds = await createDataset({
          name: importMode === 'all' && sheets.length > 1 ? `${baseName} (All Sheets)` : baseName,
          academicYear,
          semester,
          fileName: studentSource?.file.name ?? file?.name ?? 'students.xlsx',
          fileHash: studentSource?.fileHash ?? `${file?.name}-${file?.size}-${file?.lastModified}`,
          students: finalStudents,
        });
      } else if (allSeatingRows.length > 0) {
        // No student workbook: derive the student records from the seating chart.
        const seen = new Set<string>();
        const drafts = [] as Array<{
          registerNumber: string;
          name: string;
          className: string;
          department?: string;
          division?: string;
        }>;
        for (const row of allSeatingRows) {
          const roll = row.registerNumber.trim();
          if (!roll || seen.has(roll.toLowerCase())) continue;
          seen.add(roll.toLowerCase());
          drafts.push({
            registerNumber: roll,
            name: row.name || roll,
            className: row.className || 'Imported',
            department: department || undefined,
            division: division || undefined,
          });
        }
        finalStudentCount = drafts.length;
        const source = seatingUploads[0];
        ds = await createDataset({
          name: `${baseName} (from seating chart)`,
          academicYear,
          semester,
          fileName: source?.file.name ?? 'seating-chart.xlsx',
          fileHash: source?.fileHash ?? `${Date.now()}`,
          students: drafts,
        });
      } else {
        // Supervision-only import: still create the exam workspace dataset.
        const source = uploads[0];
        ds = await createDataset({
          name: `${baseName} (supervision import)`,
          academicYear,
          semester,
          fileName: source?.file.name ?? 'supervision.xlsx',
          fileHash: source?.fileHash ?? `${Date.now()}`,
          students: [],
        });
      }

      // 3. Blocks & rooms: only the blocks/rooms ticked in the wizard are used.
      //    Existing rooms are updated in place with the selected benches/classes;
      //    missing rooms are created. Bench counts are always clamped to the
      //    room's maximum capacity.
      const selectedChoices = roomGroups.flatMap((group) =>
        group.rooms.filter((room) => selectedPresetRooms[room.key] ?? true)
      );
      if (selectedChoices.length === 0) throw new Error('Select at least one room.');

      const rooms: Room[] = [];
      for (const choice of selectedChoices) {
        const maxBenches = Math.max(1, choice.maxBenches);
        const fallbackClasses = choice.existing?.assignedClasses?.length
          ? choice.existing.assignedClasses
          : choice.existing?.assignedClass
            ? [choice.existing.assignedClass]
            : [];
        const cfg = presetRoomConfig[choice.key] ?? {
          benches: choice.existing?.benches ?? maxBenches,
          classes: fallbackClasses,
        };
        const benches = Math.min(Math.max(1, Number(cfg.benches) || maxBenches), maxBenches);
        const assignedClasses = cfg.classes.filter(Boolean);
        const seatsPerBench = choice.existing?.seatsPerBench || 1;

        if (choice.existing) {
          const updated = await updateRoom(choice.existing.id, {
            benches,
            capacity: benches * seatsPerBench,
            rows: benches,
            cols: seatsPerBench,
            assignedClass: assignedClasses[0] || undefined,
            assignedClasses,
          });
          rooms.push(updated ?? choice.existing);
          continue;
        }

        const room = await createRoom({
          name: choice.name,
          roomNumber: choice.name,
          block: choice.block,
          assignedClass: assignedClasses[0] || undefined,
          assignedClasses,
          floor: choice.block === 'Second Floor' ? 2 : 0,
          capacity: benches,
          benches,
          seatsPerBench: 1,
          rows: benches,
          cols: 1,
          features: [],
          isActive: true,
        } as any);
        rooms.push(room);
      }

      // 4. Examination.
      const exam = await createExamSession({
        name: `${examTerm} - ${(academicYear || new Date().getFullYear().toString()).match(/(20\d{2})/)?.[1] || ''} EXAMINATION`.trim(),
        academicYear,
        semester,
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

      // 5. Supervision module: save uploaded supervision datasets and create
      //    an allocation using the settings chosen in the Supervision step.
      const importedSupervisionDatasets: SupervisionDataset[] = [];
      const supervisionDatasetByUploadIndex = new Map<number, SupervisionDataset>();
      let allocationDataset: SupervisionDataset | undefined;
      if (supervisionUploads.length > 0 || supervisionDatasetId) {
        const existingSupervision = await listSupervisionDatasets();
        for (let i = 0; i < supervisionUploads.length; i++) {
          const upload = supervisionUploads[i]!;
          const parsed = upload.supervision;
          if (!parsed) continue;
          let dataset = existingSupervision.find((item) => item.fileHash === upload.fileHash);
          const isSelectedUpload = supervisionDatasetId === `upload:${i}`;
          const availabilityForSave = isSelectedUpload && supervisionAvailabilitySourceId === supervisionDatasetId
            ? supervisionAvailability
            : parsed.availability;
          if (!dataset) {
            dataset = await createSupervisionDataset({
              title: parsed.title,
              dates: parsed.dates,
              departments: parsed.departments,
              availability: availabilityForSave,
              sourceFileName: upload.file.name,
              fileHash: upload.fileHash,
            });
            existingSupervision.push(dataset);
          } else if (isSelectedUpload && supervisionAvailabilitySourceId === supervisionDatasetId) {
            const updated = await updateSupervisionDataset(dataset.id, { availability: supervisionAvailability });
            if (updated) {
              dataset = updated;
              const idxExisting = existingSupervision.findIndex((d) => d.id === updated.id);
              if (idxExisting >= 0) existingSupervision[idxExisting] = updated;
            }
          }
          supervisionDatasetByUploadIndex.set(i, dataset);
          if (!importedSupervisionDatasets.some((item) => item.id === dataset!.id)) {
            importedSupervisionDatasets.push(dataset);
          }
        }

        let datasetForAllocation: SupervisionDataset | undefined;
        if (supervisionDatasetId.startsWith('upload:')) {
          const idx = Number(supervisionDatasetId.slice('upload:'.length));
          datasetForAllocation = supervisionDatasetByUploadIndex.get(idx);
        } else if (supervisionDatasetId) {
          datasetForAllocation = existingSupervision.find((d) => d.id === supervisionDatasetId) ?? selectedSavedSupervision ?? undefined;
          if (datasetForAllocation && supervisionAvailabilitySourceId === supervisionDatasetId) {
            const updated = await updateSupervisionDataset(datasetForAllocation.id, { availability: supervisionAvailability });
            if (updated) {
              datasetForAllocation = updated;
              const idxExisting = existingSupervision.findIndex((d) => d.id === updated.id);
              if (idxExisting >= 0) existingSupervision[idxExisting] = updated;
            }
          }
        } else {
          datasetForAllocation = undefined; // explicit "No supervision allocation"
        }

        allocationDataset = datasetForAllocation;
        if (datasetForAllocation && rooms.length === 0) {
          warnings.push('Supervision allocation skipped because no rooms were selected.');
        }
        if (datasetForAllocation && rooms.length > 0) {
          const dateLabel = effectiveSupervisionDateLabel || matchDateLabel(datasetForAllocation.dates, examDate);
          const datasetForRun = supervisionAvailabilitySourceId === supervisionDatasetId
            ? { ...datasetForAllocation, availability: supervisionAvailability }
            : datasetForAllocation;
          if (dateLabel) {
            try {
              const existingLoad = await supervisionCounts(datasetForAllocation.id);
              const customPerRoomById = supervisorsMode === 'custom'
                ? Object.fromEntries(rooms.map((room) => {
                    const key = `${room.block}__${room.name}`;
                    return [room.id, Math.max(1, Number(customPerRoom[key] ?? 1))];
                  }))
                : undefined;
              const plan = allocateSupervisors(
                datasetForRun,
                rooms,
                dateLabel,
                existingLoad,
                Math.max(1, supervisorsPerRoom || 1),
                customPerRoomById,
                department || undefined,
                supervisionAllocationMode
              );
              const assignments: SupervisionAssignment[] = [
                ...plan.roomAssignments.map((entry) => ({
                  id: newId(),
                  facultyId: entry.facultyId,
                  kind: 'room' as const,
                  roomId: entry.roomId,
                  roomName: entry.roomName,
                  block: entry.block,
                })),
                ...plan.relief.map((entry) => ({
                  id: newId(),
                  facultyId: entry.facultyId,
                  kind: 'relief' as const,
                })),
              ];
              if (assignments.length > 0) {
                await saveAllocation({
                  datasetId: datasetForAllocation.id,
                  examSessionId: exam.id,
                  date: examDate,
                  session,
                  dateLabel,
                  assignments,
                  createdBy: authUserId,
                });
              }
            } catch (caught) {
              warnings.push(`Supervision allocation for "${datasetForAllocation.title}" failed: ${toErrorMessage(caught)}`);
            }
          } else {
            warnings.push(`No matching supervision date label found for exam date ${examDate}.`);
          }
        }
      }

      // 6. Seating Chart module: imported seating charts win; otherwise
      //    generate the arrangement from the students + rooms as before.
      let arrangement = undefined as Awaited<ReturnType<typeof saveArrangement>> | undefined;
      if (seatingUploads.length > 0) {
        for (const upload of seatingUploads) {
          try {
            const rows = upload.seating ?? [];
            if (rows.length === 0) continue;
            const latest = await getLatestArrangement(exam.id);
            const version = (latest?.version ?? 0) + 1;
            const importedSeaters = buildImportedSeaters({
              rows,
              students,
              rooms,
              examSessionId: exam.id,
              version,
              assignedBy: authUserId,
            });
            if (importedSeaters.length === 0) {
              warnings.push(`Seating chart "${upload.file.name}" had no rows matching known rooms.`);
              continue;
            }
            arrangement = await saveArrangement({
              examSessionId: exam.id,
              seaters: importedSeaters,
              strategy: 'sequential',
              strategyConfig: { strategy: 'sequential', skipEmptySeats: false } as any,
              metadata: computeSeatingMetadata(importedSeaters, rooms),
              generatedBy: authUserId,
              changeType: 'generated',
              changeDescription: `Imported seating chart from ${upload.file.name}`,
            });
          } catch (caught) {
            warnings.push(`Seating chart "${upload.file.name}" could not be imported: ${toErrorMessage(caught)}`);
          }
        }
      }
      if (!arrangement && students.length > 0 && rooms.length > 0) {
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
          assignedBy: authUserId,
          version: 1,
        });

        arrangement = await saveArrangement({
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
          generatedBy: authUserId,
          changeType: 'generated',
          changeDescription: 'Auto setup generated seating',
        });
      }
      arrangement = arrangement ?? (await getLatestArrangement(exam.id));

      // 7. Documents module: generate + save every output (seating chart,
      //    gate copy, door copy, attendance sheet, supervision chart).
      const generatedDocuments: Array<{ fileName: string; blob: Blob }> = [];
      if (arrangement) {
        const docTypes = ['seating_chart', 'gate_copy', 'door_copy', 'attendance_sheet'] as const;
        for (const type of docTypes) {
          try {
            const res = await generateDocument({
              exam,
              settings,
              arrangement,
              type,
              generatedBy: authUserId,
              filters: {},
            } as any);
            if (res?.document) {
              generatedDocuments.push({ fileName: res.document.fileName, blob: res.blob });
              try { await downloadDocument(res.document); } catch { /* download may be blocked by browser */ }
            }
          } catch (caught) {
            warnings.push(`Document "${type}" was not generated: ${toErrorMessage(caught)}`);
          }
        }
      }

      const supervisionDocsToGenerate = [...importedSupervisionDatasets];
      if (allocationDataset && !supervisionDocsToGenerate.some((d) => d.id === allocationDataset!.id)) {
        supervisionDocsToGenerate.push(allocationDataset);
      }
      for (const dataset of supervisionDocsToGenerate) {
        try {
          const allocations = await listAllocations(dataset.id);
          const doc = await generateSupervisionChartDocument({
            exam,
            dataset,
            allocations,
            generatedBy: authUserId,
            arrangementId: arrangement?.id,
            sourceSeatingVersion: arrangement?.version,
          });
          generatedDocuments.push({ fileName: doc.fileName, blob: new Blob() });
          try { await downloadDocument(doc); } catch { /* download may be blocked by browser */ }
        } catch (caught) {
          warnings.push(`Supervision chart document for "${dataset.title}" was not generated: ${toErrorMessage(caught)}`);
        }
      }

      // Save timetable (step 5) into Timetable module.
      let savedTimetableCount = ttImported.length;
      if (ttImported.length === 0) {
        if (ttRows.length === 0) {
          throw new Error('Timetable must have at least one row.');
        }
        const badRow = ttRows.findIndex((r) => !r.date?.trim() || !r.time?.trim() || !r.courseCode?.trim() || !r.courseName?.trim());
        if (badRow !== -1) {
          throw new Error(`Timetable row ${badRow + 1}: Date, Time, Course Code and Course Name are all required.`);
        }
        try {
          const tt = await saveTimetable({
            title: ttTitle || `Timetable ${ttDepartment}${ttSemester}K ${ttDivision}`,
            department: ttDepartment,
            semester: ttSemester,
            division: ttDivision,
            classLabel: ttClassLabel || `Class: ${ttDepartment}${ttSemester}K - A/B/C/D`,
            termType: ttSemester % 2 === 0 ? 'even' : 'odd',
            rows: ttRows.map((r) => ({ id: r.id || newId(), date: r.date, time: r.time, courseCode: r.courseCode, courseName: r.courseName })),
            createdBy: authUserId,
          });
          void tt;
          savedTimetableCount = 1;
        } catch (caught) {
          warnings.push(`Timetable was not saved: ${toErrorMessage(caught)}`);
        }
      }

      await loadExams();
      selectExam(exam.id);
      const summary = [
        `Students: ${finalStudentCount} saved`,
        `Rooms: ${rooms.length} saved`,
        `Timetable: ${savedTimetableCount > 0 ? `${savedTimetableCount} saved` : 'not saved'}`,
        `Exams: 1 saved`,
        `Seating: ${arrangement ? 'saved' : 'not generated'}`,
        `Supervision: ${importedSupervisionDatasets.length} dataset(s)${supervisionDatasetId ? ' + allocation saved' : ' saved'}`,
        `Templates: ${uploads.length + formatFiles.length} file(s) saved`,
        `Documents: ${generatedDocuments.length} saved`,
      ].join(' · ');
      notify.success('Auto setup complete', `Exam "${exam.name}" created. ${summary}.`);
      if (warnings.length > 0) {
        notify.warning('Auto setup completed with warnings', warnings[0]!);
      }
      onCompleted();
      onClose();
    } catch (e) {
      setError(toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleTimetableUpload(file: File, dept: 'IF' | 'CO' | 'TE') {
    const name = file.name.toLowerCase();
    if (!name.endsWith('.docx')) {
      notify.error('Invalid file', `${file.name}: only Word (.docx) timetable files are allowed.`);
      return;
    }
    setBusy(true);
    try {
      try { await saveUploadedAsTemplate(file, guessTemplateType(file.name), true); } catch { /* template save non-fatal */ }
      const parsed = await parseTimetableFile(file);
      const imported: Awaited<ReturnType<typeof parseTimetableFile>> = [];
      for (const t of parsed) {
        const saved = await saveTimetable({ ...t, department: dept, createdBy: authUserId });
        imported.push({ ...t, department: dept, title: saved.title });
      }
      if (imported.length > 0) {
        setTtImported((prev) => [...prev, ...imported]);
        setTtUploadedNames((prev) => [...prev, `${dept}: ${file.name}`]);
        const first = imported[0]!;
        setTtTitle(first.title);
        setTtDepartment(dept);
        setTtSemester(first.semester || 1);
        setTtClassLabel(first.classLabel || ttClassLabel);
        setTtRows((first.rows || []).map((r) => ({ id: r.id || newId(), date: r.date, time: r.time, courseCode: r.courseCode, courseName: r.courseName })));
        notify.success('Timetable uploaded', `${dept}: ${imported.length} timetable(s) saved to Timetable module and Templates.`);
      }
    } catch (caught) {
      notify.error('Timetable upload failed', toErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const canNextFromUpload = hasImportableUpload;

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="Auto Setup Wizard" size="lg">
      <div className="space-y-5">
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Sparkles className="h-4 w-4 text-primary-600" />
          <span>Upload student lists, seating charts and supervision charts together. Each file is detected and saved to its module, rooms/exam are created, and generated documents are saved in Documents.</span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 lg:grid-cols-8">
          {([
            ['upload','Upload'],
            ['sheets','Sheets'],
            ['formats','Formats'],
            ['rooms','Rooms'],
            ['timetable','Time Table'],
            ['supervision','Supervisors'],
            ['exam','Exam'],
            ['review','Review'],
          ] as [Step,string][]).map(([s, label], i) => (
            <div key={s} className={`rounded-full px-3 py-1.5 text-center ${step===s ? 'bg-primary-100 text-primary-800 font-semibold' : 'bg-slate-100 text-slate-500'}`}>
              {i+1}. {label}
            </div>
          ))}
        </div>

        {error && <Alert tone="error" title="Setup error">{error}</Alert>}

        {step === 'upload' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-dashed border-primary-300 bg-primary-50/50 p-5">
              <label className="block text-sm font-medium text-slate-800 mb-2">Upload data workbooks (.xlsx)</label>
              <input
                type="file"
                accept=".xlsx"
                multiple
                onChange={(e) => void handleFiles(Array.from(e.target.files ?? []))}
                className="block w-full text-sm"
              />
              <p className="mt-2 text-xs text-slate-500">
                Upload student list(s), seating chart(s) and supervision chart(s) together — each file is detected automatically and saved to its module (Students / Seating Chart / Supervision). Uploaded files are also mirrored in Templates.
              </p>
            </div>
            {uploads.length > 0 && (
              <div className="rounded-lg bg-white border p-3 text-sm text-slate-700 space-y-2">
                <div className="font-medium flex items-center gap-2"><FileSpreadsheet className="h-4 w-4 text-primary-600" />{uploads.length} file(s) classified</div>
                <ul className="text-xs text-slate-600 space-y-1">
                  {uploads.map((u) => (
                    <li key={u.file.name + u.file.size} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-800">{u.file.name}</span>
                      <span className={`rounded-full px-2 py-0.5 font-semibold ${u.kind === 'students' ? 'bg-primary-100 text-primary-800' : u.kind === 'seating' ? 'bg-sky-100 text-sky-800' : 'bg-violet-100 text-violet-800'}`}>
                        {uploadKindLabel(u.kind)}
                      </span>
                      <span className="text-slate-500">
                        {u.kind === 'students'
                          ? `${u.sheets.length} sheet(s)`
                          : u.kind === 'seating'
                            ? `${u.seating?.length ?? 0} row(s)`
                            : `${(u.supervision?.departments ?? []).reduce((n, d) => n + d.faculties.length, 0)} faculty`}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="text-xs text-slate-500">{sheets.length} student sheet{sheets.length === 1 ? '' : 's'} ready to import</div>
              </div>
            )}
            <Input label="Dataset name" value={datasetName} onChange={(e) => setDatasetName(e.target.value)} />
          </div>
        )}

        {step === 'sheets' && (
          <div className="space-y-4">
            {!file || sheets.length === 0 ? (
              <Alert tone="info">
                No student-list workbook detected. {seatingUploads.length > 0 ? `${allSeatingRows.length} seating-chart row(s)` : ''}
                {seatingUploads.length > 0 && supervisionUploads.length > 0 ? ' and ' : ''}
                {supervisionUploads.length > 0 ? `${supervisionUploads.length} supervision workbook(s)` : ''}
                {seatingUploads.length === 0 && supervisionUploads.length === 0 ? ' Upload a student workbook to import students.' : ' will be saved directly to their modules.'}
              </Alert>
            ) : (
              <div className="rounded-lg bg-white border p-3 space-y-3">
                <div className="font-medium flex items-center gap-2 text-sm text-slate-700"><FileSpreadsheet className="h-4 w-4 text-primary-600" />{file.name}</div>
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
              <Alert tone="success">Format templates already exist ({formatTemplates.length}). You can continue, or upload more format files.</Alert>
            )}
            <div className="rounded-xl border border-primary-200 bg-primary-50/40 p-4 space-y-2">
              <label className="block text-sm font-medium text-slate-800">Add all format files {hasTemplates ? '(optional)' : '(required)'}</label>
              <input
                type="file"
                multiple
                accept=".xlsx,.docx,.pdf"
                onChange={(e) => void handleFormatFiles(Array.from(e.target.files ?? []))}
                className="block w-full text-sm"
              />
              <p className="text-xs text-slate-600">Select all format/template files from the <code>formats</code> folder (door copy, gate copy, attendance, supervision chart, question paper, timetable formats, etc.). Only .xlsx/.docx/.pdf are accepted. They will be saved in Templates.</p>
            </div>
            {formatFiles.length > 0 ? (
              <div className="rounded-lg border bg-white p-3 text-sm text-slate-700">
                <div className="font-medium mb-2">{formatFiles.length} format file(s) saved to Templates</div>
                <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600">
                  {formatFiles.map((f) => <li key={f.name + f.size}>{f.name}</li>)}
                </ul>
              </div>
            ) : (
              <Alert tone={hasTemplates ? 'info' : 'warning'}>{hasTemplates ? 'No new format files selected. Existing templates will be used.' : 'Format files are required. Please upload all required format files to continue.'}</Alert>
            )}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <div className="text-sm font-medium text-slate-800">Timetable format (per department)</div>
                <p className="text-xs text-slate-500">Upload timetable Word format for each department.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {(['IF','CO','TE'] as const).map((dept) => (
                  <label key={dept} className="block rounded-lg border border-slate-200 p-3">
                    <span className="block text-sm font-medium text-slate-700 mb-2">{dept} timetable format</span>
                    <input
                      type="file"
                      accept=".docx,.pdf"
                      className="block w-full text-xs"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.currentTarget.value = '';
                        if (!f) return;
                        setDeptTimetableFormats((prev) => ({ ...prev, [dept]: f }));
                        try {
                          await saveUploadedAsTemplate(f, guessTemplateType(f.name), true);
                          notify.success('Timetable format saved', `${dept}: ${f.name}`);
                        } catch { /* non-fatal */ }
                      }}
                    />
                    {deptTimetableFormats[dept] && <span className="mt-2 block text-xs text-primary-700">{deptTimetableFormats[dept]?.name}</span>}
                  </label>
                ))}
              </div>
            </div>

            {formatTemplates.length > 0 && (
              <div className="rounded-lg border bg-white p-3">
                <div className="text-sm font-medium text-slate-800 mb-2">Format templates in this workspace ({formatTemplates.length})</div>
                <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600 max-h-40 overflow-y-auto">
                  {formatTemplates.map((t) => (
                    <li key={t.id}>{t.name} <span className="text-slate-400">· {t.type}</span></li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {step === 'timetable' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Time Table</h3>
              <p className="text-sm text-slate-500">Upload department timetable(s) or create one manually. Uploaded timetables are saved to the Timetable module and Templates automatically. Even semesters: 2/4/6, Odd: 1/3/5.</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <div className="text-sm font-medium text-slate-800">Upload timetable (per department)</div>
                <p className="text-xs text-slate-500">Upload each department timetable separately (Word .docx only). Files are saved to Templates and imported into the Timetable module.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {(['IF','CO','TE'] as const).map((dept) => (
                  <label key={dept} className="block rounded-lg border border-slate-200 p-3">
                    <span className="block text-sm font-medium text-slate-700 mb-2">{dept} timetable</span>
                    <input
                      type="file"
                      accept=".docx"
                      className="block w-full text-xs"
                      onChange={(e) => { const f = e.target.files?.[0]; e.currentTarget.value=''; if (f) void handleTimetableUpload(f, dept); }}
                    />
                  </label>
                ))}
              </div>
              {ttUploadedNames.length > 0 && (
                <div className="text-xs text-primary-700">Uploaded: {ttUploadedNames.join(', ')} ({ttImported.length} timetable(s) saved)</div>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Select label="Department" value={ttDepartment} onChange={(e) => {
                const dep = e.target.value as 'IF'|'CO'|'TE';
                setTtDepartment(dep);
                const cls = `${dep}${ttSemester}K`;
                setTtClassLabel(`Class: ${cls} - A/B/C/D`);
                setTtTitle(`Timetable ${cls} ${ttDivision}`);
              }} options={[{value:'IF',label:'IF'},{value:'CO',label:'CO'},{value:'TE',label:'TE'}]} />
              <Select label="Semester" value={String(ttSemester)} onChange={(e) => {
                const sem = Number(e.target.value);
                setTtSemester(sem);
                const cls = `${ttDepartment}${sem}K`;
                setTtClassLabel(`Class: ${cls} - A/B/C/D`);
                setTtTitle(`Timetable ${cls} ${ttDivision}`);
              }} options={[1,2,3,4,5,6].map((s)=>({value:String(s),label:`Sem ${s} (${s%2===0?'Even':'Odd'})`}))} />
              <Select label="Division" value={ttDivision} onChange={(e) => {
                const div = e.target.value as 'A'|'B'|'C'|'D';
                setTtDivision(div);
                setTtTitle(`Timetable ${ttDepartment}${ttSemester}K ${div}`);
              }} options={[{value:'A',label:'A'},{value:'B',label:'B'},{value:'C',label:'C'},{value:'D',label:'D'}]} />
              <Select label="Class" value={`${ttDepartment}${ttSemester}K`} onChange={(e) => {
                const sem = Number(e.target.value.replace(/\D/g,'')) || ttSemester;
                setTtSemester(sem);
                setTtClassLabel(`Class: ${ttDepartment}${sem}K - A/B/C/D`);
                setTtTitle(`Timetable ${ttDepartment}${sem}K ${ttDivision}`);
              }} options={[1,2,3,4,5,6].map((s)=>({value:`${ttDepartment}${s}K`,label:`${ttDepartment}${s}K`}))} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Title" value={ttTitle} onChange={(e) => setTtTitle(e.target.value)} />
              <Input label="Class label" value={ttClassLabel} onChange={(e) => setTtClassLabel(e.target.value)} />
            </div>
            <div className="text-sm">
              <span className={`rounded-full px-3 py-1 font-medium ${ttSemester % 2 === 0 ? 'bg-primary-100 text-primary-800' : 'bg-amber-100 text-amber-800'}`}>
                {ttSemester % 2 === 0 ? 'EVEN' : 'ODD'} SEMESTER
              </span>
              <span className="ml-2 text-slate-500">{ttClassLabel}</span>
            </div>
            <div className="overflow-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">Date</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">Time</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">Course Code</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">Course Name</th>
                    <th className="px-2 py-2 w-12"></th>
                  </tr>
                </thead>
                <tbody>
                  {ttRows.map((row) => {
                    const courseOptions = getCourseOptions(ttDepartment, ttSemester);
                    return (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={row.date} onChange={(e) => setTtRows((prev)=>prev.map((r)=>r.id===row.id?{...r,date:e.target.value}:r))} placeholder="DD/MM/YYYY" /></td>
                      <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={row.time} onChange={(e) => setTtRows((prev)=>prev.map((r)=>r.id===row.id?{...r,time:e.target.value}:r))} placeholder="10:00 - 1:00" /></td>
                      <td className="px-2 py-1.5">
                        {courseOptions.length > 0 ? (
                          <select className="app-input !py-1.5" value={row.courseCode} onChange={(e) => {
                            const code = e.target.value;
                            const match = courseOptions.find((c) => c.code === code);
                            setTtRows((prev)=>prev.map((r)=>r.id===row.id?{...r,courseCode:code, courseName: match?.name ?? r.courseName}:r));
                          }}>
                            <option value="">Select code</option>
                            {row.courseCode && !courseOptions.some((c)=>c.code===row.courseCode) && <option value={row.courseCode}>{row.courseCode}</option>}
                            {courseOptions.filter((c)=>c.code).map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
                          </select>
                        ) : (
                          <input className="app-input !py-1.5" value={row.courseCode} onChange={(e) => setTtRows((prev)=>prev.map((r)=>r.id===row.id?{...r,courseCode:e.target.value}:r))} placeholder="Code" />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {courseOptions.length > 0 ? (
                          <select className="app-input !py-1.5" value={row.courseName} onChange={(e) => {
                            const name = e.target.value;
                            const match = courseOptions.find((c) => c.name === name);
                            setTtRows((prev)=>prev.map((r)=>r.id===row.id?{...r,courseName:name, courseCode: match?.code ?? r.courseCode}:r));
                          }}>
                            <option value="">Select course</option>
                            {row.courseName && !courseOptions.some((c)=>c.name===row.courseName) && <option value={row.courseName}>{row.courseName}</option>}
                            {courseOptions.map((c) => <option key={(c.code||'nocode')+c.name} value={c.name}>{c.name}</option>)}
                          </select>
                        ) : (
                          <input className="app-input !py-1.5" value={row.courseName} onChange={(e) => setTtRows((prev)=>prev.map((r)=>r.id===row.id?{...r,courseName:e.target.value}:r))} placeholder="Course name" />
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right"><button type="button" className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setTtRows((prev)=>prev.filter((r)=>r.id!==row.id))}>×</button></td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Button variant="secondary" onClick={() => setTtRows((prev)=>[...prev,{id:newId(),date:'',time:'',courseCode:'',courseName:''}])}>Add row</Button>
          </div>
        )}

        {step === 'supervision' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Supervisors</h3>
              <p className="text-sm text-slate-500">Select supervision data, department, availability, and allocation settings.</p>
            </div>
            <Alert tone="info">
              Select the supervision workbook/dataset and allocation settings. The dataset and allocation will be saved to the Supervision module during setup.
            </Alert>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">Supervision dataset</label>
                <select
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  value={supervisionDatasetId}
                  onChange={(e) => { setSupervisionTouched(true); setSupervisionDatasetId(e.target.value); }}
                >
                  <option value="">No supervision allocation</option>
                  {supervisionUploads.length > 0 && (
                    <optgroup label="Uploaded workbooks">
                      {supervisionUploads.map((u, i) => (
                        <option key={`upload:${i}`} value={`upload:${i}`}>{u.file.name} (uploaded)</option>
                      ))}
                    </optgroup>
                  )}
                  {supervisionDatasets.length > 0 && (
                    <optgroup label="Saved datasets">
                      {supervisionDatasets.map((d) => (
                        <option key={d.id} value={d.id}>{d.title}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  {supervisionUploads.length > 0
                    ? `${supervisionUploads.length} supervision workbook(s) uploaded in this wizard.`
                    : 'No supervision workbook uploaded. You can still use a saved dataset or import one here.'}
                </p>
                <div className="mt-2">
                  <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    Import supervision workbook
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.currentTarget.value = '';
                        if (!f) return;
                        setBusy(true);
                        setError(null);
                        try {
                          const classified = await classifyWorkbook(f);
                          if (classified.kind !== 'supervision' || !classified.supervision) {
                            throw new Error('This file is not a recognized supervision workbook.');
                          }
                          try { await saveUploadedAsTemplate(classified.file, templateTypeForUpload(classified), true); } catch { /* non-fatal */ }
                          const nextIndex = uploads.filter((u) => u.kind === 'supervision').length;
                          setUploads((prev) => [...prev, classified]);
                          setSupervisionDatasetId(`upload:${nextIndex}`);
                          setSupervisionTouched(true);
                          setSupervisionAvailabilitySourceId(''); // force reload availability for new selection
                          notify.success('Supervision workbook loaded', classified.file.name);
                        } catch (err) {
                          setError(toErrorMessage(err));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">Exam date label (workbook)</label>
                <select
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  value={effectiveSupervisionDateLabel}
                  onChange={(e) => setSupervisionDateLabel(e.target.value)}
                  disabled={!supervisionDatasetId || supervisionDates.length === 0}
                >
                  {supervisionDates.length === 0 ? (
                    <option value="">No date labels found</option>
                  ) : (
                    supervisionDates.map((d) => <option key={d} value={d}>{d}</option>)
                  )}
                </select>
                <p className="mt-1 text-xs text-slate-500">Matched to exam date when possible.</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">Department (for supervision)</label>
                <select
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                >
                  {DEPARTMENT_OPTIONS.map((o) => <option key={o.value || 'all'} value={o.value}>{o.label}</option>)}
                </select>
                <p className="mt-1 text-xs text-slate-500">Allocation will prefer/filter faculty from this department.</p>
              </div>
            </div>

            <div className="rounded-lg border bg-white p-4 space-y-3">
              <div className="text-sm font-medium text-slate-800">Allocation order</div>
              <div className="flex flex-wrap gap-4 text-sm text-slate-700">
                {(['random', 'balanced'] as const).map((mode) => (
                  <label key={mode} className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="supervisionAllocationMode"
                      checked={supervisionAllocationMode === mode}
                      onChange={() => setSupervisionAllocationMode(mode)}
                    />
                    {mode === 'random' ? 'Random (recommended)' : 'Balanced (sequential/load-based)'}
                  </label>
                ))}
              </div>
            </div>

            <div className="rounded-lg border bg-white p-4 space-y-3">
              <div className="text-sm font-medium text-slate-800">Supervisors per room</div>
              <div className="flex flex-wrap gap-4 text-sm text-slate-700">
                {(['1', '2', '3', 'custom'] as const).map((mode) => (
                  <label key={mode} className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="supervisorsMode"
                      checked={supervisorsMode === mode}
                      onChange={() => {
                        setSupervisorsMode(mode);
                        if (mode !== 'custom') setSupervisorsPerRoom(Number(mode));
                      }}
                    />
                    {mode === 'custom' ? 'Custom (per room)' : mode}
                  </label>
                ))}
              </div>

              {supervisorsMode === 'custom' ? (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {roomGroups.flatMap((g) => g.rooms).map((room) => (
                    <label key={room.key} className="flex items-center justify-between gap-3 rounded border border-slate-200 px-3 py-2 text-sm">
                      <span className="text-slate-700">{room.name} <span className="text-slate-400">({room.block})</span></span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-sm"
                        value={customPerRoom[room.key] ?? 1}
                        onChange={(e) => setCustomPerRoom((prev) => ({ ...prev, [room.key]: Math.max(1, Number(e.target.value) || 1) }))}
                      />
                    </label>
                  ))}
                  {roomGroups.flatMap((g) => g.rooms).length === 0 && (
                    <p className="text-xs text-slate-500">No rooms available. Add/select rooms in the Rooms step.</p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">{supervisorsPerRoom} supervisor(s) will be assigned per selected room.</p>
              )}
            </div>

            {supervisionDatasetId && (selectedUploadedSupervision?.supervision || selectedSavedSupervision) && (
              <div className="rounded-lg border bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-slate-800">Availability ({effectiveSupervisionDateLabel || 'no date'})</div>
                    <p className="text-xs text-slate-500">Edit availability for the selected date label before allocation. Changes are saved to the Supervision module.</p>
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" variant="secondary" size="sm" disabled={!effectiveSupervisionDateLabel} onClick={() => {
                      const date = effectiveSupervisionDateLabel;
                      if (!date) return;
                      const src = selectedUploadedSupervision?.supervision ?? selectedSavedSupervision;
                      if (!src) return;
                      const needle = department.trim().toLowerCase();
                      const next: Record<string, Record<string, boolean>> = { ...supervisionAvailability };
                      for (const dep of src.departments ?? []) for (const f of dep.faculties ?? []) {
                        if (needle && (f.department || dep.department || '').trim().toLowerCase() !== needle && (dep.department || '').trim().toLowerCase() !== needle) continue;
                        next[f.id] = { ...(next[f.id] ?? {}), [date]: true };
                      }
                      setSupervisionAvailability(next);
                    }}>Mark all</Button>
                    <Button type="button" variant="secondary" size="sm" disabled={!effectiveSupervisionDateLabel} onClick={() => {
                      const date = effectiveSupervisionDateLabel;
                      if (!date) return;
                      const src = selectedUploadedSupervision?.supervision ?? selectedSavedSupervision;
                      if (!src) return;
                      const needle = department.trim().toLowerCase();
                      const next: Record<string, Record<string, boolean>> = { ...supervisionAvailability };
                      for (const dep of src.departments ?? []) for (const f of dep.faculties ?? []) {
                        if (needle && (f.department || dep.department || '').trim().toLowerCase() !== needle && (dep.department || '').trim().toLowerCase() !== needle) continue;
                        next[f.id] = { ...(next[f.id] ?? {}), [date]: false };
                      }
                      setSupervisionAvailability(next);
                    }}>Clear</Button>
                  </div>
                </div>
                <div className="max-h-56 overflow-auto rounded border border-slate-200">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50 sticky top-0">
                      <tr>
                        <th className="px-2 py-2 text-left font-medium text-slate-600">Faculty</th>
                        <th className="px-2 py-2 text-left font-medium text-slate-600">Department</th>
                        <th className="px-2 py-2 text-center font-medium text-slate-600">Available</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(selectedUploadedSupervision?.supervision?.departments ?? selectedSavedSupervision?.departments ?? []).flatMap((dep) =>
                        (dep.faculties ?? [])
                          .filter((f) => {
                            if (!department.trim()) return true;
                            const needle = department.trim().toLowerCase();
                            return (f.department || dep.department || '').trim().toLowerCase() === needle || (dep.department || '').trim().toLowerCase() === needle;
                          })
                          .map((f) => {
                          const checked = Boolean(supervisionAvailability?.[f.id]?.[effectiveSupervisionDateLabel]);
                          return (
                            <tr key={f.id} className="border-t border-slate-100">
                              <td className="px-2 py-1.5 text-slate-800">{f.name}</td>
                              <td className="px-2 py-1.5 text-slate-500">{dep.department || f.department || '-'}</td>
                              <td className="px-2 py-1.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!effectiveSupervisionDateLabel}
                                  onChange={(e) => {
                                    const date = effectiveSupervisionDateLabel;
                                    if (!date) return;
                                    setSupervisionAvailability((prev) => ({
                                      ...prev,
                                      [f.id]: { ...(prev[f.id] ?? {}), [date]: e.target.checked },
                                    }));
                                  }}
                                />
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {supervisionDatasetId && (
              <div className="rounded-lg border bg-slate-50 p-4">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="text-sm font-medium text-slate-800">Allocation preview</div>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setSupervisionPreviewSeed((n) => n + 1)}>Refresh preview</Button>
                </div>
                {!supervisionPreview ? (
                  <p className="text-xs text-slate-500">Select a dataset and date label to preview.</p>
                ) : supervisionPreview.reason ? (
                  <p className="text-xs text-amber-700">{supervisionPreview.reason}</p>
                ) : (
                  <div className="space-y-1 text-xs text-slate-700">
                    <div>Available faculty for <b>{effectiveSupervisionDateLabel || 'selected date'}</b>: <b>{supervisionPreview.available}</b></div>
                    <div>Required supervisor slots: <b>{supervisionPreview.required}</b></div>
                    <div>Planned room assignments: <b>{supervisionPreview.plan?.roomAssignments.length ?? 0}</b></div>
                    <div>Relief supervisors: <b>{supervisionPreview.plan?.relief.length ?? 0}</b></div>
                    {supervisionPreview.plan && supervisionPreview.available < supervisionPreview.required && (
                      <div className="text-amber-700">Not enough available faculty for all required slots.</div>
                    )}
                    {supervisionPreview.plan && supervisionPreview.plan.roomAssignments.length > 0 && (
                      <div className="mt-2 max-h-40 overflow-auto rounded border border-slate-200 bg-white">
                        <table className="min-w-full text-xs">
                          <thead className="bg-slate-50 sticky top-0">
                            <tr>
                              <th className="px-2 py-1.5 text-left font-medium text-slate-600">Room</th>
                              <th className="px-2 py-1.5 text-left font-medium text-slate-600">Assigned faculty</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(() => {
                              const src = selectedUploadedSupervision?.supervision ?? selectedSavedSupervision;
                              const byRoom = new Map<string, { room: string; names: string[] }>();
                              for (const a of supervisionPreview.plan!.roomAssignments) {
                                const k = `${a.block}__${a.roomName}`;
                                const item = byRoom.get(k) ?? { room: `${a.roomName} (${a.block})`, names: [] };
                                const name = src?.departments.flatMap((d) => d.faculties).find((f) => f.id === a.facultyId)?.name ?? a.facultyId;
                                item.names.push(name);
                                byRoom.set(k, item);
                              }
                              return [...byRoom.entries()].map(([k, v]) => (
                                <tr key={k} className="border-t border-slate-100">
                                  <td className="px-2 py-1.5 text-slate-800">{v.room}</td>
                                  <td className="px-2 py-1.5 text-slate-600">{v.names.join(', ')}</td>
                                </tr>
                              ));
                            })()}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <Alert tone="info">
              Uploaded supervision workbooks are saved to the Supervision module. The allocation is saved for the exam when a matching date label exists.
            </Alert>
          </div>
        )}

        {step === 'rooms' && (
          <div className="space-y-4">
            <Alert tone="info">
              Tick a block to select all its rooms, then choose the benches for each room. Benches can never exceed the room's maximum capacity.
            </Alert>
            <div className="space-y-3">
              {roomGroups.length === 0 ? (
                <Alert tone="warning">No blocks or rooms available. Add blocks/rooms first.</Alert>
              ) : (
                roomGroups.map((group) => {
                  const allSelected = group.rooms.every((r) => selectedPresetRooms[r.key] ?? true);
                  const selectedCount = group.rooms.filter((r) => selectedPresetRooms[r.key] ?? true).length;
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
                                for (const r of group.rooms) next[r.key] = checked;
                                return next;
                              });
                            }}
                          />
                          {group.block}
                        </label>
                        <span className="text-xs text-slate-500">{selectedCount}/{group.rooms.length} selected</span>
                      </div>
                      <div className="space-y-2">
                        {group.rooms.map((room) => {
                          const key = room.key;
                          const selected = selectedPresetRooms[key] ?? true;
                          const maxBenches = Math.max(1, room.maxBenches);
                          const fallbackClasses = room.existing?.assignedClasses?.length
                            ? room.existing.assignedClasses
                            : room.existing?.assignedClass
                              ? [room.existing.assignedClass]
                              : [];
                          const cfg = presetRoomConfig[key] ?? {
                            benches: room.existing?.benches ?? maxBenches,
                            classes: fallbackClasses,
                          };
                          const benches = Math.min(Math.max(1, cfg.benches || maxBenches), maxBenches);
                          return (
                            <div key={key} className={`grid gap-2 items-start rounded-md border px-2 py-2 sm:grid-cols-[auto_90px_minmax(0,1fr)_150px] ${selected ? 'bg-primary-50/40 border-primary-100' : 'bg-slate-50 border-slate-100 opacity-70'}`}>
                              <label className="inline-flex items-center gap-2 text-sm text-slate-800 pt-2">
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={(e) => setSelectedPresetRooms((prev) => ({ ...prev, [key]: e.target.checked }))}
                                />
                                <span className="font-medium">{room.name}</span>
                              </label>
                              <div className="text-xs text-slate-500 pt-2">Max: {maxBenches}</div>
                              <div>
                                <div className="text-xs font-medium text-slate-600 mb-1">Classes</div>
                                <div className="max-h-36 overflow-y-auto rounded border border-slate-200 bg-white p-2 grid gap-1 sm:grid-cols-2">
                                  {availableClasses.length === 0 ? (
                                    <p className="text-xs text-slate-400 sm:col-span-2">No classes found yet.</p>
                                  ) : (
                                    availableClasses.map((c) => {
                                      const checked = cfg.classes.includes(c);
                                      return (
                                        <label key={c} className={`inline-flex items-center gap-2 text-xs ${selected ? 'text-slate-700' : 'text-slate-400'}`}>
                                          <input
                                            type="checkbox"
                                            disabled={!selected}
                                            checked={checked}
                                            onChange={(e) => {
                                              const nextClasses = e.target.checked
                                                ? [...cfg.classes, c]
                                                : cfg.classes.filter((item) => item !== c);
                                              setPresetRoomConfig((prev) => ({ ...prev, [key]: { ...cfg, classes: nextClasses } }));
                                            }}
                                          />
                                          {c}
                                        </label>
                                      );
                                    })
                                  )}
                                </div>
                              </div>
                              <Select
                                label={`Benches (max ${maxBenches})`}
                                value={String(benches)}
                                disabled={!selected}
                                onChange={(e) => setPresetRoomConfig((prev) => ({ ...prev, [key]: { ...cfg, benches: Number(e.target.value) } }))}
                                options={Array.from({ length: maxBenches }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
              <div className="text-xs text-slate-500">
                {selectedRoomCount} room(s) selected. Select rooms, tick class(es), and choose benches (capped at each room's maximum).
              </div>
            </div>
          </div>
        )}

        {step === 'exam' && (
          <div className="grid grid-cols-2 gap-3">
            <Input label="Exam name" value={examName} onChange={(e) => setExamName(e.target.value)} />
            <Select label="Term" value={examTerm} onChange={(e) => setExamTerm(e.target.value as any)} options={[{value:'WINTER',label:'Winter'},{value:'SUMMER',label:'Summer'}]} />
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
              <div className="font-semibold text-slate-900 mb-2 flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-primary-600" />Ready to run</div>
              <ul className="text-sm text-slate-700 space-y-1">
                <li>• Students: <b>{validation?.validRows ?? 0}</b> valid rows{file ? <> from <b>{file.name}</b></> : null}{importMode === 'all' ? <> (all {sheets.length} sheets together + each sheet saved separately)</> : null}</li>
                <li>• Seating chart uploads: <b>{seatingUploads.length > 0 ? `${seatingUploads.length} file(s), ${allSeatingRows.length} row(s)` : 'generated from students'}</b></li>
                <li>• Supervision uploads: <b>{supervisionUploads.length > 0 ? `${supervisionUploads.length} file(s)` : 'none'}</b>{supervisionDatasetId ? <> · dataset <b>{selectedUploadedSupervision?.file.name ?? selectedSavedSupervision?.title ?? supervisionDatasetId}</b> · date <b>{effectiveSupervisionDateLabel || 'N/A'}</b> · <b>{supervisorsMode === 'custom' ? 'custom per room' : `${supervisorsPerRoom}/room`}</b> · <b>{supervisionAllocationMode}</b></> : ' · no allocation selected'}</li>
                <li>• Rooms: <b>{selectedRoomCount} selected room(s)</b></li>
                <li>• Timetable: <b>{ttDepartment}{ttSemester}K</b> Div <b>{ttDivision}</b> ({ttSemester % 2 === 0 ? 'Even' : 'Odd'}) · <b>{ttRows.filter(r=>r.date||r.time||r.courseCode||r.courseName).length}</b> row(s)</li>
                <li>• Exam: <b>{examName}</b> on <b>{examDate}</b> ({session})</li>
                <li>• Output: seating + gate copy + door copy + attendance + supervision (saved in Documents)</li>
                <li>• Uploaded data files will be saved in their modules and mirrored in Templates</li>
                <li>• Format files: <b>{formatFiles.length > 0 ? `${formatFiles.length} file(s) will be saved as templates` : (hasTemplates ? `using ${formatTemplates.length} existing format template(s)` : 'none')}</b></li>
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
                  step === 'exam' ? 'supervision' :
                  step === 'supervision' ? 'timetable' :
                  step === 'timetable' ? 'rooms' :
                  step === 'rooms' ? 'formats' :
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
                  step === 'sheets' ? 'formats' :
                  step === 'formats' ? 'rooms' :
                  step === 'rooms' ? 'timetable' :
                  step === 'timetable' ? 'supervision' :
                  step === 'supervision' ? 'exam' :
                  'review'
                )}
                disabled={busy || (step === 'upload' && uploads.length === 0) || (step === 'sheets' && !canNextFromUpload) || (step === 'formats' && !hasTemplates && formatFiles.length === 0)}
              >
                Next <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
            ) : (
              <Button onClick={() => void runAutoSetup()} disabled={busy} className="bg-primary-600 hover:bg-primary-700 text-white">
                <Wand2 className="h-4 w-4 mr-2" /> {busy ? 'Setting up...' : 'Run Auto Setup'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
