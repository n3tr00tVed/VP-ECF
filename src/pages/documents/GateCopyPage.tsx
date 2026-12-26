import { useEffect, useState } from 'react';
import { Plus, Trash2, Download, Save } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { Alert, EmptyState } from '@/components/ui/Feedback';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { getLatestArrangement } from '@/services/repositories/seating';
import { buildRows } from '@/services/documents/context';
import { buildCombinedGateCopyDocx, summarizeGateCopyRows } from '@/services/documents/gateCopyDocx';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { newId } from '@/utils/id';
import type { GateCopyConfig, GateCopyDataRow, GateCopyTableRow, Room } from '@/types';
import { listGateCopyConfigs, saveGateCopyConfig, deleteGateCopyConfig } from '@/services/repositories/gateCopies';
import { listActiveTemplates } from '@/services/repositories/templates';
import { listRooms } from '@/services/repositories/rooms';
import { resolveGateCopyRows } from '@/services/documents/gateCopyRows';
import { listDatasetOptions, type DatasetOption } from '@/services/documents/studentDatasetRows';


const DEPTS = [
  { value: '', label: 'All departments' },
  { value: 'IF', label: 'IF — Information Technology' },
  { value: 'CO', label: 'CO — Computer Engineering' },
  { value: 'TE', label: 'TE — Electronics & Telecommunication Engineering' },
];

function fmtTime(v: string) {
  const m = v.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return v;
  let hh = Number(m[1]); const mm = m[2]; const ap = hh >= 12 ? 'PM' : 'AM'; hh = hh % 12 || 12;
  return `${hh}:${mm} ${ap}`;
}

function newTableRow(partial: Partial<GateCopyTableRow> = {}): GateCopyTableRow {
  return { id: newId(), blockNo: '', courseYear: '', seatNo: '', total: '', ...partial };
}

function newDataRow(partial: Partial<GateCopyDataRow> = {}): GateCopyDataRow {
  return { id: newId(), date: '', fromTime: '', toTime: '', courseYear: '', tableRows: [], ...partial };
}

function dataRowsFor(cfg: GateCopyConfig): GateCopyDataRow[] {
  if (cfg.dataRows && cfg.dataRows.length > 0) return cfg.dataRows;
  return [newDataRow({ date: cfg.date, fromTime: cfg.fromTime, toTime: cfg.toTime, courseYear: cfg.courseYear || '' })];
}

function makeNew(userId?: string): GateCopyConfig {
  const now = new Date().toISOString();
  return { id: newId(), name: 'Gate Copy', department: '', term: 'WINTER', studentsPerBench: 1, date: '', fromTime: '', toTime: '', blocks: [], dataRows: [newDataRow()], createdAt: now, updatedAt: now, createdBy: userId };
}

