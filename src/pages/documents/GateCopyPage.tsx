import { useEffect, useState } from 'react';
import { Plus, Trash2, Download, Save, Printer } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { EmptyState } from '@/components/ui/Feedback';
import { useExamStore } from '@/stores/useExamStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { getLatestArrangement } from '@/services/repositories/seating';
import { buildRows } from '@/services/documents/context';
import { buildCombinedGateCopyDocx, summarizeGateCopyRows, departmentFullName } from '@/services/documents/gateCopyDocx';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { newId } from '@/utils/id';
import type { GateCopyConfig, GateCopyDataRow, Room } from '@/types';
import { listGateCopyConfigs, saveGateCopyConfig, deleteGateCopyConfig } from '@/services/repositories/gateCopies';
import { listActiveTemplates } from '@/services/repositories/templates';
import { listRooms } from '@/services/repositories/rooms';
import { resolveGateCopyRows } from '@/services/documents/gateCopyRows';
import { listDatasetOptions, type DatasetOption } from '@/services/documents/studentDatasetRows';
import { institutionDisplayName } from '@/utils/institution';

function formatSlashDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return iso || '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function academicYearSuffix(): { ay: string; yr: string } {
  const ay = (settingsAcademicYear() || '2026-27').trim();
  return { ay, yr: ay.match(/(20\d{2})/)?.[1] || '2026' };
}

function settingsAcademicYear(): string {
  try { return useSettingsStore.getState().settings?.defaultAcademicYear || ''; } catch { return ''; }
}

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

function newDataRow(partial: Partial<GateCopyDataRow> = {}): GateCopyDataRow {
  return { id: newId(), date: '', fromTime: '', toTime: '', courseYear: '', ...partial };
}

function dataRowsFor(cfg: GateCopyConfig): GateCopyDataRow[] {
  if (cfg.dataRows && cfg.dataRows.length > 0) return cfg.dataRows;
  return [newDataRow({ date: cfg.date, fromTime: cfg.fromTime, toTime: cfg.toTime, courseYear: cfg.courseYear || '' })];
}

function makeNew(userId?: string): GateCopyConfig {
  const now = new Date().toISOString();
  return { id: newId(), name: 'Gate Copy', department: '', term: 'WINTER', studentsPerBench: 1, date: '', fromTime: '', toTime: '', blocks: [], dataRows: [newDataRow()], createdAt: now, updatedAt: now, createdBy: userId };
}

