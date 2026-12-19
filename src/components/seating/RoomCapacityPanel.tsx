import { Alert, EmptyState } from '@/components/ui/Feedback';
import { StatCard } from '@/components/ui/Card';
import { ClipboardCheck, ShieldCheck } from 'lucide-react';
import type { SeatingValidation } from '@/services/seating/engine';
import { formatNumber } from '@/utils/format';

/**
 * Capacity and integrity summary for the currently loaded arrangement.
 *
 * The panel is intentionally read-only: it explains *why* an arrangement is or
 * is not safe to finalise (missing students, duplicate seats, seats beyond a
 * room's capacity) without attempting to fix anything itself.
 */
export function RoomCapacityPanel({ validation }: { validation: SeatingValidation }) {
  const {
    errors,
    warnings,
    unassignedStudents,
    duplicateSeats,
    duplicateStudents,
    capacityOverflow,
    availableSeats,
    eligibleStudents,
    assignedStudents,
  } = validation;

  const conflictCount = duplicateSeats.length + duplicateStudents.length;
  const nothingToValidate = eligibleStudents === 0 && assignedStudents === 0;

  if (nothingToValidate) {
    return (
      <EmptyState
        icon={<ClipboardCheck className="h-8 w-8" aria-hidden="true" />}
        title="Nothing to validate yet"
        description="Generate a seating arrangement or load the latest saved version to see capacity and integrity checks here."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Eligible students" value={formatNumber(eligibleStudents)} hint="Students in this examination's dataset" />
        <StatCard
          label="Assigned"
          value={formatNumber(assignedStudents)}
          tone="primary"
          hint={eligibleStudents > 0 ? `${Math.round((assignedStudents / eligibleStudents) * 100)}% of the dataset` : undefined}
        />
        <StatCard
          label="Unassigned"
          value={formatNumber(unassignedStudents.length)}
          tone={unassignedStudents.length > 0 ? 'warning' : 'success'}
          hint={unassignedStudents.length > 0 ? 'Need to be placed manually or add rooms' : 'Every eligible student is seated'}
        />
        <StatCard
          label="Available seats"
          value={formatNumber(availableSeats)}
          hint="Total capacity of the active rooms"
        />
        <StatCard
          label="Capacity overflow"
          value={formatNumber(capacityOverflow)}
          tone={capacityOverflow > 0 ? 'danger' : 'success'}
          hint={capacityOverflow > 0 ? 'Not enough seats in the selected rooms' : 'Capacity is sufficient'}
        />
        <StatCard
          label="Seat conflicts"
          value={formatNumber(conflictCount)}
          tone={conflictCount > 0 ? 'danger' : 'success'}
          hint={`${duplicateSeats.length} duplicate seat(s) · ${duplicateStudents.length} duplicate student(s)`}
        />
      </div>

      {errors.length > 0 && (
        <Alert tone="error" title={`${errors.length} blocking issue${errors.length === 1 ? '' : 's'} found`}>
          <ul className="ml-4 list-disc space-y-0.5">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </Alert>
      )}

      {warnings.length > 0 && (
        <Alert tone="warning" title={`${warnings.length} thing${warnings.length === 1 ? '' : 's'} to review`}>
          <ul className="ml-4 list-disc space-y-0.5">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      )}

      {errors.length === 0 && warnings.length === 0 && (
        <Alert tone="success" title="No conflicts detected">
          The arrangement fits the available capacity and every seat is uniquely assigned.
        </Alert>
      )}

      {unassignedStudents.length > 0 && (
        <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Unassigned students ({formatNumber(unassignedStudents.length)})
          </p>
          <ul className="mt-1 max-h-40 overflow-y-auto text-xs text-slate-600">
            {unassignedStudents.map((student) => (
              <li key={student.id} className="flex justify-between gap-3 border-b border-slate-50 py-0.5 last:border-0">
                <span className="truncate">{student.name}</span>
                <span className="shrink-0 tabular-nums text-slate-400">
                  {student.registerNumber} · {student.className || 'No class'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
