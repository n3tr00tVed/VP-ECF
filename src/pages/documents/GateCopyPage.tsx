import { DocumentBuilder } from '@/components/documents/DocumentBuilder';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';

/** Security gate checkpoint list — verified identity before students enter. */
export function GateCopyPage() {
  return (
    <div>
      <PageHeader
        title="Gate Copy"
        description="Linear checkpoint list of every seated student for identity verification at the gate. Filter by class or roll number range, then print or download."
        actions={<Link to="/templates?type=gate_copy"><Button variant="outline" size="sm">Upload Gate Copy format</Button></Link>}
      />
      <DocumentBuilder type="gate_copy" />
    </div>
  );
}
