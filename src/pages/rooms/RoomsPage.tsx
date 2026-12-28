import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, DoorOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Block, Room, RoomFeature, TableColumn } from '@/types';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Alert, EmptyState, ErrorState } from '@/components/ui/Feedback';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/Table';
import {
  createBlock,
  createRoom,
  deleteBlock,
  deleteRoom,
  listBlocks,
  listRooms,
  listRoomsByBlock,
  updateRoom,
  type RoomDraft,
} from '@/services/repositories/rooms';
import { roomCapacity } from '@/utils/seating';
import { formatNumber } from '@/utils/format';
import { toErrorMessage } from '@/utils/errors';
import { listDatasets, getAllStudentsForDataset } from '@/services/repositories/students';
import { FIXED_MAX_BENCHES, FIXED_ROOM_PRESETS } from '@/services/rooms/presets';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useUi';
import { useAuthStore } from '@/stores/useAuthStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { notify } from '@/stores/useUIStore';
import { logAudit } from '@/services/audit';



interface RoomFormState {
  id: string | null;
  block: string;
  roomNumber: string;
  name: string;
  assignedClasses: string[];
  building: string;
  floor: string;
  benches: string;
  seatsPerBench: string;
  capacity: string;
  /** While true, capacity follows benches × seats per bench automatically. */
  capacityAuto: boolean;
  features: RoomFeature[];
  isActive: boolean;
}

function emptyRoomForm(block = ''): RoomFormState {
  return {
    id: null,
    block,
    roomNumber: '',
    name: '',
    assignedClasses: [],
    building: '',
    floor: '0',
    benches: '4',
    seatsPerBench: '3',
    capacity: '12',
    capacityAuto: true,
    features: [],
    isActive: true,
  };
}

/** Rooms may store either the block id or the block name, so match both. */
function countRoomsForBlock(rooms: Room[], block: Block): number {
  return rooms.filter(room => room.block === block.name || room.block === block.id).length;
}

function validateRoomForm(
  form: RoomFormState,
  rooms: Room[],
  editingId: string | null
): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!form.block) errors.block = 'Choose a block.';

  if (!form.roomNumber.trim()) errors.roomNumber = 'Room number is required.';

  const name = form.name.trim();
  if (!name) {
    errors.name = 'Room name is required.';
  } else if (
    rooms.some(
      room => room.id !== editingId && room.name.trim().toLowerCase() === name.toLowerCase()
    )
  ) {
    errors.name = 'Another room already uses this name. Room names must be unique.';
  }

  const benches = Number(form.benches);
  if (!Number.isInteger(benches) || benches < 1) errors.benches = 'At least 1 bench is required.';
  const roomKey = (form.name || form.roomNumber || '').trim().toUpperCase();
  const maxBenches = FIXED_MAX_BENCHES[roomKey];
  if (maxBenches && Number.isInteger(benches) && benches > maxBenches) {
    errors.benches = `Cannot exceed maximum benches (${maxBenches}) for ${roomKey}.`;
  }

  const seatsPerBench = Number(form.seatsPerBench);
  if (!Number.isInteger(seatsPerBench) || seatsPerBench < 1) {
    errors.seatsPerBench = 'At least 1 seat per bench is required.';
  }

  const capacity = Number(form.capacity);
  if (!Number.isInteger(capacity) || capacity < 1)
    errors.capacity = 'Capacity must be at least 1 seat.';

  const floor = Number(form.floor);
  if (!form.floor.trim() || !Number.isInteger(floor))
    errors.floor = 'Enter the floor number (0 for ground).';

  return errors;
}

function buildRoomDraft(form: RoomFormState): RoomDraft {
  const benches = Number(form.benches);
  const seatsPerBench = Number(form.seatsPerBench);
  return {
    block: form.block,
    roomNumber: form.roomNumber.trim(),
    name: form.name.trim(),
    assignedClass: form.assignedClasses[0],
    assignedClasses: form.assignedClasses,
    building: form.building.trim() || undefined,
    floor: Number(form.floor),
    capacity: Number(form.capacity),
    benches,
    seatsPerBench,
    // The visual chart derives its grid from benches × seats per bench.
    rows: benches,
    cols: seatsPerBench,
    features: form.features,
    isActive: form.isActive,
  };
}

