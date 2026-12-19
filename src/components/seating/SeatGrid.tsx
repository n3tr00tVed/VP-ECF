import { useMemo } from 'react';
import type { Room, SingleSeater } from '@/types';
import type { GridSeat } from '@/utils/seating';
import type { SeatCellSelection, SeatSelection } from '@/services/seating/engine';
import { benchLabel, buildSeatPositions, roomCapacity } from '@/utils/seating';
import { truncate } from '@/utils/format';
import { cn } from '@/utils/cn';

interface SeatGridProps {
  /** Room whose layout is rendered. */
  room: Room;
  /** Seat assignments for this room (rows from other rooms are ignored). */
  seaters: SingleSeater[];
  /** Student whose seat should be visually emphasised. */
  highlightStudentId?: string;
  /** Called when a seat cell is activated; the payload includes the occupant. */
  onSeatClick?: (seat: SeatCellSelection) => void;
  /** Currently focused seat, rendered with a selection ring. */
  selectedSeat?: SeatSelection | null;
}

/**
 * Visual seating chart for a single room.
 *
 * Bench 1 is drawn at the top (closest to the board) and each bench is a row of
 * seat cells. Cells are real buttons so the chart is fully keyboard navigable,
 * and every cell exposes a bench-based `aria-label` (bench numbers only —
 * seat numbers are internal bookkeeping and are never rendered). The wrapper
 * carries the `print-page` class so the layout prints cleanly, one room per
 * page.
 */
export function SeatGrid({ room, seaters, highlightStudentId, onSeatClick, selectedSeat }: SeatGridProps) {
  const capacity = roomCapacity(room);

  const positions = useMemo(() => buildSeatPositions(room), [room]);

  const benches = useMemo(() => {
    const rows: GridSeat[][] = Array.from({ length: Math.max(0, room.benches) }, () => []);
    for (const position of positions) rows[position.bench]?.push(position);
    return rows;
  }, [positions, room.benches]);

  const occupancy = useMemo(() => {
    const map = new Map<string, SingleSeater>();
    for (const seater of seaters) {
      if (seater.roomId !== room.id) continue;
      map.set(`${seater.bench}:${seater.seat}`, seater);
    }
    return map;
  }, [seaters, room.id]);

  const filled = occupancy.size;

  return (
    <div className="print-page app-card overflow-hidden" role="group" aria-label={`${room.name} seating layout`}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
        <div>
          <p className="text-sm font-semibold text-slate-800">
            {room.block ? `${room.block} · ` : ''}
            {room.name}
          </p>
          <p className="text-xs text-slate-500">
            Room {room.roomNumber}
            {room.building ? ` · ${room.building}` : ''} · Floor {room.floor}
          </p>
        </div>
        <p className="text-xs font-medium text-slate-600 tabular-nums">
          {filled} of {capacity} seats filled
        </p>
      </div>

      <div className="border-b border-dashed border-slate-300 bg-slate-50 px-4 py-2 text-center">
        <p className="text-[11px] font-semibold uppercase tracking-[0.35em] text-slate-500">Front · Board</p>
      </div>

      {benches.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-slate-500">
          This room has no benches configured. Add benches and seats to use it for seating.
        </p>
      ) : (
        <div className="space-y-1.5 p-3">
          {benches.map((row, benchIndex) => (
            <div key={benchIndex} className="flex items-stretch gap-2">
              <span className="w-14 shrink-0 py-2 text-right text-[11px] font-medium text-slate-400">
                Bench {benchLabel(benchIndex)}
              </span>
              <div className="flex flex-1 flex-wrap gap-1.5">
                {row.map((position) => {
                  const seater = occupancy.get(`${position.bench}:${position.seat}`);
                  const isSelected =
                    selectedSeat?.roomId === room.id &&
                    selectedSeat.bench === position.bench &&
                    selectedSeat.seat === position.seat;
                  const isHighlighted = Boolean(highlightStudentId && seater?.studentId === highlightStudentId);
                  const beyondCapacity = position.serial > capacity && !seater;
                  // Seats outside the configured capacity can never be assigned.
                  const unavailable = beyondCapacity;

                  const label = seater
                    ? `Bench ${benchLabel(position.bench)}: ${seater.studentName}, roll number ${seater.registerNumber}${isSelected ? ', selected' : ''}`
                    : `Bench ${benchLabel(position.bench)}: ${
                        beyondCapacity ? 'outside configured room capacity' : 'empty seat'
                      }${isSelected ? ', selected' : ''}`;

                  return (
                    <button
                      key={`${position.bench}:${position.seat}`}
                      type="button"
                      disabled={unavailable}
                      aria-label={label}
                      onClick={onSeatClick ? () => onSeatClick({ ...position, seater }) : undefined}
                      className={cn(
                        'flex min-w-[7.5rem] flex-1 flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1',
                        seater
                          ? 'border-slate-200 bg-white hover:border-primary-300 hover:bg-primary-50/40'
                          : 'border-dashed border-slate-300 bg-slate-50 hover:border-slate-400',
                        beyondCapacity && 'cursor-not-allowed opacity-60',
                        isSelected && 'border-primary-400 ring-2 ring-primary-500',
                        isHighlighted && 'border-amber-300 bg-amber-50 ring-2 ring-amber-500'
                      )}
                    >
                      <span className="flex w-full items-center justify-end gap-1">
                        <span className="text-[10px] text-slate-400 tabular-nums">#{position.serial}</span>
                      </span>
                      {seater ? (
                        <>
                          <span className="w-full truncate text-xs font-medium text-slate-800">
                            {truncate(seater.studentName, 18)}
                          </span>
                          <span className="w-full truncate text-[10px] text-slate-500 tabular-nums">
                            {seater.registerNumber}
                          </span>
                        </>
                      ) : (
                        <span className="w-full text-[11px] text-slate-400">
                          {beyondCapacity ? 'Unavailable' : 'Empty'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
