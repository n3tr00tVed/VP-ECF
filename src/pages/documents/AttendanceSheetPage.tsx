import { DocumentBuilder } from '@/components/documents/DocumentBuilder';
import { PageHeader } from '@/components/layout/PageHeader';

/**
 * Attendance sheet signed at the seat.
 *
 * Rule enforced by every attendance layout: **Sr No equals the bench number** —
 * when a bench holds more than one student the same Sr No repeats, and the
 * signature column is left blank for the day of the examination.
 */
export function AttendanceSheetPage() {
  return (
    <div>
      <PageHeader
        title="Attendance Sheet"
        description="Sign-in sheet per room with the signature column left blank. Sr No equals the bench number: students sharing a bench share the same Sr No."
      />
      <DocumentBuilder type="attendance_sheet" />
    </div>
  );
}