/**
 * Block and room management.
 *
 * Rooms are the capacity source for every seating arrangement, so this page
 * keeps the derived capacity (`benches × seats per bench`) and the declared
 * capacity in sync and surfaces any mismatch before a seating run is attempted.
 */
export function RoomsPage() {
  const userId = useAuthStore((state) => state.user?.id ?? 'system');
  const canManage = useAuthStore(state => state.can('rooms.manage'));

  const blocksState = useAsync<Block[]>(() => listBlocks(), []);
  const roomsState = useAsync<Room[]>(() => listRooms(), []);

  const blocks = useMemo(() => blocksState.data ?? [], [blocksState.data]);
  const rooms = useMemo(() => roomsState.data ?? [], [roomsState.data]);
  const seededDefaultsRef = useRef(false);

  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.update);
  const selectedBlockNames = (settings.selectedBlockNames === undefined ? null : settings.selectedBlockNames) as string[] | null;
  const setSelectedBlockNames = (next: string[] | null) => { void updateSettings({ selectedBlockNames: next } as any); };

  const visibleBlocks = useMemo(() => {
    if (selectedBlockNames === null) return blocks;
    const set = new Set(selectedBlockNames);
    return blocks.filter((b) => set.has(b.name));
  }, [blocks, selectedBlockNames]);
  const visibleRooms = useMemo(() => {
    if (selectedBlockNames === null) return rooms;
    const set = new Set(selectedBlockNames);
    return rooms.filter((r) => set.has(r.block));
  }, [rooms, selectedBlockNames]);

  useEffect(() => {
    if (seededDefaultsRef.current) return;
    if (!canManage) return;
    if (blocksState.loading || roomsState.loading) return;
    if (blocks.length > 0 || rooms.length > 0) { seededDefaultsRef.current = true; return; }
    seededDefaultsRef.current = true;
    void (async () => {
      try {
        for (const g of FIXED_ROOM_PRESETS) await createBlock(g.block);
        for (const g of FIXED_ROOM_PRESETS) {
          for (const r of g.rooms) {
            await createRoom({
              block: g.block, roomNumber: r.name, name: r.name,
              floor: g.block === 'Second Floor' ? 2 : 0,
              capacity: r.capacity, benches: r.capacity, seatsPerBench: 1, rows: r.capacity, cols: 1,
              features: [], isActive: true,
            } as any);
          }
        }
        blocksState.reload();
        roomsState.reload();
      } catch { /* ignore */ }
    })();
  }, [blocksState.loading, roomsState.loading, blocks.length, rooms.length]);
  const classesState = useAsync(async () => {
    const datasets = await listDatasets();
    const all = (await Promise.all(datasets.map((d) => getAllStudentsForDataset(d.id)))).flat();
    return [...new Set(all.map((s) => s.className).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  }, []);
  const classOptions = useMemo(() => {
    const classes = new Set<string>(classesState.data ?? []);
    for (const room of rooms) {
      for (const value of room.assignedClasses ?? (room.assignedClass ? [room.assignedClass] : [])) {
        if (value.trim()) classes.add(value.trim());
      }
    }
    return [...classes].sort((a, b) => a.localeCompare(b));
  }, [classesState.data, rooms]);

  const [blockFilter, setBlockFilter] = useState('all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250);

  // Block modal
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [blockName, setBlockName] = useState('');
  const [blockDescription, setBlockDescription] = useState('');
  const [blockError, setBlockError] = useState<string | null>(null);
  const [blockSaving, setBlockSaving] = useState(false);

  // Room modal
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [roomForm, setRoomForm] = useState<RoomFormState>(() => emptyRoomForm());
  const [roomErrors, setRoomErrors] = useState<Record<string, string>>({});
  const [roomSaving, setRoomSaving] = useState(false);

  // Destructive confirmations
  const [pendingBlock, setPendingBlock] = useState<Block | null>(null);
  const [pendingBlockUsage, setPendingBlockUsage] = useState<number | null>(null);
  const [pendingRoom, setPendingRoom] = useState<Room | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loading = blocksState.loading || roomsState.loading;
  const loadError = blocksState.error ?? roomsState.error;

  const filteredRooms = useMemo(() => {
    const term = debouncedSearch.trim().toLowerCase();
    return visibleRooms.filter(room => {
      if (blockFilter !== 'all' && room.block !== blockFilter) return false;
      if (!term) return true;
      return `${room.roomNumber} ${room.name} ${room.block} ${room.building ?? ''}`
        .toLowerCase()
        .includes(term);
    });
  }, [visibleRooms, blockFilter, debouncedSearch]);

  const capacitySummary = useMemo(() => {
    const activeRooms = filteredRooms.filter(room => room.isActive);
    return {
      total: filteredRooms.length,
      activeCount: activeRooms.length,
      totalSeats: filteredRooms.reduce((sum, room) => sum + roomCapacity(room), 0),
      activeSeats: activeRooms.reduce((sum, room) => sum + roomCapacity(room), 0),
      mismatched: filteredRooms.filter(room => room.benches * room.seatsPerBench !== room.capacity),
      unusable: filteredRooms.filter(room => roomCapacity(room) <= 0),
    };
  }, [filteredRooms]);

  const blockOptions = useMemo(
    () => visibleBlocks.map(block => ({ value: block.name, label: block.name })),
    [visibleBlocks]
  );

  const filterOptions = useMemo(
    () => [
      { value: 'all', label: 'All blocks' },
      ...blocks.map(block => ({ value: block.name, label: block.name })),
    ],
    [blocks]
  );

  const suggestedCapacity = (Number(roomForm.benches) || 0) * (Number(roomForm.seatsPerBench) || 0);

  // -------------------------------------------------------------------------
  // Blocks
  // -------------------------------------------------------------------------

  function openBlockModal(): void {
    setBlockName('');
    setBlockDescription('');
    setBlockError(null);
    setBlockModalOpen(true);
  }

  async function handleBlockSubmit(): Promise<void> {
    const name = blockName.trim();
    if (!name) {
      setBlockError('Enter a block name.');
      return;
    }
    if (blocks.some(block => block.name.trim().toLowerCase() === name.toLowerCase())) {
      setBlockError('A block with this name already exists.');
      return;
    }
    setBlockSaving(true);
    try {
      await createBlock(name, blockDescription.trim() || undefined);
      notify.success('Block added', name);
      setBlockModalOpen(false);
      blocksState.reload();
    } catch (error) {
      notify.error('Could not add the block', toErrorMessage(error));
    } finally {
      setBlockSaving(false);
    }
  }

  async function requestDeleteBlock(block: Block): Promise<void> {
    setPendingBlock(block);
    setPendingBlockUsage(null);
    try {
      const referenced = await listRoomsByBlock(block.name);
      setPendingBlockUsage(referenced.length || countRoomsForBlock(rooms, block));
    } catch {
      setPendingBlockUsage(countRoomsForBlock(rooms, block));
    }
  }

  async function handleDeleteAllBlocks(): Promise<void> {
    if (blocks.length === 0) return;
    const ok = window.confirm(`Delete all ${blocks.length} block(s)? Rooms may still reference block names. This cannot be undone.`);
    if (!ok) return;
    try {
      for (const b of blocks) {
        await deleteBlock(b.id);
        await logAudit({ userId, action: 'delete', entityType: 'block', entityId: b.id, metadata: { name: b.name } });
      }
      notify.success('All blocks deleted', `${blocks.length} block(s) removed.`);
      blocksState.reload();
    } catch (error) {
      notify.error('Could not delete all blocks', toErrorMessage(error));
      blocksState.reload();
    }
  }

  async function handleAddDefaultBlocksRooms(): Promise<void> {
    setRoomSaving(true);
    try {
      const existingBlockNames = new Set(blocks.map((b) => b.name.toLowerCase()));
      for (const g of FIXED_ROOM_PRESETS) {
        if (!existingBlockNames.has(g.block.toLowerCase())) {
          await createBlock(g.block);
        }
      }
      const existingRoomNames = new Set(rooms.map((r) => `${r.block}::${r.roomNumber}`.toLowerCase()));
      let created = 0;
      for (const g of FIXED_ROOM_PRESETS) {
        for (const r of g.rooms) {
          const key = `${g.block}::${r.name}`.toLowerCase();
          if (existingRoomNames.has(key)) continue;
          await createRoom({
            block: g.block,
            roomNumber: r.name,
            name: r.name,
            floor: g.block === 'Second Floor' ? 2 : 0,
            capacity: r.capacity,
            benches: r.capacity,
            seatsPerBench: 1,
            rows: r.capacity,
            cols: 1,
            features: [],
            isActive: true,
          } as any);
          created++;
        }
      }
      notify.success('Default blocks & rooms added', `${created} room(s) added.`);
      blocksState.reload();
      roomsState.reload();
    } catch (error) {
      notify.error('Could not add defaults', toErrorMessage(error));
    } finally {
      setRoomSaving(false);
    }
  }

  async function confirmDeleteBlock(): Promise<void> {
    if (!pendingBlock) return;
    setDeleting(true);
    try {
      await deleteBlock(pendingBlock.id);
      await logAudit({ userId, action: 'delete', entityType: 'block', entityId: pendingBlock.id, metadata: { name: pendingBlock.name } });
      notify.success('Block deleted', pendingBlock.name);
      setPendingBlock(null);
      blocksState.reload();
    } catch (error) {
      notify.error('Could not delete the block', toErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  // -------------------------------------------------------------------------
  // Rooms
  // -------------------------------------------------------------------------

  function openCreateRoom(): void {
    setRoomForm(emptyRoomForm(blocks[0]?.name ?? ''));
    setRoomErrors({});
    setRoomModalOpen(true);
  }

  function openEditRoom(room: Room): void {
    setRoomForm({
      id: room.id,
      block: room.block,
      roomNumber: room.roomNumber,
      name: room.name,
      assignedClasses: room.assignedClasses?.length
        ? [...room.assignedClasses]
        : room.assignedClass
          ? [room.assignedClass]
          : [],
      building: room.building ?? '',
      floor: String(room.floor),
      benches: String(room.benches),
      seatsPerBench: String(room.seatsPerBench),
      capacity: String(room.capacity),
      capacityAuto: false,
      features: [...room.features],
      isActive: room.isActive,
    });
    setRoomErrors({});
    setRoomModalOpen(true);
  }

  function updateCount(field: 'benches' | 'seatsPerBench', value: string): void {
    setRoomForm(form => {
      const next: RoomFormState = { ...form };
      if (field === 'benches') next.benches = value;
      else next.seatsPerBench = value;

      if (form.capacityAuto) {
        const benches = field === 'benches' ? Number(value) : Number(form.benches);
        const seatsPerBench =
          field === 'seatsPerBench' ? Number(value) : Number(form.seatsPerBench);
        const suggested = benches > 0 && seatsPerBench > 0 ? benches * seatsPerBench : 0;
        next.capacity = suggested > 0 ? String(suggested) : '';
      }
      return next;
    });
  }


  async function handleRoomSubmit(): Promise<void> {
    const errors = validateRoomForm(roomForm, rooms, roomForm.id);
    setRoomErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setRoomSaving(true);
    try {
      const draft = buildRoomDraft(roomForm);
      if (roomForm.id) {
        await updateRoom(roomForm.id, draft);
        await logAudit({ userId, action: 'update', entityType: 'room', entityId: roomForm.id, metadata: { block: draft.block, roomNumber: draft.roomNumber } });
        notify.success('Room updated', `${draft.block} · ${draft.roomNumber} ${draft.name}`);
      } else {
        const created = await createRoom(draft);
        await logAudit({ userId, action: 'create', entityType: 'room', entityId: created.id, metadata: { block: draft.block, roomNumber: draft.roomNumber } });
        notify.success('Room created', `${draft.block} · ${draft.roomNumber} ${draft.name}`);
      }
      setRoomModalOpen(false);
      roomsState.reload();
    } catch (error) {
      notify.error('Could not save the room', toErrorMessage(error));
    } finally {
      setRoomSaving(false);
    }
  }

  async function confirmDeleteRoom(): Promise<void> {
    if (!pendingRoom) return;
    setDeleting(true);
    try {
      await deleteRoom(pendingRoom.id);
      notify.success(
        'Room deleted',
        `${pendingRoom.block} · ${pendingRoom.roomNumber} ${pendingRoom.name}`
      );
      setPendingRoom(null);
      roomsState.reload();
    } catch (error) {
      notify.error('Could not delete the room', toErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  const roomColumns: TableColumn<Room>[] = [
    { key: 'block', header: 'Block', width: 130 },
    {
      key: 'roomNumber',
      header: 'Room',
      render: (_value, row) => (
        <div>
          <p className="font-medium text-slate-800">{row.roomNumber}</p>
          <p className="text-xs text-slate-500">
            {row.name}
            {row.building ? ` · ${row.building}` : ''} · Floor {row.floor}
          </p>
        </div>
      ),
    },
    {
      key: 'assignedClasses',
      header: 'Classes',
      render: (_value, row) => {
        const list = row.assignedClasses?.length
          ? row.assignedClasses
          : row.assignedClass
            ? [row.assignedClass]
            : [];
        return (
          <div className="flex items-center gap-2">
            <input type="checkbox" checked={row.isActive} onChange={async () => {
              try {
                await updateRoom(row.id, { isActive: !row.isActive });
                roomsState.reload();
                notify.success(row.isActive ? 'Room deactivated' : 'Room activated');
              } catch (e) { notify.error('Could not update room', toErrorMessage(e)); }
            }} title={row.isActive ? 'Deactivate room' : 'Activate room'} />
            {list.length === 0 ? <span className="text-slate-400">—</span> : (
              <div className="flex flex-wrap gap-1">
                {list.map((className) => (
                  <Badge key={className} tone="primary">{className}</Badge>
                ))}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'capacity',
      header: 'Capacity',
      align: 'right',
      width: 110,
      render: value => <span className="tabular-nums">{formatNumber(Number(value))}</span>,
    },
    {
      key: 'benches',
      header: 'Benches',
      align: 'right',
      width: 100,
      render: value => <span className="tabular-nums">{formatNumber(Number(value))}</span>,
    },
    {
      key: 'seatsPerBench',
      header: 'Seats / bench',
      align: 'right',
      width: 130,
      render: value => <span className="tabular-nums">{formatNumber(Number(value))}</span>,
    },
    {
      key: 'isActive',
      header: 'Status',
      width: 120,
      render: (_value, row) => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={row.isActive ? 'success' : 'neutral'}>
            {row.isActive ? 'Active' : 'Inactive'}
          </Badge>
          {row.benches * row.seatsPerBench !== row.capacity && (
            <Badge tone="warning">Capacity differs</Badge>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      width: 170,
      render: (_value, row) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={!canManage}
            icon={<Pencil className="h-3.5 w-3.5" />}
            aria-label={`Edit room ${row.roomNumber} ${row.name}`}
            onClick={() => openEditRoom(row)}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!canManage}
            icon={<Trash2 className="h-3.5 w-3.5" />}
            aria-label={`Delete room ${row.roomNumber} ${row.name}`}
            className="text-red-600 hover:bg-red-50"
            onClick={() => setPendingRoom(row)}
          >
            Delete
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Rooms & blocks"
        description="Configure the physical rooms that seating arrangements draw capacity from. Capacity is derived from benches × seats per bench."
        actions={
          <Button
            icon={<Plus className="h-4 w-4" />}
            disabled={!canManage || blocks.length === 0}
            onClick={openCreateRoom}
          >
            Add room
          </Button>
        }
      />

      {loadError && (
        <div className="mb-4">
          <ErrorState
            message={loadError}
            onRetry={() => {
              blocksState.reload();
              roomsState.reload();
            }}
          />
        </div>
      )}

      {!canManage && (
        <div className="mb-4">
          <Alert tone="info" title="Read-only access">
            Your role can view rooms but not manage them. Room changes are recorded in the audit
            trail.
          </Alert>
        </div>
      )}

      {blocks.length === 0 && !loading && (
        <div className="mb-4">
          <Alert tone="warning" title="No blocks defined yet">
            Create at least one block before adding rooms — every room belongs to a block.
          </Alert>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        {/* Blocks */}
        <Card>
          <CardHeader
            title="Blocks"
            description={`${blocks.length} block${blocks.length === 1 ? '' : 's'} configured`}
            actions={
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!canManage || roomSaving}
                  onClick={() => { void handleAddDefaultBlocksRooms(); }}
                >
                  Add defaults
                </Button>
                {blocks.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canManage}
                    onClick={() => { void handleDeleteAllBlocks(); }}
                  >
                    Delete all
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  disabled={!canManage}
                  onClick={openBlockModal}
                >
                  Add block
                </Button>
              </div>
            }
          />
          <CardBody className="space-y-2">
            {loading && blocks.length === 0 ? (
              <p className="text-sm text-slate-500">Loading blocks…</p>
            ) : blocks.length === 0 ? (
              <EmptyState
                icon={<Building2 className="h-7 w-7" aria-hidden="true" />}
                title="No blocks yet"
                description="Blocks group rooms by building or wing (e.g. Block A, Science Block)."
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canManage}
                    onClick={openBlockModal}
                  >
                    Add the first block
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2 text-xs">
                  <button type="button" className="text-blue-600 hover:underline" onClick={() => setSelectedBlockNames(null)}>Select all</button>
                  <button type="button" className="text-slate-600 hover:underline" onClick={() => setSelectedBlockNames([])}>Clear selection</button>
                  {selectedBlockNames !== null && <span className="text-slate-500">Showing selected blocks only</span>}
                </div>
              <ul className="divide-y divide-slate-100">
                {blocks.map(block => {
                  const roomCount = countRoomsForBlock(rooms, block);
                  const checked = selectedBlockNames === null ? true : selectedBlockNames.includes(block.name);
                  return (
                    <li key={block.id} className="flex items-start justify-between gap-3 py-2">
                      <div className="min-w-0 flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={checked}
                          onChange={(e) => {
                            const allNames = blocks.map((b) => b.name);
                            const current = new Set(selectedBlockNames === null ? allNames : selectedBlockNames);
                            if (e.target.checked) current.add(block.name); else current.delete(block.name);
                            // if all selected, store null (meaning all)
                            const next = Array.from(current);
                            setSelectedBlockNames(next.length === allNames.length ? null : next);
                          }}
                          title="Use this block"
                        />
                        <div>
                        <p className="flex items-center gap-2 text-sm font-medium text-slate-800">
                          {block.name}
                          <Badge tone={roomCount > 0 ? 'primary' : 'neutral'}>
                            {roomCount} room{roomCount === 1 ? '' : 's'}
                          </Badge>
                        </p>
                        {block.description && (
                          <p className="mt-0.5 text-xs text-slate-500">{block.description}</p>
                        )}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!canManage}
                        className="text-red-600 hover:bg-red-50"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        aria-label={`Delete block ${block.name}`}
                        onClick={() => {
                          void requestDeleteBlock(block);
                        }}
                      >
                        Delete
                      </Button>
                    </li>
                  );
                })}
              </ul>
              </div>
            )}
          </CardBody>
        </Card>

        {/* Rooms */}
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Capacity check"
              description="Live derivation of the seats each room can offer."
            />
            <CardBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Rooms listed" value={formatNumber(capacitySummary.total)} />
                <StatCard
                  label="Active rooms"
                  value={formatNumber(capacitySummary.activeCount)}
                  tone={
                    capacitySummary.activeCount === 0 && capacitySummary.total > 0
                      ? 'warning'
                      : 'default'
                  }
                  hint={`${formatNumber(capacitySummary.activeSeats)} usable seats`}
                />
                <StatCard
                  label="Total capacity"
                  value={formatNumber(capacitySummary.totalSeats)}
                  hint="Benches × seats per bench, capped by declared capacity"
                />
                <StatCard
                  label="Capacity mismatches"
                  value={formatNumber(capacitySummary.mismatched.length)}
                  tone={capacitySummary.mismatched.length > 0 ? 'warning' : 'success'}
                  hint="Declared capacity differs from benches × seats"
                />
              </div>

              {capacitySummary.unusable.length > 0 && (
                <Alert
                  tone="error"
                  title={`${capacitySummary.unusable.length} room(s) cannot seat anyone`}
                >
                  <ul className="ml-4 list-disc space-y-0.5">
                    {capacitySummary.unusable.map(room => (
                      <li key={room.id}>
                        {room.block} · {room.roomNumber} {room.name} — set benches and seats per
                        bench to at least 1.
                      </li>
                    ))}
                  </ul>
                </Alert>
              )}

              {capacitySummary.mismatched.length > 0 && (
                <Alert tone="warning" title="Declared capacity does not match the bench layout">
                  <ul className="ml-4 list-disc space-y-0.5">
                    {capacitySummary.mismatched.map(room => (
                      <li key={room.id}>
                        {room.block} · {room.roomNumber} {room.name} — declared {room.capacity},
                        layout gives {room.benches * room.seatsPerBench}.
                      </li>
                    ))}
                  </ul>
                </Alert>
              )}

              {capacitySummary.total > 0 &&
                capacitySummary.mismatched.length === 0 &&
                capacitySummary.unusable.length === 0 && (
                  <Alert tone="success" title="Every room layout matches its declared capacity">
                    {formatNumber(capacitySummary.activeSeats)} of{' '}
                    {formatNumber(capacitySummary.totalSeats)} seats are usable for seating right
                    now.
                  </Alert>
                )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Rooms"
              description={`${filteredRooms.length} of ${rooms.length} room(s) shown`}
              actions={
                <Button
                  icon={<Plus className="h-4 w-4" />}
                  size="sm"
                  disabled={!canManage || blocks.length === 0}
                  onClick={openCreateRoom}
                >
                  Add room
                </Button>
              }
            />
            <CardBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label="Filter by block"
                  options={filterOptions}
                  value={blockFilter}
                  onChange={event => setBlockFilter(event.target.value)}
                />
                <Input
                  label="Search rooms"
                  placeholder="Room number, name or building"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                />
              </div>

              <DataTable<Room>
                columns={roomColumns}
                rows={filteredRooms}
                rowKey={row => row.id}
                loading={loading}
                dense
                caption="Rooms"
                emptyTitle={rooms.length === 0 ? 'No rooms yet' : 'No rooms match the filters'}
                emptyDescription={
                  rooms.length === 0
                    ? 'Add rooms so seating arrangements have capacity to draw from.'
                    : 'Adjust the block filter or search term to see more rooms.'
                }
                emptyAction={
                  blocks.length > 0 ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canManage}
                      onClick={openCreateRoom}
                    >
                      Add room
                    </Button>
                  ) : undefined
                }
              />
            </CardBody>
          </Card>
        </div>
      </div>

      {/* Add block */}
      <Modal
        open={blockModalOpen}
        onClose={() => setBlockModalOpen(false)}
        title="Add block"
        description="Blocks group rooms and appear on gate copies and door copies."
        size="sm"
        dismissible={!blockSaving}
        footer={
          <>
            <Button
              variant="outline"
              disabled={blockSaving}
              onClick={() => setBlockModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              loading={blockSaving}
              onClick={() => {
                void handleBlockSubmit();
              }}
            >
              Add block
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Block name"
            required
            value={blockName}
            error={blockError ?? undefined}
            placeholder="e.g. Block A"
            onChange={event => {
              setBlockName(event.target.value);
              if (blockError) setBlockError(null);
            }}
          />
          <Field label="Description" htmlFor="block-description" hint="Optional.">
            <Textarea
              id="block-description"
              rows={2}
              value={blockDescription}
              placeholder="e.g. First floor of the main building"
              onChange={event => setBlockDescription(event.target.value)}
            />
          </Field>
        </div>
      </Modal>

      {/* Add / edit room */}
      <Modal
        open={roomModalOpen}
        onClose={() => setRoomModalOpen(false)}
        title={roomForm.id ? 'Edit room' : 'Add room'}
        description="Capacity is used by the seating engine to decide which rooms are needed."
        size="lg"
        dismissible={!roomSaving}
        footer={
          <>
            <Button variant="outline" disabled={roomSaving} onClick={() => setRoomModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={roomSaving}
              onClick={() => {
                void handleRoomSubmit();
              }}
            >
              {roomForm.id ? 'Save changes' : 'Add room'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Block"
              required
              options={blockOptions}
              value={roomForm.block}
              error={roomErrors.block}
              placeholder={blockOptions.length === 0 ? 'No blocks available' : 'Choose a block'}
              onChange={event => setRoomForm(form => ({ ...form, block: event.target.value }))}
            />
            <Input
              label="Room number"
              required
              value={roomForm.roomNumber}
              error={roomErrors.roomNumber}
              placeholder="e.g. 101"
              onChange={event => setRoomForm(form => ({ ...form, roomNumber: event.target.value }))}
            />
            <Input
              label="Room name"
              required
              value={roomForm.name}
              error={roomErrors.name}
              placeholder="e.g. Physics Lab"
              onChange={event => setRoomForm(form => ({ ...form, name: event.target.value }))}
            />
            <div className="sm:col-span-2">
              <Field label="Classes" htmlFor="room-classes" hint="Tick all classes that can use this room.">
                <div
                  id="room-classes"
                  className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 grid gap-1 sm:grid-cols-3"
                >
                  {classOptions.length === 0 ? (
                    <p className="text-xs text-slate-400 sm:col-span-3">
                      No classes found in student data yet. Import students first.
                    </p>
                  ) : (
                    classOptions.map((className) => {
                      const checked = roomForm.assignedClasses.includes(className);
                      return (
                        <Checkbox
                          key={className}
                          label={className}
                          checked={checked}
                          onChange={event =>
                            setRoomForm(form => ({
                              ...form,
                              assignedClasses: event.target.checked
                                ? [...form.assignedClasses, className]
                                : form.assignedClasses.filter(item => item !== className),
                            }))
                          }
                        />
                      );
                    })
                  )}
                </div>
              </Field>
            </div>
            <Input
              label="Building"
              value={roomForm.building}
              placeholder="Optional"
              onChange={event => setRoomForm(form => ({ ...form, building: event.target.value }))}
            />
            <Input
              label="Floor"
              type="number"
              value={roomForm.floor}
              error={roomErrors.floor}
              hint="0 for ground floor."
              onChange={event => setRoomForm(form => ({ ...form, floor: event.target.value }))}
            />
            {(() => {
              const roomKey = (roomForm.name || roomForm.roomNumber || '').trim().toUpperCase();
              const maxBenches = FIXED_MAX_BENCHES[roomKey];
              if (maxBenches) {
                return (
                  <Select
                    label={`Benches (max ${maxBenches})`}
                    required
                    value={roomForm.benches}
                    error={roomErrors.benches}
                    options={Array.from({ length: maxBenches }, (_, i) => {
                      const v = String(i + 1);
                      return { value: v, label: v };
                    })}
                    onChange={event => updateCount('benches', event.target.value)}
                    hint="Cannot exceed the fixed maximum for this room."
                  />
                );
              }
              return (
                <Input
                  label="Benches"
                  type="number"
                  min={1}
                  required
                  value={roomForm.benches}
                  error={roomErrors.benches}
                  onChange={event => updateCount('benches', event.target.value)}
                />
              );
            })()}
            <Input
              label="Seats per bench"
              type="number"
              min={1}
              required
              value={roomForm.seatsPerBench}
              error={roomErrors.seatsPerBench}
              onChange={event => updateCount('seatsPerBench', event.target.value)}
            />
            <Input
              label="Capacity"
              type="number"
              min={1}
              required
              value={roomForm.capacity}
              error={roomErrors.capacity}
              hint={`Benches × seats per bench = ${suggestedCapacity}.`}
              onChange={event =>
                setRoomForm(form => ({
                  ...form,
                  capacity: event.target.value,
                  capacityAuto: false,
                }))
              }
            />
          </div>

          {roomForm.capacityAuto && suggestedCapacity > 0 && (
            <p className="text-xs text-slate-500">
              Capacity follows the bench layout automatically. Type in the capacity field to
              override it.
            </p>
          )}


          <Checkbox
            label="Room is active"
            hint="Inactive rooms are ignored when generating seating."
            checked={roomForm.isActive}
            onChange={event => setRoomForm(form => ({ ...form, isActive: event.target.checked }))}
          />
        </div>
      </Modal>

      {/* Delete block */}
      <ConfirmDialog
        open={pendingBlock !== null}
        title={`Delete block ${pendingBlock?.name ?? ''}?`}
        tone="danger"
        confirmLabel="Delete block"
        loading={deleting}
        message={
          pendingBlockUsage === null ? (
            'Checking how many rooms reference this block…'
          ) : pendingBlockUsage > 0 ? (
            <>
              {pendingBlockUsage} room{pendingBlockUsage === 1 ? '' : 's'} still reference this
              block. Those rooms are kept and will point at a block that no longer exists — reassign
              or delete them afterwards.
            </>
          ) : (
            'No rooms reference this block.'
          )
        }
        onConfirm={() => {
          void confirmDeleteBlock();
        }}
        onCancel={() => setPendingBlock(null)}
      />

      {/* Delete room */}
      <ConfirmDialog
        open={pendingRoom !== null}
        title={`Delete room ${pendingRoom?.roomNumber ?? ''}?`}
        tone="danger"
        confirmLabel="Delete room"
        loading={deleting}
        message={
          <>
            {pendingRoom?.name} ({pendingRoom?.block}) will be removed from the room list. Seating
            arrangements that already place students there will report a missing room during
            validation.
          </>
        }
        onConfirm={() => {
          void confirmDeleteRoom();
        }}
        onCancel={() => setPendingRoom(null)}
      />

      {!loading && rooms.length > 0 && (
        <p className="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
          <DoorOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Rooms are available across this workspace.
        </p>
      )}
    </>
  );
}
