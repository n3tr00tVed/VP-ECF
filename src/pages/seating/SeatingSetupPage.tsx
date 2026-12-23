import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { useExamStore } from '@/stores/useExamStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { listRooms } from '@/services/repositories/rooms';
import { getAll, STORES } from '@/services/db';
import { generateSeating } from '@/services/seating/engine';
import { computeSeatingMetadata, saveArrangement, getLatestArrangement } from '@/services/repositories/seating';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';

export function SeatingSetupPage() {
  const exam = useExamStore((s) => s.selected());
  const user = useAuthStore((s) => s.user);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleGenerate() {
    if (!exam) { notify.error('Select an examination first'); return; }
    setBusy(true);
    setMessage(null);
    try {
      const [rooms, students] = await Promise.all([listRooms(), getAll(STORES.STUDENTS) as any]);
      const activeRooms = rooms.filter((r: any) => r.isActive !== false);
      if (activeRooms.length === 0) throw new Error('No rooms found. Add rooms first.');
      if (students.length === 0) throw new Error('No students found. Import students first.');
      const result = generateSeating({
        students,
        rooms: activeRooms,
        config: { strategy: 'sequential', skipEmptySeats: false } as any,
      } as any);
      const metadata = computeSeatingMetadata(result.seaters, activeRooms as any);
      await saveArrangement({
        examSessionId: exam.id,
        seaters: result.seaters,
        strategy: 'sequential',
        strategyConfig: { strategy: 'sequential', skipEmptySeats: false } as any,
        metadata,
        generatedBy: user?.id ?? 'system',
        changeType: 'generated',
        changeDescription: 'Seating generated (sequential)',
      } as any);
      const latest = await getLatestArrangement(exam.id);
      setMessage(`Seating generated: ${result.seaters.length} students seated, ${result.unassigned.length} unassigned, v${latest?.version ?? 1}.`);
      notify.success('Seating generated', `${result.seaters.length} students seated.`);
    } catch (e) {
      notify.error('Failed to generate seating', toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title="Seating Setup" description="Generate seating arrangement (sequential). Then use Gate Copy for preview/download." />
      {!exam && <Alert tone="warning" title="No exam selected">Select an exam from Examinations first.</Alert>}
      <Card>
        <CardHeader title="Generate Seating (Sequential)" description="Uses active rooms and imported students. Seats students sequentially." />
        <CardBody className="space-y-3">
          <Button onClick={() => void handleGenerate()} loading={busy} disabled={busy || !exam}>Generate seating</Button>
          {message && <div className="text-sm text-slate-700">{message}</div>}
          <div className="text-xs text-slate-500">Tip: Set room Seats per bench (1 or 2) in Blocks & Rooms before generating.</div>
        </CardBody>
      </Card>
    </div>
  );
}
