import { DocumentBuilder } from '@/components/documents/DocumentBuilder';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';

/** Room-entrance reference sheet, grouped by class for quick scanning. */
export function DoorCopyPage() {
  return (
    <div>
      <PageHeader
        title="Door Copy"
        description="One sheet per room, grouped by class, for the door of each examination hall. Filter by block, room or class before generating."
        actions={<Link to="/templates?type=door_copy"><Button variant="outline" size="sm">Upload Door Copy format</Button></Link>}
      />
      <DocumentBuilder type="door_copy" />
    </div>
  );
}