function GateCopyFormatPreview({
  sections,
  instituteName,
  instituteCode,
}: {
  sections: Array<{
    key: string;
    department: string;
    date: string;
    time: string;
    term: string;
    rows: Array<{ room: string; className: string; seatRange: string; total: string }>;
  }>;
  instituteName: string;
  instituteCode: string;
}) {
  const { yr } = academicYearSuffix();
  return (
    <div id="gate-copy-preview" className="form-preview-print space-y-8 rounded border border-slate-300 bg-white p-6 text-slate-900 shadow-sm">
      <div className="text-center">
        <p className="text-sm font-bold tracking-wide">{instituteName}{instituteCode ? ` (${instituteCode})` : ''}</p>
        <p className="mt-1 text-sm font-bold">{(sections[0]?.term || 'WINTER')} - {yr} EXAMINATION</p>
        <p className="mt-1 text-sm font-bold underline">SEATING ARRANGEMENT</p>
      </div>
      {sections.length === 0 ? (
        <EmptyState title="No gate copy data" description="Save a config or select rooms to see the formatted seating arrangement." />
      ) : (
        sections.map((sec) => (
          <div key={sec.key} className="space-y-2">
            <p className="text-[13px]">Department: - {sec.department === 'All Departments' ? 'All Departments' : departmentFullName(sec.department)}</p>
            <p className="text-[13px] whitespace-pre">DATE:  {sec.date}                                    TIME: {sec.time}</p>
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr>
                  {['SR.NO.', 'Block No.', 'Course & Year', 'Seat No.', 'Total'].map((h) => (
                    <th key={h} className="border border-slate-800 px-2 py-1 text-center font-bold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sec.rows.length === 0 ? (
                  <tr><td colSpan={5} className="border border-slate-800 px-2 py-2 text-center text-slate-500">No room rows</td></tr>
                ) : (
                  sec.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="border border-slate-800 px-2 py-1 text-center">{i + 1}</td>
                      <td className="border border-slate-800 px-2 py-1">{r.room}</td>
                      <td className="border border-slate-800 px-2 py-1">{r.className || '-'}</td>
                      <td className="border border-slate-800 px-2 py-1 whitespace-pre-line">{r.seatRange}</td>
                      <td className="border border-slate-800 px-2 py-1 text-center">{r.total}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ))
      )}
      <p className="pt-6 text-center text-[11px]">VP EXAM CELL CT-1-SA-W- {yr}</p>
    </div>
  );
}

export function GateCopyPage() {
  const exam = useExamStore((s) => s.selected());
  const settings = useSettingsStore((s) => s.settings);
  const user = useAuthStore((s) => s.user);

  const [items, setItems] = useState<GateCopyConfig[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<GateCopyConfig>(makeNew(user?.id));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const [templates, setTemplates] = useState<any[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [datasetOptions, setDatasetOptions] = useState<DatasetOption[]>([]);
  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [arrangement, setArrangement] = useState<any>(null);
  const [baseRows, setBaseRows] = useState<any[]>([]);

  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);

  const [previewRoom, setPreviewRoom] = useState('');
  const [previewClass, setPreviewClass] = useState('');
  const [previewSections, setPreviewSections] = useState<Array<{ key: string; department: string; date: string; time: string; term: string; rows: any[] }>>([]);
  const [resolvedCount, setResolvedCount] = useState(0);
  const [previewNote, setPreviewNote] = useState('');

  function updateDraft(patch: Partial<GateCopyConfig>) { setDraft((prev) => ({ ...prev, ...patch })); }

  async function refresh(selectId?: string) {
    setLoading(true);
    try {
      const list = await listGateCopyConfigs();
      setItems(list);
      const pick = (selectId ? list.find((x) => x.id === selectId) : undefined) ?? list[0];
      if (pick) { setSelectedId(pick.id); setDraft(pick); }
      else { const n = makeNew(user?.id); setSelectedId(''); setDraft(n); }
    } catch (e) { notify.error('Failed to load gate copies', toErrorMessage(e)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  useEffect(() => { (async () => {
    try {
      const [a, b, rooms] = await Promise.all([
        listActiveTemplates('gate_copy' as any),
        listActiveTemplates('seating_chart' as any),
        listRooms(),
      ]);
      const all = [...a, ...b].filter((t: any) => t && !t.isProvisional);
      setTemplates(all);
      setAllRooms(rooms as Room[]);
      setDatasetOptions(await listDatasetOptions());
      if (!templateId && all.length > 0) { const def = all.find((t: any) => t.isDefault) || all[0]; setTemplateId(def.id); }
    } catch { /* ignore */ }
  })(); }, []);

  useEffect(() => { (async () => {
    if (!exam) { setArrangement(null); setBaseRows([]); return; }
    try {
      const arr = await getLatestArrangement(exam.id);
      setArrangement(arr ?? null);
      setBaseRows(arr ? buildRows(arr, {}) : []);
    } catch { setArrangement(null); setBaseRows([]); }
  })(); }, [exam?.id]);

  // Preview follows the current draft/options.
  useEffect(() => {
    let active = true;
    void (async () => {
      const base = arrangement ? buildRows(arrangement, {}) : [];
      let rows = await resolveGateCopyRows(draft, base, allRooms);
      const totalResolved = rows.length;
      if (previewRoom) rows = rows.filter((r: any) => String(r.room).toUpperCase() === previewRoom.toUpperCase() || String(r.roomId).toUpperCase() === previewRoom.toUpperCase());
      if (previewClass) rows = rows.filter((r: any) => String(r.className).toUpperCase() === previewClass.toUpperCase());

      const sections: Array<{ key: string; department: string; date: string; time: string; term: string; rows: any[] }> = [];
      if (rows.length > 0) {
        for (const dataRow of dataRowsFor(draft)) {
          const summary = summarizeGateCopyRows(rows as any, {}, dataRow.courseYear || draft.courseYear, Number(draft.studentsPerBench ?? 1) as any);
          const time = dataRow.fromTime && dataRow.toTime
            ? `${fmtTime(dataRow.fromTime)} TO ${fmtTime(dataRow.toTime)}`
            : (dataRow.fromTime ? fmtTime(dataRow.fromTime) : (dataRow.toTime ? fmtTime(dataRow.toTime) : ''));
          sections.push({
            key: dataRow.id,
            department: draft.department || 'All Departments',
            date: formatSlashDate(dataRow.date || draft.date || exam?.date || ''),
            time: time || (exam?.startTime && exam?.endTime ? `${fmtTime(exam.startTime)} TO ${fmtTime(exam.endTime)}` : ''),
            term: draft.term || 'WINTER',
            rows: summary,
          });
        }
      }

      if (!active) return;
      setResolvedCount(totalResolved);
      setPreviewSections(sections);
      if (!exam) setPreviewNote('Select an examination first.');
      else if (!arrangement && !(draft as any).studentDatasetTemplateId) setPreviewNote('No saved seating arrangement for this exam. Select a student database or generate a seating arrangement.');
      else if (totalResolved === 0) {
        const parts = [draft.department, ...(draft.blocks ?? []), ...(((draft as any).rooms) ?? [])].filter(Boolean);
        setPreviewNote(`No students match the selected filters${parts.length ? ` (${parts.join(', ')})` : ''}.`);
      } else setPreviewNote(`${totalResolved} student row(s) matched. Preview updates with your selections.`);
    })();
    return () => { active = false; };
  }, [arrangement, draft, allRooms, previewRoom, previewClass, exam?.name, exam?.date, exam?.startTime, exam?.endTime, exam?.id]);

  const classOptions = Array.from(new Set([
    ...baseRows.map((r: any) => r.className).filter(Boolean),
    ...datasetOptions.flatMap((d) => d.students.map((s) => s.className)).filter(Boolean),
  ])).sort();

  const availableBlocks = Array.from(new Set(allRooms.map((r: any) => r.block).filter(Boolean))).sort();
  const roomsForSelectedBlocks = allRooms.filter((rm: any) => {
    const selectedBlocks = draft.blocks && draft.blocks.length > 0 ? draft.blocks : [];
    return selectedBlocks.length === 0 || selectedBlocks.includes(rm.block);
  }).sort((a: any, b: any) => String(a.roomNumber || a.name).localeCompare(String(b.roomNumber || b.name), undefined, { numeric: true }));

  async function handleSave() {
    setBusy(true);
    try {
      const saved = await saveGateCopyConfig({ ...draft, createdBy: user?.id, academicYear: settings?.defaultAcademicYear });
      notify.success('Gate copy saved');
      await refresh(saved.id);
    } catch (e) { notify.error('Failed to save gate copy', toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this gate copy config?')) return;
    setBusy(true);
    try { await deleteGateCopyConfig(id); notify.success('Gate copy deleted'); await refresh(); }
    catch (e) { notify.error('Failed to delete', toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function buildItems(source: GateCopyConfig[]) {
    if (!exam) throw new Error('Select an examination first');
    const arr = await getLatestArrangement(exam.id);
    const built = [];
    for (const cfg of source) {
      const hasDataset = Boolean((cfg as any).studentDatasetTemplateId);
      if (!arr && !hasDataset) throw new Error('No saved seating arrangement found for this exam. Select a student database or generate a seating arrangement.');
      const base = arr ? buildRows(arr, {}) : [];
      const rows = await resolveGateCopyRows(cfg, base, allRooms);
      if (rows.length === 0) {
        const parts = [cfg.department, ...(cfg.blocks ?? []), ...(((cfg as any).rooms) ?? [])].filter(Boolean);
        throw new Error(`No students match "${cfg.name || 'Gate Copy'}"${parts.length ? ` (${parts.join(', ')})` : ''}. Check its department, block and room filters.`);
      }
      for (const row of dataRowsFor(cfg)) {
        const time = row.fromTime && row.toTime
          ? `${fmtTime(row.fromTime)} TO ${fmtTime(row.toTime)}`
          : (row.fromTime ? fmtTime(row.fromTime) : row.toTime ? fmtTime(row.toTime) : '');
        const sectionCfg = { ...cfg, date: row.date || cfg.date, fromTime: row.fromTime || cfg.fromTime, toTime: row.toTime || cfg.toTime, courseYear: row.courseYear || cfg.courseYear };
        const meta = { exam: { ...exam, name: `${cfg.term || 'WINTER'} - ${ (exam.academicYear || settings?.defaultAcademicYear || '').match(/(20\d{2})/)?.[1] || '' } EXAMINATION`.trim(), date: sectionCfg.date || exam.date, session: (time || exam.session) as any }, settings: settings!, rows, templateLabel: 'Gate Copy', courseYear: sectionCfg.courseYear, studentsPerBench: cfg.studentsPerBench, seatNoOverride: row.seatNo, totalOverride: row.total } as any;
        built.push({ rows, meta, cfg: sectionCfg });
      }
    }
    return built;
  }

  async function downloadOne(cfg: GateCopyConfig) {
    setBusy(true);
    try {
      const built = await buildItems([cfg]);
      if (built.length === 0) throw new Error('No rows found for this gate copy config.');
      const blob = await buildCombinedGateCopyDocx(built as any, templateId || undefined);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${(cfg.name || 'gate-copy').replace(/[^a-z0-9-_]+/gi, '_')}.docx`; a.click(); URL.revokeObjectURL(url);
    } catch (e) { notify.error('Failed to download gate copy', toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function downloadCombined() {
    if (!exam) { notify.error('Select an examination first'); return; }
    setBusy(true);
    try {
      const source = items.length > 0 ? items : [draft];
      const built = await buildItems(source);
      if (built.length === 0) throw new Error('No rows found for the saved gate copy configs.');
      const blob = await buildCombinedGateCopyDocx(built as any, templateId || undefined);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'gate-copy-combined.docx'; a.click(); URL.revokeObjectURL(url);
      notify.success('Combined gate copy downloaded', `${built.length} section(s).`);
    } catch (e) { notify.error('Failed to generate combined gate copy', toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  const draftRows = dataRowsFor(draft);

  return (
    <div>
      <PageHeader
        title="Seating Chart / Gate Copy"
        description="Build gate copy in the uploaded format. Select options, edit data rows, preview, then download."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=gate_copy"><Button variant="outline" size="sm">Upload Gate Copy format</Button></Link>
            <Link to="/templates?type=student_dataset"><Button variant="outline" size="sm">Upload Student Database</Button></Link>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void downloadCombined()}><Download className="h-4 w-4 mr-2" />Download combined (all saved)</Button>
            <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="h-4 w-4 mr-2" />Print preview</Button>
          </div>
        }
      />

      <div className={`mb-4 rounded-md border px-3 py-2 text-sm ${resolvedCount === 0 ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
        {previewNote || 'Configure options to build the gate copy.'}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Saved Gate Copies" description={loading ? 'Loading...' : `${items.length} saved`} />
          <CardBody className="space-y-2">
            <Button variant="outline" size="sm" onClick={() => { setSelectedId(''); setDraft(makeNew(user?.id)); }}><Plus className="h-4 w-4 mr-2" />New</Button>
            {items.length === 0 ? <EmptyState title="No saved gate copies" description="Create and save a gate copy config." /> : (
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-2 py-2 text-left font-medium text-slate-600">Name</th>
                      <th className="px-2 py-2 text-left font-medium text-slate-600">Dept</th>
                      <th className="px-2 py-2 text-left font-medium text-slate-600">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it) => (
                      <tr key={it.id} className={`border-t border-slate-100 ${selectedId === it.id ? 'bg-blue-50' : ''}`}>
                        <td className="px-2 py-2 truncate max-w-[140px]">{it.name || 'Gate Copy'}</td>
                        <td className="px-2 py-2">{it.department || 'All'}</td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2">
                            <button className="text-blue-600 hover:underline text-xs" onClick={() => { setSelectedId(it.id); setDraft(it); }}>Edit</button>
                            <button className="text-slate-400 hover:text-red-600" onClick={() => void handleDelete(it.id)} title="Delete"><Trash2 className="h-4 w-4" /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title={selectedId ? 'Edit Gate Copy' : 'New Gate Copy'} description="Select scope and fill data rows. Preview updates automatically." />
          <CardBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Config name" value={draft.name} onChange={(e) => updateDraft({ name: e.target.value })} />
              <Select
                label="Gate Copy / Seating format"
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                options={[{ value: '', label: 'Built-in uploaded format' }, ...templates.map((t: any) => ({ value: t.id, label: t.name || t.sourceFileName || t.id }))]}
              />
              <Select
                label="Student source"
                value={(draft as any).studentDatasetTemplateId || ''}
                onChange={(e) => updateDraft({ ...( { studentDatasetTemplateId: e.target.value || undefined } as any) })}
                options={[{ value: '', label: 'Seating arrangement (selected exam)' }, ...datasetOptions.map((d) => ({ value: d.key.startsWith('template:') ? d.key.slice('template:'.length) : d.key, label: d.label }))]}
              />
              <Select label="Department" value={draft.department || ''} onChange={(e) => updateDraft({ department: e.target.value as GateCopyConfig['department'] })} options={DEPTS} />
              <Select label="Term" value={draft.term || 'WINTER'} onChange={(e) => updateDraft({ term: e.target.value as any })} options={[{ value: 'WINTER', label: 'WINTER' }, { value: 'SUMMER', label: 'SUMMER' }]} />
              <Select label="Students per bench" value={String(draft.studentsPerBench ?? 1)} onChange={(e) => updateDraft({ studentsPerBench: Number(e.target.value) as 1 | 2 })} options={[{ value: '1', label: '1 student per bench' }, { value: '2', label: '2 students per bench (stack with , &)' }]} />

              <div className="relative">
                <label className="mb-1 block text-sm font-medium text-slate-700">Blocks</label>
                <button type="button" className="app-input text-left" onClick={() => { setBlockPickerOpen((v) => !v); setRoomPickerOpen(false); }}>
                  {(draft.blocks && draft.blocks.length > 0) ? draft.blocks.join(', ') : 'All blocks'}
                </button>
                {blockPickerOpen && (
                  <div className="absolute z-20 mt-1 w-full max-h-48 overflow-auto rounded-md border border-slate-200 bg-white p-2 shadow-lg space-y-1">
                    {availableBlocks.length === 0 && <div className="text-xs text-slate-500">No blocks found</div>}
                    {availableBlocks.map((blk) => {
                      const checked = (draft.blocks || []).includes(blk);
                      return (
                        <label key={blk} className="flex items-center gap-2 text-sm text-slate-700">
                          <input type="checkbox" checked={checked} onChange={(e) => {
                            const cur = new Set(draft.blocks || []);
                            if (e.target.checked) cur.add(blk); else cur.delete(blk);
                            updateDraft({ blocks: Array.from(cur) });
                          }} />
                          <span>{blk}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="mb-1 block text-sm font-medium text-slate-700">Rooms</label>
                <button type="button" className="app-input text-left" onClick={() => { setRoomPickerOpen((v) => !v); setBlockPickerOpen(false); }}>
                  {(((draft as any).rooms) || []).length > 0 ? (((draft as any).rooms) as string[]).join(', ') : 'All rooms'}
                </button>
                {roomPickerOpen && (
                  <div className="absolute z-20 mt-1 w-full max-h-48 overflow-auto rounded-md border border-slate-200 bg-white p-2 shadow-lg space-y-1">
                    {roomsForSelectedBlocks.map((rm: any) => {
                      const name = rm.roomNumber || rm.name || rm.id;
                      const checked = (((draft as any).rooms) || []).includes(name);
                      return (
                        <label key={rm.id} className="flex items-center gap-2 text-sm text-slate-700">
                          <input type="checkbox" checked={checked} onChange={(e) => {
                            const cur = new Set<string>(((draft as any).rooms) || []);
                            if (e.target.checked) cur.add(name); else cur.delete(name);
                            updateDraft({ ...( { rooms: Array.from(cur) } as any) });
                          }} />
                          <span>{rm.block ? `${rm.block} - ` : ''}{name}</span>
                        </label>
                      );
                    })}
                    {roomsForSelectedBlocks.length === 0 && <div className="text-xs text-slate-500">No rooms found</div>}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-800">Data Rows</div>
                  <div className="text-xs text-slate-500">Each row becomes a gate-copy section. Enter any Course &amp; Year / combination (stacked ranges use “,&amp;” on the next line).</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => updateDraft({ dataRows: [...draftRows, newDataRow()] })}><Plus className="h-4 w-4 mr-1" />Add row</Button>
              </div>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Date</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">From</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">To</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Course &amp; Year</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Seat No. (optional)</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Total (optional)</th>
                      <th className="px-3 py-2 w-12"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {draftRows.map((row, idx) => {
                      const computed = previewSections.find((s) => s.key === row.id);
                      const updateRow = (patch: Partial<GateCopyDataRow>) => {
                        const list = [...draftRows];
                        list[idx] = { ...list[idx]!, ...patch };
                        updateDraft({ dataRows: list });
                      };
                      return (
                        <>
                          <tr key={row.id} className="border-t border-slate-100">
                            <td className="px-2 py-1.5"><input type="date" className="app-input !py-1.5" value={row.date || ''} onChange={(e) => updateRow({ date: e.target.value })} /></td>
                            <td className="px-2 py-1.5"><input type="time" className="app-input !py-1.5 w-28" value={row.fromTime || ''} onChange={(e) => updateRow({ fromTime: e.target.value })} /></td>
                            <td className="px-2 py-1.5"><input type="time" className="app-input !py-1.5 w-28" value={row.toTime || ''} onChange={(e) => updateRow({ toTime: e.target.value })} /></td>
                            <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={row.courseYear || ''} onChange={(e) => updateRow({ courseYear: e.target.value })} placeholder="Enter course & year" /></td>
                            <td className="px-2 py-1.5"><input className="app-input !py-1.5 w-36" value={row.seatNo || ''} onChange={(e) => updateRow({ seatNo: e.target.value })} placeholder="Auto" /></td>
                            <td className="px-2 py-1.5"><input className="app-input !py-1.5 w-20" value={row.total || ''} onChange={(e) => updateRow({ total: e.target.value })} placeholder="Auto" /></td>
                            <td className="px-2 py-1.5 text-right">
                              {draftRows.length > 1 && (
                                <button type="button" className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => updateDraft({ dataRows: draftRows.filter((_, i) => i !== idx) })}><Trash2 className="h-4 w-4" /></button>
                              )}
                            </td>
                          </tr>
                          {computed && computed.rows.length > 0 && (
                            <tr key={`${row.id}-detail`} className="border-t border-slate-100 bg-slate-50/60">
                              <td colSpan={7} className="px-3 py-2">
                                <div className="text-xs font-medium text-slate-600 mb-1">Generated seat numbers (auto)</div>
                                <table className="w-full border-collapse text-xs">
                                  <thead>
                                    <tr>
                                      <th className="border border-slate-300 px-2 py-1 text-center font-semibold w-14">SR.NO.</th>
                                      <th className="border border-slate-300 px-2 py-1 text-left font-semibold w-24">Block No.</th>
                                      <th className="border border-slate-300 px-2 py-1 text-left font-semibold w-32">Course &amp; Year</th>
                                      <th className="border border-slate-300 px-2 py-1 text-left font-semibold">Seat No.</th>
                                      <th className="border border-slate-300 px-2 py-1 text-right font-semibold w-16">Total</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {computed.rows.map((r: any, i: number) => (
                                      <tr key={i}>
                                        <td className="border border-slate-300 px-2 py-1 text-center tabular-nums">{i + 1}</td>
                                        <td className="border border-slate-300 px-2 py-1">{r.room}</td>
                                        <td className="border border-slate-300 px-2 py-1">{r.className || '-'}</td>
                                        <td className="border border-slate-300 px-2 py-1 whitespace-pre-line font-mono">{r.seatRange}</td>
                                        <td className="border border-slate-300 px-2 py-1 text-right tabular-nums">{r.total}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                        </>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void handleSave()} loading={busy} disabled={busy}><Save className="h-4 w-4 mr-2" />Save</Button>
              <Button variant="outline" onClick={() => void downloadOne(draft)} loading={busy} disabled={busy}><Download className="h-4 w-4 mr-2" />Download</Button>
            </div>
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Seating Arrangement Preview (Gate Copy format)" description="Preview updates automatically from the options you select." />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Filter room (preview only)" value={previewRoom} onChange={(e) => setPreviewRoom(e.target.value)} options={[{ value: '', label: 'All rooms' }, ...Array.from(new Set([...baseRows.map((r: any) => r.room).filter(Boolean), ...allRooms.map((rm: any) => rm.roomNumber || rm.name).filter(Boolean)])).sort((a: any, b: any) => String(a).localeCompare(String(b), undefined, { numeric: true })).map((v: any) => ({ value: String(v), label: String(v) }))]} />
            <Select label="Filter class (preview only)" value={previewClass} onChange={(e) => setPreviewClass(e.target.value)} options={[{ value: '', label: 'All classes' }, ...classOptions.map((v) => ({ value: String(v), label: String(v) }))]} />
          </div>
          {previewSections.length === 0 && <EmptyState title="No preview rows" description="Select a student database or seating arrangement, then check department/block/room filters." />}
          <GateCopyFormatPreview
            sections={previewSections}
            instituteName={institutionDisplayName(settings?.institutionName || 'Vidyalankar Polytechnic')}
            instituteCode={settings?.institutionCode || '0568'}
          />
        </CardBody>
      </Card>
    </div>
  );
}
