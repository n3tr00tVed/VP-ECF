import { useState } from 'react';
import { DocumentBuilder } from '@/components/documents/DocumentBuilder';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { getLatestArrangement } from '@/services/repositories/seating';
import { buildRows } from '@/services/documents/context';
import { buildCombinedGateCopyDocx } from '@/services/documents/gateCopyDocx';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';

type GateConfig = { id: string; department: '' | 'IF' | 'CO' | 'TE'; date: string; from: string; to: string };

const DEPTS = [
  { value: '', label: 'All departments' },
  { value: 'IF', label: 'IF' },
  { value: 'CO', label: 'CO' },
  { value: 'TE', label: 'TE' },
];

function fmtTime(v: string) {
  const m = v.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return v;
  let hh = Number(m[1]); const mm = m[2]; const ap = hh >= 12 ? 'PM' : 'AM'; hh = hh % 12 || 12;
  return `${hh}:${mm} ${ap}`;
}
function makeId() { return Math.random().toString(36).slice(2, 10); }

export function GateCopyPage() {
  const exam = useExamStore((s) => s.selected());
  const settings = useSettingsStore((s) => s.settings);
  const [busy, setBusy] = useState(false);
  const [configs, setConfigs] = useState<GateConfig[]>([{ id: makeId(), department: '', date: '', from: '', to: '' }]);

  function update(id: string, patch: Partial<GateConfig>) {
    setConfigs((prev) => prev.map((c) => c.id === id ? { ...c, ...patch } : c));
  }
  function addConfig() { setConfigs((prev) => [...prev, { id: makeId(), department: '', date: '', from: '', to: '' }]); }
  function removeConfig(id: string) { setConfigs((prev) => prev.filter((c) => c.id !== id)); }

  async function downloadCombined() {
    if (!exam) { notify.error('Select an examination first'); return; }
    setBusy(true);
    try {
      const arrangement = await getLatestArrangement(exam.id);
      if (!arrangement) throw new Error('No saved seating arrangement found for this exam.');
      const items = configs.map((cfg) => {
        let rows = buildRows(arrangement, {});
        if (cfg.department) rows = rows.filter((r) => r.className.toUpperCase().startsWith(cfg.department));
        const time = cfg.from && cfg.to ? `${fmtTime(cfg.from)} TO ${fmtTime(cfg.to)}` : (cfg.from ? fmtTime(cfg.from) : cfg.to ? fmtTime(cfg.to) : '');
        const meta = {
          exam: { ...exam, date: cfg.date || exam.date, session: (time || exam.session) as any },
          settings: settings!,
          rows,
          templateLabel: 'Gate Copy',
        };
        return { rows, meta };
      }).filter((x) => x.rows.length > 0);
      if (items.length === 0) throw new Error('No rows found for the selected configurations.');
      const blob = await buildCombinedGateCopyDocx(items as any);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `gate-copy-combined.docx`; a.click(); URL.revokeObjectURL(url);
      notify.success('Combined gate copy downloaded', `${items.length} section(s).`);
    } catch (e) {
      notify.error('Failed to generate combined gate copy', toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Seating Chart / Gate Copy"
        description="Seating arrangement / gate copy for verification. Create multiple department copies and download combined."
        actions={<Link to="/templates?type=gate_copy"><Button variant="outline" size="sm">Upload Gate Copy format</Button></Link>}
      />

      <Card className="mb-5">
        <CardHeader title="Multiple Gate Copies (like Timetable)" description="Add multiple department/date/time entries and download one combined DOCX." />
        <CardBody className="space-y-3">
          {configs.map((cfg, idx) => (
            <div key={cfg.id} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
              <Select label={idx === 0 ? 'Department' : ''} value={cfg.department} onChange={(e) => update(cfg.id, { department: e.target.value as any })} options={DEPTS} />
              <Input label={idx === 0 ? 'Date' : ''} type="date" value={cfg.date} onChange={(e) => update(cfg.id, { date: e.target.value })} />
              <Input label={idx === 0 ? 'From' : ''} type="time" value={cfg.from} onChange={(e) => update(cfg.id, { from: e.target.value })} />
              <Input label={idx === 0 ? 'To' : ''} type="time" value={cfg.to} onChange={(e) => update(cfg.id, { to: e.target.value })} />
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => removeConfig(cfg.id)} disabled={configs.length === 1}>Remove</Button>
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <Button variant="outline" onClick={addConfig}>Add department/copy</Button>
            <Button onClick={() => void downloadCombined()} loading={busy} disabled={busy}>Download combined</Button>
          </div>
        </CardBody>
      </Card>

      <DocumentBuilder type="gate_copy" />
    </div>
  );
}
