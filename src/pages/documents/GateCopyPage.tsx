import { DocumentBuilder } from '@/components/documents/DocumentBuilder';
import { PageHeader } from '@/components/layout/PageHeader';

/** Security gate checkpoint list — verified identity before students enter. */
export function GateCopyPage() {
  return (
    <div>
      <PageHeader
        title="Gate Copy"
        description="Linear checkpoint list of every seated student for identity verification at the gate. Filter by class or roll number range, then print or download."
      />
      <DocumentBuilder type="gate_copy" />
    </div>
  );
}