export function GateCopyPage() {
  const exam = useExamStore((s) => s.selected());
  const settings = useSettingsStore((s) => s.settings);
  const user = useAuthStore((s) => s.user);

  const [items, setItems] = useState<GateCopyConfig[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<GateCopyConfig>(makeNew(user?.id));
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [datasetOptions, setDatasetOptions] = useState<DatasetOption[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [arrangement, setArrangement] = useState<any>(null);
  const [roomPickerOpen, setRoomPickerOpen] = useState(false);

  function updateDraft(patch: Partial<GateCopyConfig>) { setDraft((prev) => ({ ...prev, ...patch })); }

  async function refresh(selectId?: string) {
    setLoading(true);
    try {
      const list = await listGateCopyConfigs();
      setItems(list);
      const pick = (selectId ? list.find((x) => x.id === selectId) : undefined) ?? list[0];
      if (pick) { setSelectedId(pick.id); setDraft(pick); }
      else { const n = makeNew(user?.id); setSelectedId(''); setDraft(n); }
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);
  useEffect(() => { (async () => {
    try {
      const [a, b, rooms] = await Promise.all([listActiveTemplates('gate_copy' as any), listActiveTemplates('seating_chart' as any), listRooms()]);
      const all = [...a, ...b].filter((t: any) => t && !t.isProvisional);
      setTemplates(all); setAllRooms(rooms as Room[]); setDatasetOptions(await listDatasetOptions());
      if (!templateId && all.length > 0) { const def = all.find((t: any) => t.isDefault) || all[0]; setTemplateId(def.id); }
    } catch {}
  })(); }, []);
  useEffect(() => { (async () => {
    if (!exam) { setArrangement(null); return; }
    try { setArrangement((await getLatestArrangement(exam.id)) ?? null); } catch { setArrangement(null); }
  })(); }, [exam?.id]);

  // Auto-fill seat numbers when rooms/scope change and table is empty.
  useEffect(() => {
    const current = dataRowsFor(draft)[0];
    if (!exam || !current || (current.tableRows && current.tableRows.length > 0)) return;
    if (!((draft as any).rooms?.length > 0) && !draft.department && !(draft as any).studentDatasetTemplateId) return;
    void (async () => {
      try {
        const base = arrangement ? buildRows(arrangement, {}) : [];
        const rows = await resolveGateCopyRows(draft, base, allRooms);
        if (rows.length === 0) return;
        const summary = summarizeGateCopyRows(rows as any, {}, current.courseYear || draft.courseYear, Number(draft.studentsPerBench ?? 1) as any);
        if (summary.length === 0) return;
        setSection({ tableRows: summary.map((r: any) => newTableRow({ blockNo: r.room || '', courseYear: r.className || '', seatNo: r.seatRange || '', total: String(r.total ?? '') })) });
      } catch {}
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify((draft as any).rooms || []), draft.department, draft.studentsPerBench, (draft as any).studentDatasetTemplateId, arrangement, exam?.id]);

  const section = dataRowsFor(draft)[0]!;
  const tableRows = section.tableRows && section.tableRows.length > 0 ? section.tableRows : [];

  function setSection(patch: Partial<GateCopyDataRow>) {
    const rows = [...dataRowsFor(draft)];
    rows[0] = { ...rows[0]!, ...patch };
    updateDraft({ dataRows: rows, date: patch.date ?? draft.date, fromTime: patch.fromTime ?? draft.fromTime, toTime: patch.toTime ?? draft.toTime, courseYear: patch.courseYear ?? draft.courseYear });
  }
  function setTableRows(next: GateCopyTableRow[]) { setSection({ tableRows: next }); }
  function updateTableRow(i: number, patch: Partial<GateCopyTableRow>) {
    const next = [...(tableRows.length ? tableRows : [])];
    next[i] = { ...(next[i] || newTableRow()), ...patch };
    setTableRows(next);
  }

  async function handleAutoFill() {
    if (!exam) { notify.error('Select an examination first'); return; }
    setBusy(true);
    try {
      const base = arrangement ? buildRows(arrangement, {}) : [];
      const rows = await resolveGateCopyRows(draft, base, allRooms);
      if (rows.length === 0) { notify.error('No students found', 'Select rooms/student source and check filters.'); return; }
      const summary = summarizeGateCopyRows(rows as any, {}, section.courseYear || draft.courseYear, Number(draft.studentsPerBench ?? 1) as any);
      setTableRows(summary.map((r: any) => newTableRow({ blockNo: r.room || '', courseYear: r.className || '', seatNo: r.seatRange || '', total: String(r.total ?? '') })));
      notify.success('Seat numbers auto-filled', `${summary.length} row(s).`);
    } catch (e) { notify.error('Auto-fill failed', toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function handleSave() {
    setBusy(true); setError(null);
    try {
      const saved = await saveGateCopyConfig({ ...draft, createdBy: user?.id, academicYear: settings?.defaultAcademicYear });
      notify.success('Gate copy saved');
      await refresh(saved.id);
    } catch (e) { const msg = toErrorMessage(e); setError(msg); notify.error('Failed to save', msg); }
    finally { setBusy(false); }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this gate copy?')) return;
    setBusy(true);
    try { await deleteGateCopyConfig(id); notify.success('Deleted'); await refresh(); }
    catch (e) { notify.error('Delete failed', toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function handleDownload() {
    if (!exam) { notify.error('Select an examination first'); return; }
    setBusy(true);
    try {
      const arr = arrangement ?? (await getLatestArrangement(exam.id));
      const base = arr ? buildRows(arr, {}) : [];
      const rows = await resolveGateCopyRows(draft, base, allRooms);
      const currentSection = dataRowsFor(draft)[0]!;
      const manualRows = (currentSection.tableRows && currentSection.tableRows.length > 0)
        ? currentSection.tableRows.map((tr) => ({ room: tr.blockNo || '', className: tr.courseYear || '', seatRange: tr.seatNo || '', total: tr.total || '' }))
        : (rows.length > 0 ? summarizeGateCopyRows(rows as any, {}, currentSection.courseYear || draft.courseYear, Number(draft.studentsPerBench ?? 1) as any).map((r: any) => ({ room: r.room, className: r.className, seatRange: r.seatRange, total: String(r.total ?? '') })) : []);
      if (manualRows.length === 0) throw new Error('No rows to download. Select rooms and click Auto-fill seat numbers.');
      const time = currentSection.fromTime && currentSection.toTime ? `${fmtTime(currentSection.fromTime)} TO ${fmtTime(currentSection.toTime)}` : (currentSection.fromTime ? fmtTime(currentSection.fromTime) : currentSection.toTime ? fmtTime(currentSection.toTime) : '');
      const meta = { exam: { ...exam, name: `${draft.term || 'WINTER'} - ${ (settings?.defaultAcademicYear || exam?.academicYear || '').match(/(20\d{2})/)?.[1] || '' } EXAMINATION`.trim(), date: currentSection.date || exam.date, session: (time || exam.session) as any }, settings: settings!, rows, templateLabel: 'Gate Copy', courseYear: currentSection.courseYear || draft.courseYear, studentsPerBench: draft.studentsPerBench, manualRows } as any;
      const blob = await buildCombinedGateCopyDocx([{ rows, meta }], templateId || undefined);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${(draft.name || 'gate-copy').replace(/[^a-z0-9-_]+/gi,'_')}.docx`; a.click(); URL.revokeObjectURL(url);
      notify.success('Gate copy downloaded');
    } catch (e) { notify.error('Download failed', toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  const year = (settings?.defaultAcademicYear || exam?.academicYear || '').match(/(20\d{2})/)?.[1] || '2026';
  const selectedRooms: string[] = ((draft as any).rooms) || [];
  const roomsSorted = [...allRooms].sort((a: any, b: any) => String(a.roomNumber || a.name).localeCompare(String(b.roomNumber || b.name), undefined, { numeric: true }));

  return (
    <div>
      <PageHeader
        title="Seating Chart / Gate Copy"
        description="Select rooms, auto-fill roll numbers, and download in the Gate Copy format."
        actions={<div className="flex gap-2"><Link to="/templates?type=gate_copy"><Button variant="outline" size="sm">Upload format</Button></Link></div>}
      />
            {error && <div className="mb-4"><Alert tone="error" title="Error">{error}</Alert></div>}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Saved Gate Copies" description={loading ? 'Loading...' : `${items.length} saved`} />
          <CardBody className="space-y-2">
            <Button variant="outline" size="sm" onClick={() => { setSelectedId(''); setDraft(makeNew(user?.id)); setError(null); }}><Plus className="h-4 w-4 mr-2" />New</Button>
            {items.length === 0 ? <EmptyState title="No saved gate copies" description="Create one." /> : (
              <div className="space-y-1">
                {items.map((it) => (
                  <div key={it.id} className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${selectedId === it.id ? 'border-blue-300 bg-blue-50' : 'border-slate-200'}`}>
                    <button className="text-left truncate" onClick={() => { setSelectedId(it.id); setDraft(it); setError(null); }}>
                      <div className="font-medium text-slate-800 truncate">{it.name || 'Gate Copy'}</div>
                      <div className="text-xs text-slate-500">{it.department || 'All'} · {it.date || '-'}</div>
                    </button>
                    <button className="ml-2 text-slate-400 hover:text-red-600" onClick={() => void handleDelete(it.id)}><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title={selectedId ? 'Edit Gate Copy' : 'New Gate Copy'} description="Fill details, select rooms, auto-fill seat numbers, then download." />
          <CardBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Name" value={draft.name} onChange={(e) => updateDraft({ name: e.target.value })} />
              <Select label="Department" value={draft.department || ''} onChange={(e) => updateDraft({ department: e.target.value as GateCopyConfig['department'] })} options={DEPTS} />
              <Select label="Term" value={draft.term || 'WINTER'} onChange={(e) => updateDraft({ term: e.target.value as any })} options={[{ value: 'WINTER', label: 'WINTER' }, { value: 'SUMMER', label: 'SUMMER' }]} />
              <Select label="Students per bench" value={String(draft.studentsPerBench ?? 1)} onChange={(e) => updateDraft({ studentsPerBench: Number(e.target.value) as 1 | 2 })} options={[{ value: '1', label: '1' }, { value: '2', label: '2 (combined)' }]} />
              <Select label="Student source" value={(draft as any).studentDatasetTemplateId || ''} onChange={(e) => updateDraft({ ...( { studentDatasetTemplateId: e.target.value || undefined } as any) })} options={[{ value: '', label: 'Seating arrangement (selected exam)' }, ...datasetOptions.map((d) => ({ value: d.key.startsWith('template:') ? d.key.slice('template:'.length) : d.key, label: d.label }))]} />
              <Select label="Format template" value={templateId} onChange={(e) => setTemplateId(e.target.value)} options={[{ value: '', label: 'GATE COPY FINAL 2nd (default)' }, ...templates.map((t: any) => ({ value: t.id, label: t.name || t.sourceFileName || t.id }))]} />
              <Input label="Date" type="date" value={section.date || ''} onChange={(e) => setSection({ date: e.target.value })} />
              <div className="grid grid-cols-2 gap-2">
                <Input label="From" type="time" value={section.fromTime || ''} onChange={(e) => setSection({ fromTime: e.target.value })} />
                <Input label="To" type="time" value={section.toTime || ''} onChange={(e) => setSection({ toTime: e.target.value })} />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">Rooms (select rooms to auto-fill)</label>
                <button type="button" className="app-input text-left" onClick={() => setRoomPickerOpen((v) => !v)}>
                  {selectedRooms.length > 0 ? selectedRooms.join(', ') : 'All rooms'}
                </button>
                {roomPickerOpen && (
                  <div className="mt-1 max-h-48 overflow-auto rounded-md border border-slate-200 bg-white p-2 shadow-sm space-y-1">
                    {roomsSorted.map((rm: any) => {
                      const name = rm.roomNumber || rm.name || rm.id;
                      const checked = selectedRooms.includes(name);
                      return (
                        <label key={rm.id} className="flex items-center gap-2 text-sm text-slate-700">
                          <input type="checkbox" checked={checked} onChange={(e) => {
                            const cur = new Set(selectedRooms);
                            if (e.target.checked) cur.add(name); else cur.delete(name);
                            updateDraft({ ...( { rooms: Array.from(cur) } as any) });
                          }} />
                          <span>{rm.block ? `${rm.block} - ` : ''}{name}</span>
                        </label>
                      );
                    })}
                    {roomsSorted.length === 0 && <div className="text-xs text-slate-500">No rooms found</div>}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-800">Table rows</div>
                  <div className="text-xs text-slate-500">Select rooms then click Auto-fill. Seat No. is filled automatically; you can edit any field.</div>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => void handleAutoFill()} loading={busy}><Plus className="h-4 w-4 mr-1" />Auto-fill seat numbers</Button>
                  <Button variant="outline" size="sm" onClick={() => setTableRows([...tableRows, newTableRow()])}><Plus className="h-4 w-4 mr-1" />Add row</Button>
                </div>
              </div>

              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-slate-600 w-14">SR.NO.</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Block No.</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Course &amp; Year</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Seat No. (auto)</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600 w-24">Total</th>
                      <th className="px-3 py-2 w-12"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.length === 0 ? (
                      <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">No rows. Select rooms and click <span className="font-medium">Auto-fill seat numbers</span>.</td></tr>
                    ) : tableRows.map((r, i) => (
                      <tr key={r.id} className="border-t border-slate-100">
                        <td className="px-3 py-2 text-slate-500">{i + 1}</td>
                        <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={r.blockNo} onChange={(e) => updateTableRow(i, { blockNo: e.target.value })} placeholder="e.g. V002" /></td>
                        <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={r.courseYear} onChange={(e) => updateTableRow(i, { courseYear: e.target.value })} placeholder="e.g. IF3K-A" /></td>
                        <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={r.seatNo} onChange={(e) => updateTableRow(i, { seatNo: e.target.value })} placeholder="Auto-filled" /></td>
                        <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={r.total} onChange={(e) => updateTableRow(i, { total: e.target.value })} placeholder="0" /></td>
                        <td className="px-2 py-1.5 text-right"><button type="button" className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setTableRows(tableRows.filter((_, idx) => idx !== i))}><Trash2 className="h-4 w-4" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="text-xs text-slate-500">Download format: {draft.term || 'WINTER'} - {year} EXAMINATION / SEATING ARRANGEMENT (GATE COPY FINAL 2nd).</div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void handleSave()} loading={busy} disabled={busy}><Save className="h-4 w-4 mr-2" />Save</Button>
              <Button variant="outline" onClick={() => void handleDownload()} loading={busy} disabled={busy}><Download className="h-4 w-4 mr-2" />Download (Gate Copy format)</Button>
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
