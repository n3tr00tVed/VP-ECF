import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  FileSpreadsheet,
  History,
  Lock,
  LockOpen,
  Printer,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type {
  Room,
  SeatingArrangement,
  SeatingStrategyConfig,
  SeatingVersion,
  SingleSeater,
  Student,
  TableColumn,
  VersionChangeType,
} from '@/types';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Alert, EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { Checkbox, Input, Select, Textarea } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import { Tabs, TabPanel } from '@/components/ui/Tabs';
import { SeatGrid } from '@/components/seating/SeatGrid';
import { RoomCapacityPanel } from '@/components/seating/RoomCapacityPanel';
import {
  generateSeating,
  moveStudent,
  swapSeaters,
  validateSeating,
  type SeatCellSelection,
  type SeatSelection,
} from '@/services/seating/engine';
import {
  computeSeatingMetadata,
  getLatestArrangement,
  listSeatingVersions,
  saveArrangement,
  setArrangementLocked,
} from '@/services/repositories/seating';
import { countOutdated } from '@/services/repositories/documents';
import { updateExamSession } from '@/services/repositories/exams';
import { getAllStudentsForDataset } from '@/services/repositories/students';
import { getRoomsByIds, listActiveRooms } from '@/services/repositories/rooms';
import { benchLabel } from '@/utils/seating';
import { downloadBlob } from '@/utils/download';
import { formatDate, formatNumber, formatTime } from '@/utils/format';
import { toErrorMessage } from '@/utils/errors';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue, useTabs } from '@/hooks/useUi';
import { useExamStore } from '@/stores/useExamStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { notify } from '@/stores/useUIStore';

const CHANGE_TYPE_LABELS: Record<VersionChangeType, string> = {
  generated: 'Generated',
  manual_move: 'Manual move',
  bulk_move: 'Bulk move',
  room_change: 'Room change',
  strategy_regenerate: 'Strategy regenerate',
  restore: 'Restore',
  undo: 'Undo',
  redo: 'Redo',
};

type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

function changeTypeTone(type: VersionChangeType): Tone {
  switch (type) {
    case 'generated':
      return 'primary';
    case 'strategy_regenerate':
      return 'info';
    case 'restore':
      return 'warning';
    case 'manual_move':
    case 'bulk_move':
    case 'room_change':
      return 'success';
    default:
      return 'neutral';
  }
}

function parsePositiveInt(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  return Math.floor(numeric);
}

function formatStamp(iso: string): string {
  const time = iso.length >= 16 ? formatTime(iso.slice(11, 16)) : '—';
  return `${formatDate(iso)} · ${time}`;
}

function compareRooms(a: Room, b: Room): number {
  const byBlock = a.block.localeCompare(b.block, undefined, { numeric: true, sensitivity: 'base' });
  if (byBlock !== 0) return byBlock;
  return a.roomNumber.localeCompare(b.roomNumber, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function compareSeaters(a: SingleSeater, b: SingleSeater): number {
  const byBlock = a.block.localeCompare(b.block, undefined, { numeric: true, sensitivity: 'base' });
  if (byBlock !== 0) return byBlock;
  const byRoom = a.roomName.localeCompare(b.roomName, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  if (byRoom !== 0) return byRoom;
  if (a.bench !== b.bench) return a.bench - b.bench;
  if (a.seat !== b.seat) return a.seat - b.seat;
  return a.studentName.localeCompare(b.studentName);
}

interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  tone: 'primary' | 'danger';
  action: () => void;
}

/**
 * Seating chart workspace.
 *
 * A seating arrangement is the single source of truth for every downstream
 * document, so this page never mutates a saved arrangement: local edits live in
 * component state until they are committed as a brand new version through
 * `saveArrangement`, which also extends the audit trail.
 *
 * Every read and write is scoped to the examination selected in the top bar —
 * examinations never share students, rooms or arrangements.
 */
export function SeatingChartPage() {
  const navigate = useNavigate();

  const exams = useExamStore(state => state.exams);
  const selectedExamId = useExamStore(state => state.selectedExamId);
  const exam = useMemo(
    () => exams.find(item => item.id === selectedExamId),
    [exams, selectedExamId]
  );

  const user = useAuthStore(state => state.user);
  const canManage = useAuthStore(state => state.can('seating.manage'));
  const actor = user?.displayName?.trim() || user?.email || 'system';

  const examId = exam?.id ?? '';
  const datasetId = exam?.datasetId ?? '';
  const examRoomsKey = exam ? exam.rooms.join('|') : '';

  const { active, setActive } = useTabs('arrangement');

  // -------------------------------------------------------------------------
  // Loaded data (all scoped to the selected examination)
  // -------------------------------------------------------------------------
  const studentsState = useAsync<Student[]>(
    () => (datasetId ? getAllStudentsForDataset(datasetId) : Promise.resolve([])),
    [datasetId]
  );

  const roomsState = useAsync<Room[]>(() => {
    const ids = examRoomsKey ? examRoomsKey.split('|') : [];
    return ids.length > 0 ? getRoomsByIds(ids) : listActiveRooms();
  }, [examRoomsKey]);

  const arrangementState = useAsync<SeatingArrangement | undefined>(
    () => (examId ? getLatestArrangement(examId) : Promise.resolve(undefined)),
    [examId]
  );

  const outdatedState = useAsync<number>(
    () => (examId ? countOutdated(examId) : Promise.resolve(0)),
    [examId]
  );

  const students = useMemo(() => studentsState.data ?? [], [studentsState.data]);
  const rooms = useMemo(() => roomsState.data ?? [], [roomsState.data]);
  const latest = arrangementState.data;
  const availableClasses = useMemo(
    () => [...new Set(students.map((s) => s.className).filter(Boolean))].sort((a,b)=>a.localeCompare(b)),
    [students]
  );

  // -------------------------------------------------------------------------
  // Seating controls
  // -------------------------------------------------------------------------
  const [maxPerRoom, setMaxPerRoom] = useState('');
  const [maxBenchesByClass, setMaxBenchesByClass] = useState<Record<string, string>>({});
  const [keepClassesTogether, setKeepClassesTogether] = useState(false);
  const [changeNote, setChangeNote] = useState('');
  const [examDate, setExamDate] = useState('');
  const [examSessionTime, setExamSessionTime] = useState<'morning' | 'afternoon'>('morning');

  const strategyConfig = useMemo<SeatingStrategyConfig>(
    () => ({
      strategy: 'sequential',
      maxPerRoom: parsePositiveInt(maxPerRoom),
      skipEmptySeats: false,
      keepClassesTogether,
    }),
    [maxPerRoom, keepClassesTogether]
  );

  // -------------------------------------------------------------------------
  // Local working copy of the arrangement
  // -------------------------------------------------------------------------
  const [seaters, setSeaters] = useState<SingleSeater[]>([]);
  const [dirty, setDirty] = useState(false);
  const [undoStack, setUndoStack] = useState<SingleSeater[][]>([]);
  const [saving, setSaving] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [selectedSeat, setSelectedSeat] = useState<SeatSelection | null>(null);
  const [query, setQuery] = useState('');
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [previewVersion, setPreviewVersion] = useState<SeatingVersion | null>(null);

  // Re-sync the working copy whenever the stored arrangement changes.
  useEffect(() => {
    const valid = latest && latest.examSessionId === examId ? latest : undefined;
    setSeaters(valid ? valid.seaters : []);
    setChangeNote('');
    setDirty(false);
    setUndoStack([]);
    setSelectedSeat(null);
    setSelectedStudentId(null);
  }, [latest, examId]);

  // Mirror saved controls.
  useEffect(() => {
    if (!latest) return;
    setMaxPerRoom(
      latest.strategyConfig.maxPerRoom === undefined ? '' : String(latest.strategyConfig.maxPerRoom)
    );
    setKeepClassesTogether(Boolean(latest.strategyConfig.keepClassesTogether));
  }, [latest]);

  useEffect(() => {
    if (!exam) return;
    setExamDate(exam.date || '');
    setExamSessionTime(exam.session === 'afternoon' ? 'afternoon' : 'morning');
  }, [exam]);

  // Warn when a different examination is selected while edits are pending.
  const dirtyRef = useRef(false);
  const previousExamId = useRef('');
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    const changed = previousExamId.current !== '' && previousExamId.current !== examId;
    previousExamId.current = examId;
    if (changed && dirtyRef.current) {
      notify.warning(
        'Unsaved seat changes were discarded',
        'The working arrangement was reset for the newly selected examination.'
      );
    }
  }, [examId]);

  // Browser-level guard for tab close / reload while edits are pending.
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // -------------------------------------------------------------------------
  // Derived views
  // -------------------------------------------------------------------------
  const activeRooms = useMemo(() => rooms.filter(room => room.isActive), [rooms]);

  const usedRoomIds = useMemo(() => new Set(seaters.map(seater => seater.roomId)), [seaters]);

  const roomOptions = useMemo(() => {
    return rooms
      .filter(room => usedRoomIds.has(room.id) || room.isActive)
      .slice()
      .sort(compareRooms);
  }, [rooms, usedRoomIds]);

  useEffect(() => {
    if (roomOptions.length === 0) {
      if (selectedRoomId !== '') setSelectedRoomId('');
      return;
    }
    if (roomOptions.some(room => room.id === selectedRoomId)) return;
    const firstUsed = roomOptions.find(room => usedRoomIds.has(room.id));
    setSelectedRoomId((firstUsed ?? roomOptions[0])!.id);
  }, [roomOptions, selectedRoomId, usedRoomIds]);

  const selectedRoom = rooms.find(room => room.id === selectedRoomId);

  const roomSeaters = useMemo(
    () => seaters.filter(seater => seater.roomId === selectedRoomId).sort(compareSeaters),
    [seaters, selectedRoomId]
  );

  const validation = useMemo(
    () => validateSeating(seaters, students, rooms),
    [seaters, students, rooms]
  );

  const sortedSeaters = useMemo(() => seaters.slice().sort(compareSeaters), [seaters]);

  const seatedStudents = useMemo(() => {
    const seen = new Set<string>();
    const list: SingleSeater[] = [];
    for (const seater of sortedSeaters) {
      if (seen.has(seater.studentId)) continue;
      seen.add(seater.studentId);
      list.push(seater);
    }
    return list;
  }, [sortedSeaters]);

  const debouncedQuery = useDebouncedValue(query, 250);
  const matches = useMemo(() => {
    const term = debouncedQuery.trim().toLowerCase();
    if (term.length < 2) return [];
    return seatedStudents
      .filter(seater =>
        `${seater.studentName} ${seater.registerNumber} ${seater.className}`
          .toLowerCase()
          .includes(term)
      )
      .slice(0, 8);
  }, [debouncedQuery, seatedStudents]);

  const selectedSeater = useMemo(
    () => seaters.find(seater => seater.studentId === selectedStudentId),
    [seaters, selectedStudentId]
  );

  const nextVersion = (latest?.version ?? 0) + 1;
  const locked = Boolean(latest?.locked);

  const arrangementId = latest?.id ?? '';
  const versionsState = useAsync<SeatingVersion[]>(
    () => (arrangementId ? listSeatingVersions(arrangementId) : Promise.resolve([])),
    [arrangementId]
  );

  const previewSummary = useMemo(() => {
    if (!previewVersion) return null;
    const byRoom = new Map<string, number>();
    const byClass = new Map<string, number>();
    for (const seater of previewVersion.seaters) {
      const roomKey = `${seater.block ? `${seater.block} · ` : ''}${seater.roomName}`;
      byRoom.set(roomKey, (byRoom.get(roomKey) ?? 0) + 1);
      const classKey = seater.className || 'No class';
      byClass.set(classKey, (byClass.get(classKey) ?? 0) + 1);
    }
    return {
      total: previewVersion.seaters.length,
      rooms: [...byRoom.entries()].sort((left, right) => right[1] - left[1]),
      classes: [...byClass.entries()].sort((left, right) => right[1] - left[1]),
      sample: previewVersion.seaters.slice().sort(compareSeaters).slice(0, 40),
    };
  }, [previewVersion]);

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  function pushUndo(): void {
    setUndoStack(stack => [seaters, ...stack].slice(0, 10));
  }

  function guardUnsaved(title: string, action: () => void): void {
    if (!dirty) {
      action();
      return;
    }
    setConfirmRequest({
      title,
      message:
        'You have seat changes that have not been saved as a version yet. They will be discarded.',
      confirmLabel: 'Discard and continue',
      tone: 'danger',
      action,
    });
  }

  /**
   * Recomputing every seat is destructive to local edits, so it is always
   * confirmed once a stored arrangement exists.
   */
  function confirmRecompute(title: string, action: () => void): void {
    if (!latest) {
      action();
      return;
    }
    setConfirmRequest({
      title,
      message: dirty
        ? 'Unsaved seat changes will be discarded and every seat will be recomputed.'
        : 'Every seat will be recomputed. The previous version stays in the version history.',
      confirmLabel: dirty ? 'Discard and recompute' : 'Continue',
      tone: dirty ? 'danger' : 'primary',
      action,
    });
  }

  function performGenerate(config: SeatingStrategyConfig, description: string): void {
    if (!exam) return;
    const result = generateSeating({
      students,
      rooms,
      config,
      examSessionId: exam.id,
      assignedBy: actor,
      version: nextVersion,
    });

    pushUndo();
    setSeaters(result.seaters);
    setDirty(true);
    setSelectedSeat(null);
    setSelectedStudentId(null);

    const firstUsed = result.usedRooms[0];
    if (firstUsed) setSelectedRoomId(firstUsed.id);

    // Per-class max benches (optional). Less than max is allowed; exceeding max is an error.
    let benchLimitExceeded = false;
    const classBenchCounts = new Map<string, Set<string>>();
    for (const s of result.seaters) {
      const key = s.className || 'Unknown';
      const set = classBenchCounts.get(key) ?? new Set<string>();
      set.add(`${s.roomId}__${s.bench}`);
      classBenchCounts.set(key, set);
    }
    const over: string[] = [];
    for (const [cls, benches] of classBenchCounts.entries()) {
      const limit = parsePositiveInt(maxBenchesByClass[cls] ?? '');
      if (limit !== undefined && benches.size > limit) {
        over.push(`${cls}: ${benches.size} benches (max ${limit})`);
      }
    }
    if (over.length > 0) {
      benchLimitExceeded = true;
      notify.error('Bench limit exceeded', over.join(', '));
    }

    if (result.unassigned.length > 0) {
      notify.warning(
        `${result.unassigned.length} student${result.unassigned.length === 1 ? '' : 's'} could not be seated`,
        'Add or activate more rooms, or lower the seats-per-room cap.'
      );
    } else if (!benchLimitExceeded) {
      notify.success('Seating generated', description);
    }
  }

  function handleGenerate(): void {
    if (activeRooms.length === 0) {
      notify.warning(
        'No active rooms available',
        'Add rooms with seats before generating a seating plan.'
      );
      return;
    }
    const description = `Generated (${examSessionTime}, ${examDate || exam?.date || 'no date'})${keepClassesTogether ? ', classes kept together' : ''}`;
    confirmRecompute('Regenerate the arrangement?', () =>
      performGenerate(strategyConfig, description)
    );
  }

  function handleReapply(): void {
    if (activeRooms.length === 0) {
      notify.warning(
        'No active rooms available',
        'Add rooms with seats before applying a seating plan.'
      );
      return;
    }
    if (latest) {
      const saved = latest.strategyConfig;
      confirmRecompute('Re-apply the saved settings?', () =>
        performGenerate(saved, 'Re-applied saved seating settings')
      );
      return;
    }
    performGenerate(strategyConfig, 'Applied seating settings');
  }

  function handleUndo(): void {
    const previous = undoStack[0];
    if (!previous) return;
    setSeaters(previous);
    setUndoStack(stack => stack.slice(1));
    setDirty(true);
    notify.info('Reverted the last unsaved change');
  }

  function handleDiscard(): void {
    if (!dirty) return;
    setConfirmRequest({
      title: 'Discard unsaved changes?',
      message: 'The working arrangement will be reset to the latest saved version.',
      confirmLabel: 'Discard changes',
      tone: 'danger',
      action: () => {
        setSeaters(latest?.seaters ?? []);
        setUndoStack([]);
        setSelectedSeat(null);
        setSelectedStudentId(null);
        setDirty(false);
      },
    });
  }

  async function persist(
    changeType: VersionChangeType,
    description: string,
    target: SingleSeater[] = seaters
  ): Promise<void> {
    if (!exam) return;
    setSaving(true);
    try {
      // Keep exam date/session in sync with the seating setup controls.
      if ((examDate && examDate !== exam.date) || examSessionTime !== exam.session) {
        await updateExamSession(exam.id, {
          date: examDate || exam.date,
          session: examSessionTime,
        });
        await useExamStore.getState().load();
      }
      await saveArrangement({
        examSessionId: exam.id,
        seaters: target,
        strategy: 'sequential',
        strategyConfig,
        metadata: computeSeatingMetadata(target, rooms),
        generatedBy: actor,
        changeType,
        changeDescription: description,
        locked,
      });
      arrangementState.reload();
      outdatedState.reload();
      notify.success('New version saved', description);
    } catch (error) {
      notify.error('Could not save the version', toErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  function requestSave(): void {
    if (!canManage) {
      notify.warning('You do not have permission to manage seating');
      return;
    }
    if (seaters.length === 0) {
      notify.warning('Nothing to save', 'Generate a seating arrangement first.');
      return;
    }
    const changeType: VersionChangeType = latest ? 'strategy_regenerate' : 'generated';
    const description =
      changeNote.trim() || (latest ? 'Regenerated seating arrangement' : 'Initial assignment');

    if (validation.errors.length > 0) {
      setConfirmRequest({
        title: 'Save with conflicts?',
        message: `${validation.errors.length} blocking issue${
          validation.errors.length === 1 ? '' : 's'
        } were detected. The version is still recorded so the audit trail stays complete.`,
        confirmLabel: 'Save anyway',
        tone: 'danger',
        action: () => {
          void persist(changeType, description);
        },
      });
      return;
    }

    void persist(changeType, description);
  }

  async function handleToggleLock(): Promise<void> {
    if (!latest || !canManage) return;
    const next = !latest.locked;
    try {
      await setArrangementLocked(latest.id, next);
      arrangementState.reload();
      notify.success(
        next ? 'Arrangement locked' : 'Arrangement unlocked',
        next
          ? 'Seat edits are disabled for this version until it is unlocked again.'
          : 'Seat edits are enabled again for a new version.'
      );
    } catch (error) {
      notify.error('Could not change the lock state', toErrorMessage(error));
    }
  }

  function handleSeatClick(seat: SeatCellSelection): void {
    const room = selectedRoom;
    if (!room) return;

    if (locked) {
      notify.warning(
        'This arrangement is locked',
        'Unlock the latest version before editing seats.'
      );
      return;
    }

    setSelectedSeat({
      roomId: room.id,
      bench: seat.bench,
      seat: seat.seat,
      seatNumber: seat.seatNumber,
    });

    if (!selectedStudentId) {
      if (seat.seater) setSelectedStudentId(seat.seater.studentId);
      return;
    }

    const current = seaters.find(seater => seater.studentId === selectedStudentId);
    if (!current) {
      setSelectedStudentId(seat.seater ? seat.seater.studentId : null);
      return;
    }

    if (current.roomId === room.id && current.bench === seat.bench && current.seat === seat.seat)
      return;

    if (seat.seater && seat.seater.id !== current.id) {
      const occupant = seat.seater;
      setConfirmRequest({
        title: 'Swap seats?',
        message: `${current.studentName} (Bench ${benchLabel(current.bench)} in ${current.roomName}) and ${occupant.studentName} (Bench ${benchLabel(occupant.bench)} in ${occupant.roomName}) will exchange seats.`,
        confirmLabel: 'Swap seats',
        tone: 'primary',
        action: () => {
          pushUndo();
          setSeaters(swapSeaters(seaters, current.id, occupant.id));
          setDirty(true);
          notify.success('Seats swapped', `${current.studentName} ↔ ${occupant.studentName}`);
        },
      });
      return;
    }

    const outcome = moveStudent(
      seaters,
      current.id,
      { roomId: room.id, bench: seat.bench, seat: seat.seat },
      {
        roomName: room.name,
        block: room.block,
        assignedBy: actor,
        version: nextVersion,
        reason: 'Manual seat move',
      }
    );

    if (outcome.error) {
      notify.error('Seat not available', outcome.error);
      return;
    }

    pushUndo();
    setSeaters(outcome.seaters);
    setDirty(true);
    notify.success(
      `${current.studentName} moved`,
      `Bench ${benchLabel(seat.bench)} in ${room.name}${seat.seater ? '' : ' (was empty)'}`
    );
  }

  function handleExport(): void {
    if (seaters.length === 0) {
      notify.warning('Nothing to export', 'Generate or load a seating arrangement first.');
      return;
    }
    const rows = sortedSeaters.map(seater => ({
      'Roll No': seater.registerNumber,
      Name: seater.studentName,
      Class: seater.className,
      Block: seater.block,
      Room: seater.roomName,
      Bench: benchLabel(seater.bench),
    }));

    const sheet = XLSX.utils.json_to_sheet(rows);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Seating');
    const output = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;

    downloadBlob(
      new Blob([output], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      `${exam?.name ?? 'seating'}-seating.xlsx`
    );
    notify.success('Seating exported', `${rows.length} rows written to the workbook.`);
  }

  function handleRestore(version: SeatingVersion): void {
    setConfirmRequest({
      title: `Restore version ${version.version}?`,
      message:
        'A brand new arrangement version is created from this snapshot. All newer versions stay in the history and nothing is deleted.',
      confirmLabel: 'Restore as new version',
      tone: 'primary',
      action: () => {
        void persist(
          'restore',
          `Restored from version ${version.version}: ${version.changeDescription}`,
          version.seaters
        );
      },
    });
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  if (!exam) {
    return (
      <>
        <PageHeader
          title="Seating chart"
          description="Deterministic seating arrangements, capacity validation and a full version history."
        />
        <EmptyState
          title="No examination selected"
          description="Choose an examination in the top bar (or create one first) before building a seating arrangement."
          action={
            <Button variant="outline" onClick={() => navigate('/examinations')}>
              Go to examinations
            </Button>
          }
        />
      </>
    );
  }

  if (!exam.datasetId) {
    return (
      <>
        <PageHeader title="Seating chart" description={`${exam.name} · ${exam.session}`} />
        <EmptyState
          title="This examination has no student dataset"
          description="Import the student list for this examination before generating seating."
          action={
            <Button variant="outline" onClick={() => navigate('/examinations')}>
              Configure the examination
            </Button>
          }
        />
      </>
    );
  }

  const versionColumns: TableColumn<SeatingVersion>[] = [
    {
      key: 'version',
      header: 'Version',
      width: 96,
      render: (_value, row) => (
        <span className="flex items-center gap-2">
          <Badge tone={row.version === latest?.version ? 'primary' : 'neutral'}>
            v{row.version}
          </Badge>
        </span>
      ),
    },
    {
      key: 'changeType',
      header: 'Change',
      width: 150,
      render: value => (
        <Badge tone={changeTypeTone(value as VersionChangeType)}>
          {CHANGE_TYPE_LABELS[value as VersionChangeType]}
        </Badge>
      ),
    },
    {
      key: 'changeDescription',
      header: 'Description',
      render: value => <span className="text-slate-700">{String(value)}</span>,
    },
    { key: 'changedBy', header: 'Changed by', width: 160 },
    {
      key: 'changedAt',
      header: 'When',
      width: 190,
      render: value => (
        <span className="tabular-nums text-slate-600">{formatStamp(String(value))}</span>
      ),
    },
    {
      key: 'actions',
      header: '',
      width: 260,
      align: 'right',
      render: (_value, row) => (
        <span className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => setPreviewVersion(row)}>
            Preview
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!canManage || saving}
            onClick={() => handleRestore(row)}
          >
            Restore
          </Button>
        </span>
      ),
    },
  ];

  const roomSelectOptions = roomOptions.map(room => ({
    value: room.id,
    label: `${room.block ? `${room.block} · ` : ''}${room.roomNumber} — ${room.name}${
      usedRoomIds.has(room.id) ? '' : ' (unused)'
    }`,
  }));

  const versions = versionsState.data ?? [];

  return (
    <>
      <PageHeader
        title="Seating chart"
        description={`${exam.name} · ${formatDate(exam.date)} · ${exam.session} · ${formatNumber(
          students.length
        )} students in the dataset`}
        breadcrumb="Seating"
        actions={<Link to="/templates?type=seating_chart"><Button variant="outline" size="sm">Upload Seating Chart format</Button></Link>}
      />

      <Tabs
        items={[
          { id: 'arrangement', label: 'Arrangement' },
          { id: 'history', label: 'Version history' },
        ]}
        active={active}
        onChange={setActive}
        className="no-print"
      />

      {/* ---------------------------------------------------------------- */}
      <TabPanel id="arrangement" active={active}>
        {(studentsState.error || roomsState.error || arrangementState.error) && (
          <div className="mb-3 space-y-2">
            {studentsState.error && (
              <ErrorState message={studentsState.error} onRetry={studentsState.reload} />
            )}
            {roomsState.error && (
              <ErrorState message={roomsState.error} onRetry={roomsState.reload} />
            )}
            {arrangementState.error && (
              <ErrorState message={arrangementState.error} onRetry={arrangementState.reload} />
            )}
          </div>
        )}

        {studentsState.loading || roomsState.loading ? (
          <LoadingBlock label="Loading examination data…" />
        ) : (
          <div className="space-y-4">
            {/* Seating controls */}
            <Card className="no-print">
              <CardHeader
                title="Seating setup"
                description="Set room limits and grouping, then generate a seating arrangement."
                actions={
                  <Badge tone={locked ? 'warning' : 'neutral'}>
                    {latest
                      ? `Current: v${latest.version}${locked ? ' · locked' : ''}`
                      : 'Not generated yet'}
                  </Badge>
                }
              />
              <CardBody className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Input
                    label="Max seats per room"
                    type="number"
                    min={1}
                    value={maxPerRoom}
                    disabled={!canManage || locked}
                    placeholder="No limit"
                    hint="Caps how many students share one room."
                    onChange={event => setMaxPerRoom(event.target.value)}
                  />
                  <div className="sm:col-span-2 lg:col-span-4">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <p className="text-sm font-medium text-slate-800">Max benches per class (optional)</p>
                      <p className="text-xs text-slate-500 mt-1">Set a maximum for each class. Less than max is allowed. If a class exceeds its max, an error is shown.</p>
                      {availableClasses.length === 0 ? (
                        <p className="text-xs text-slate-500 mt-2">No classes found in the selected dataset.</p>
                      ) : (
                        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          {availableClasses.map((cls) => (
                            <Input
                              key={cls}
                              label={cls}
                              type="number"
                              min={1}
                              value={maxBenchesByClass[cls] ?? ''}
                              disabled={!canManage || locked}
                              placeholder="No limit"
                              onChange={(event) => setMaxBenchesByClass((prev) => ({ ...prev, [cls]: event.target.value }))}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col justify-end gap-2 pb-1">
                    <Checkbox
                      label="Keep classes together"
                      hint="Groups the same class into contiguous seats."
                      checked={keepClassesTogether}
                      disabled={!canManage || locked}
                      onChange={event => setKeepClassesTogether(event.target.checked)}
                    />
                  </div>
                  <Input
                    label="Date"
                    type="date"
                    value={examDate}
                    disabled={!canManage}
                    onChange={event => setExamDate(event.target.value)}
                  />
                  <Select
                    label="Session"
                    options={[{ value: 'morning', label: 'Morning' }, { value: 'afternoon', label: 'Afternoon' }]}
                    value={examSessionTime}
                    disabled={!canManage}
                    onChange={event => setExamSessionTime(event.target.value as 'morning' | 'afternoon')}
                  />
                </div>

                <Textarea
                  label="Change note"
                  hint="Recorded in the version history for this save."
                  value={changeNote}
                  rows={2}
                  placeholder="e.g. Moved class CSE-B to Block B after room reallocation"
                  onChange={event => setChangeNote(event.target.value)}
                />
              </CardBody>
            </Card>

            {/* Actions */}
            <Card className="no-print">
              <CardBody className="flex flex-wrap items-center gap-2">
                <Button
                  icon={<Sparkles className="h-4 w-4" />}
                  disabled={!canManage || locked}
                  onClick={handleGenerate}
                >
                  {latest ? 'Regenerate' : 'Generate seating'}
                </Button>
                <Button
                  variant="outline"
                  icon={<RefreshCw className="h-4 w-4" />}
                  disabled={!canManage || locked}
                  onClick={handleReapply}
                >
                  Re-apply saved
                </Button>
                <Button
                  variant="secondary"
                  icon={<Save className="h-4 w-4" />}
                  loading={saving}
                  disabled={!canManage || !dirty}
                  onClick={requestSave}
                >
                  Save as new version
                </Button>
                <Button
                  variant="outline"
                  icon={<Undo2 className="h-4 w-4" />}
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                >
                  Undo
                </Button>
                <Button
                  variant="outline"
                  icon={locked ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                  disabled={!canManage || !latest}
                  onClick={() =>
                    guardUnsaved(locked ? 'Unlock this version?' : 'Lock this version?', () => {
                      void handleToggleLock();
                    })
                  }
                >
                  {locked ? 'Unlock version' : 'Lock version'}
                </Button>
                <Button
                  variant="outline"
                  icon={<FileSpreadsheet className="h-4 w-4" />}
                  disabled={seaters.length === 0}
                  onClick={handleExport}
                >
                  Export Excel
                </Button>
                <Button
                  variant="outline"
                  icon={<Printer className="h-4 w-4" />}
                  disabled={!selectedRoom}
                  onClick={() => window.print()}
                >
                  Print chart
                </Button>

                <span className="ml-auto flex items-center gap-2 text-xs">
                  {dirty ? (
                    <>
                      <Badge tone="warning">Unsaved changes</Badge>
                      <Button variant="ghost" size="sm" onClick={handleDiscard}>
                        Discard
                      </Button>
                    </>
                  ) : (
                    <Badge tone="success">In sync with saved version</Badge>
                  )}
                </span>
              </CardBody>
            </Card>

            {outdatedState.data !== undefined && outdatedState.data > 0 && (
              <Alert tone="info" title={`${outdatedState.data} generated document(s) are outdated`}>
                Saving a new version marks documents built on older versions as outdated so they can
                be regenerated from the latest seating.
              </Alert>
            )}

            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              {/* Chart */}
              <div className="space-y-3">
                <Card className="no-print">
                  <CardHeader
                    title="Seat editor"
                    description="Pick a student, then click a seat to move them. Clicking an occupied seat offers a swap."
                    actions={
                      <div className="w-full min-w-[16rem] sm:w-64">
                        <label className="sr-only" htmlFor="seating-student-search">
                          Search seated students
                        </label>
                        <div className="relative">
                          <Search
                            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            id="seating-student-search"
                            className="app-input pl-8"
                            placeholder="Search seated student…"
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                          />
                        </div>
                      </div>
                    }
                  />
                  <CardBody className="space-y-3">
                    {selectedSeater ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
                        <span>
                          <span className="font-medium text-slate-800">
                            {selectedSeater.studentName}
                          </span>
                          <span className="ml-2 text-xs text-slate-600 tabular-nums">
                            {selectedSeater.registerNumber} ·{' '}
                            {selectedSeater.className || 'No class'} · {selectedSeater.roomName} ·
                            Bench {benchLabel(selectedSeater.bench)}
                          </span>
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<X className="h-3.5 w-3.5" />}
                          onClick={() => setSelectedStudentId(null)}
                        >
                          Clear
                        </Button>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        No student selected. Click a seat on the chart, or search above to pick one,
                        then click the destination seat.
                      </p>
                    )}

                    {selectedSeat && (
                      <p className="text-xs text-slate-500">
                        Focused bench:{' '}
                        <span className="font-medium text-slate-700">
                          Bench {benchLabel(selectedSeat.bench)}
                        </span>{' '}
                        in{' '}
                        {rooms.find(room => room.id === selectedSeat.roomId)?.name ?? 'this room'}
                        {selectedSeater
                          ? ' — click another seat to move the selected student there.'
                          : ''}
                      </p>
                    )}

                    {matches.length > 0 && (
                      <ul className="max-h-40 overflow-y-auto rounded-md border border-slate-200">
                        {matches.map(match => (
                          <li key={match.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedStudentId(match.studentId);
                                setQuery('');
                              }}
                              className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm hover:bg-slate-50"
                            >
                              <span className="truncate text-slate-800">{match.studentName}</span>
                              <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                                {match.registerNumber} · {match.roomName} · Bench{' '}
                                {benchLabel(match.bench)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardBody>
                </Card>

                <div className="no-print flex flex-wrap items-end gap-3">
                  <div className="min-w-[16rem] flex-1">
                    <Select
                      label="Room"
                      options={roomSelectOptions}
                      value={selectedRoomId}
                      placeholder={
                        roomSelectOptions.length === 0 ? 'No rooms available' : undefined
                      }
                      onChange={event => setSelectedRoomId(event.target.value)}
                    />
                  </div>
                  <p className="pb-2 text-xs text-slate-500">
                    {roomOptions.length} room{roomOptions.length === 1 ? '' : 's'} available ·{' '}
                    {activeRooms.length} active
                  </p>
                </div>

                {selectedRoom ? (
                  <SeatGrid
                    room={selectedRoom}
                    seaters={roomSeaters}
                    highlightStudentId={selectedStudentId ?? undefined}
                    selectedSeat={selectedSeat}
                    onSeatClick={handleSeatClick}
                  />
                ) : activeRooms.length === 0 ? (
                  <EmptyState
                    title="No active rooms"
                    description="Add rooms with benches and seats, or activate the rooms configured for this examination."
                    action={
                      <Button variant="outline" onClick={() => navigate('/rooms')}>
                        Manage rooms
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    title="No room selected"
                    description="Choose a room above to view its seating chart."
                  />
                )}
              </div>

              {/* Validation */}
              <div className="no-print space-y-3">
                <Card>
                  <CardHeader
                    title="Capacity & integrity"
                    description="Independently validated from the working arrangement."
                  />
                  <CardBody>
                    <RoomCapacityPanel validation={validation} />
                  </CardBody>
                </Card>
              </div>
            </div>
          </div>
        )}
      </TabPanel>

      {/* ---------------------------------------------------------------- */}
      <TabPanel id="history" active={active}>
        {!latest ? (
          <EmptyState
            icon={<History className="h-8 w-8" aria-hidden="true" />}
            title="No versions yet"
            description="Generate a seating arrangement and save it to start the version history."
          />
        ) : (
          <div className="space-y-3">
            <Alert tone="info" title="Immutable audit trail">
              Every save creates a new version. Restoring an older snapshot writes a new version on
              top — newer history is never deleted or rewritten.
            </Alert>

            {versionsState.error && (
              <ErrorState message={versionsState.error} onRetry={versionsState.reload} />
            )}

            <DataTable<SeatingVersion>
              columns={versionColumns}
              rows={versions}
              rowKey={row => row.id}
              loading={versionsState.loading}
              dense
              emptyTitle="No versions recorded"
              emptyDescription="Save the arrangement to record its first version."
            />
          </div>
        )}
      </TabPanel>

      {/* Preview modal */}
      <Modal
        open={previewVersion !== null}
        onClose={() => setPreviewVersion(null)}
        title={previewVersion ? `Version ${previewVersion.version}` : 'Version'}
        description={previewVersion ? CHANGE_TYPE_LABELS[previewVersion.changeType] : undefined}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setPreviewVersion(null)}>
              Close
            </Button>
            <Button
              variant="secondary"
              disabled={!canManage || saving || !previewVersion}
              onClick={() => {
                if (previewVersion) handleRestore(previewVersion);
              }}
            >
              Restore as new version
            </Button>
          </>
        }
      >
        {previewVersion && previewSummary && (
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500">Changed by</dt>
                <dd className="font-medium text-slate-800">{previewVersion.changedBy}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Changed at</dt>
                <dd className="font-medium text-slate-800 tabular-nums">
                  {formatStamp(previewVersion.changedAt)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">Description</dt>
                <dd className="text-slate-800">{previewVersion.changeDescription}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Previous version</dt>
                <dd className="text-slate-800">
                  {previewVersion.previousVersion === null
                    ? '—'
                    : `v${previewVersion.previousVersion}`}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Students seated</dt>
                <dd className="text-slate-800 tabular-nums">
                  {formatNumber(previewSummary.total)}
                </dd>
              </div>
            </dl>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Rooms used
                </p>
                <ul className="space-y-0.5 text-xs text-slate-700">
                  {previewSummary.rooms.map(([name, count]) => (
                    <li
                      key={name}
                      className="flex justify-between gap-3 border-b border-slate-100 py-0.5 last:border-0"
                    >
                      <span className="truncate">{name}</span>
                      <span className="tabular-nums text-slate-500">{count}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Classes
                </p>
                <ul className="space-y-0.5 text-xs text-slate-700">
                  {previewSummary.classes.map(([name, count]) => (
                    <li
                      key={name}
                      className="flex justify-between gap-3 border-b border-slate-100 py-0.5 last:border-0"
                    >
                      <span className="truncate">{name}</span>
                      <span className="tabular-nums text-slate-500">{count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                First seats (read-only snapshot)
              </p>
              <div className="max-h-56 overflow-y-auto rounded-md border border-slate-200">
                <table className="min-w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
                    <tr>
                      <th scope="col" className="px-2 py-1 font-semibold">
                        Bench
                      </th>
                      <th scope="col" className="px-2 py-1 font-semibold">
                        Student
                      </th>
                      <th scope="col" className="px-2 py-1 font-semibold">
                        Roll No
                      </th>
                      <th scope="col" className="px-2 py-1 font-semibold">
                        Room
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewSummary.sample.map(seater => (
                      <tr key={seater.id} className="border-t border-slate-100">
                        <td className="px-2 py-1 tabular-nums text-slate-600">
                          {benchLabel(seater.bench)}
                        </td>
                        <td className="px-2 py-1 text-slate-800">{seater.studentName}</td>
                        <td className="px-2 py-1 tabular-nums text-slate-600">
                          {seater.registerNumber}
                        </td>
                        <td className="px-2 py-1 text-slate-600">
                          {seater.block ? `${seater.block} · ` : ''}
                          {seater.roomName}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {previewSummary.total > previewSummary.sample.length && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Showing the first {previewSummary.sample.length} of{' '}
                  {formatNumber(previewSummary.total)} seats.
                </p>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmRequest !== null}
        title={confirmRequest?.title ?? ''}
        message={confirmRequest?.message}
        confirmLabel={confirmRequest?.confirmLabel}
        tone={confirmRequest?.tone ?? 'primary'}
        loading={saving}
        onConfirm={() => {
          const request = confirmRequest;
          setConfirmRequest(null);
          request?.action();
        }}
        onCancel={() => setConfirmRequest(null)}
      />
    </>
  );
}
