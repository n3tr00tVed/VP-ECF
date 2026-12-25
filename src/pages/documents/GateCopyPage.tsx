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
  const [previewRows, setPreviewRows] = useState<any[]>([]);
  const [previewDept, setPreviewDept] = useState('');
  const [previewRoom, setPreviewRoom] = useState('');
  const [previewClass, setPreviewClass] = useState('');
  const [templates, setTemplates] = useState<any[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [datasetOptions, setDatasetOptions] = useState<DatasetOption[]>([]);
  const [arrangementInfo, setArrangementInfo] = useState<string>('');
  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);
  const [previewSections, setPreviewSections] = useState<Array<{ key: string; department: string; date: string; time: string; term: string; rows: any[] }>>([]);

  async function refresh(selectId?: string) {
    setLoading(true);
    try {
      const list = await listGateCopyConfigs();
      setItems(list);
      const pickRaw = (selectId ? list.find((x) => x.id === selectId) : undefined) ?? list[0];
      if (pickRaw) { setSelectedId(pickRaw.id); setDraft(pickRaw); }
      else { const n = makeNew(user?.id); setSelectedId(''); setDraft(n); }
    } catch (e) { notify.error('Failed to load gate copies', toErrorMessage(e)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);
  useEffect(() => { (async () => {
    try {
      const [a,b,rooms] = await Promise.all([listActiveTemplates('gate_copy' as any), listActiveTemplates('seating_chart' as any), listRooms()]);
      const all = [...a, ...b].filter((t:any)=>t && !t.isProvisional);
      setTemplates(all);
      setAllRooms(rooms as Room[]);
      setDatasetOptions(await listDatasetOptions());
      if (!templateId && all.length>0) { const def = all.find((t:any)=>t.isDefault) || all[0]; setTemplateId(def.id); }
    } catch {}
  })(); }, []);

  useEffect(() => {
    (async () => {
      if (!exam) { setPreviewRows([]); setArrangementInfo(''); return; }
      try {
        const arrangement = await getLatestArrangement(exam.id);
        if (!arrangement) { setPreviewRows([]); setArrangementInfo('No saved seating arrangement for this exam.'); return; }
        const rows = buildRows(arrangement, {});
        setPreviewRows(rows);
        setArrangementInfo(`Using seating arrangement v${arrangement.version} • ${rows.length} seated students`);
      } catch { setPreviewRows([]); setArrangementInfo('Could not load seating arrangement.'); }
    })();
  }, [exam?.id]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const base = previewRows.filter((r: any) => {
        if (previewDept && !String(r.className || '').toUpperCase().startsWith(previewDept)) return false;
        if (previewRoom && r.room !== previewRoom && r.roomId !== previewRoom) return false;
        if (previewClass && r.className !== previewClass) return false;
        return true;
      });
      const configs = items.length > 0 ? items : [draft];
      const sections: Array<{ key: string; department: string; date: string; time: string; term: string; rows: any[] }> = [];
      for (let idx = 0; idx < configs.length; idx++) {
        const cfg = configs[idx]!;
        let rows = await resolveGateCopyRows(cfg, base, allRooms);
        if (previewClass) rows = rows.filter((r:any) => String(r.className).toUpperCase() === previewClass.toUpperCase());
        if (rows.length === 0) continue;
        for (const dataRow of dataRowsFor(cfg)) {
          const summary = summarizeGateCopyRows(rows as any, {}, dataRow.courseYear || cfg.courseYear, Number(cfg.studentsPerBench ?? 1) as any);
          const time = dataRow.fromTime && dataRow.toTime ? `${fmtTime(dataRow.fromTime)} TO ${fmtTime(dataRow.toTime)}` : (dataRow.fromTime ? fmtTime(dataRow.fromTime) : '');
          sections.push({
            key: dataRow.id || `${cfg.id || `draft-${idx}`}-${dataRow.date}-${dataRow.courseYear}`,
            department: cfg.department || previewDept || 'All Departments',
            date: formatSlashDate(dataRow.date || cfg.date || exam?.date || ''),
            time: time || (exam?.startTime && exam?.endTime ? `${fmtTime(exam.startTime)} TO ${fmtTime(exam.endTime)}` : ''),
            term: cfg.term || 'WINTER',
            rows: summary,
          });
        }
      }
      if (active) setPreviewSections(sections);
    })();
    return () => { active = false; };
  }, [previewRows, previewDept, previewRoom, previewClass, items, draft, allRooms, exam?.date]);

  const classOptions = Array.from(new Set([
    ...previewRows.map((r: any) => r.className).filter(Boolean),
    ...datasetOptions.flatMap((d) => d.students.map((s) => s.className)).filter(Boolean),
  ])).sort();

  function updateDraft(patch: Partial<GateCopyConfig>) { setDraft((prev) => ({ ...prev, ...patch })); }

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
    const arrangement = await getLatestArrangement(exam.id);
    if (!arrangement) throw new Error('No saved seating arrangement found for this exam.');
    const built = [];
    for (const cfg of source) {
      const rows = await resolveGateCopyRows(cfg, buildRows(arrangement, {}), allRooms);
      if (rows.length === 0) {
        const parts = [cfg.department, ...(cfg.blocks ?? []), ...(((cfg as any).rooms) ?? [])].filter(Boolean);
        throw new Error(`No students match "${cfg.name || 'Gate Copy'}"${parts.length ? ` (${parts.join(', ')})` : ''}. Check its department, block and room filters.`);
      }
      for (const row of dataRowsFor(cfg)) {
        const time = row.fromTime && row.toTime ? `${fmtTime(row.fromTime)} TO ${fmtTime(row.toTime)}` : (row.fromTime ? fmtTime(row.fromTime) : row.toTime ? fmtTime(row.toTime) : '');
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
      a.href = url; a.download = `${(cfg.name || 'gate-copy').replace(/[^a-z0-9-_]+/gi,'_')}.docx`; a.click(); URL.revokeObjectURL(url);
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

  return (
    <div>
      <PageHeader
        title="Seating Chart / Gate Copy"
        description="Build seating arrangement sheets in the uploaded Gate Copy format (institute header, department/date/time, SR.NO. · Block No. · Course & Year · Seat No. · Total, exam-cell footer)."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=gate_copy"><Button variant="outline" size="sm">Upload Gate Copy format</Button></Link>
            <Link to="/templates?type=student_dataset"><Button variant="outline" size="sm">Upload Student Database</Button></Link>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void downloadCombined()}><Download className="h-4 w-4 mr-2" />Download combined (all saved)</Button>
            <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="h-4 w-4 mr-2" />Print preview</Button>
          </div>
        }
      />

      {arrangementInfo && (
        <div className={`mb-4 rounded-md border px-3 py-2 text-sm ${arrangementInfo.includes('No saved') ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
          {arrangementInfo}
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Saved Gate Copy Tables" description={loading ? 'Loading...' : `${items.length} saved`} />
          <CardBody className="space-y-2">
            <Button variant="outline" size="sm" onClick={() => { setSelectedId(''); setDraft(makeNew(user?.id)); }}><Plus className="h-4 w-4 mr-2" />New table</Button>
            {items.length === 0 ? <EmptyState title="No saved gate copies" description="Create and save gate copy configs." /> : (
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-2 py-2 text-left font-medium text-slate-600">Name</th>
                      <th className="px-2 py-2 text-left font-medium text-slate-600">Dept</th>
                      <th className="px-2 py-2 text-left font-medium text-slate-600">Date</th>
                      <th className="px-2 py-2 text-left font-medium text-slate-600">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it) => (
                      <tr key={it.id} className={`border-t border-slate-100 ${selectedId === it.id ? 'bg-blue-50' : ''}`}>
                        <td className="px-2 py-2 truncate max-w-[140px]">{it.name || 'Gate Copy'}</td>
                        <td className="px-2 py-2">{it.department || 'All'}</td>
                        <td className="px-2 py-2 whitespace-nowrap">{it.date || '-'}</td>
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
          <CardHeader title="Gate Copy Details" description="Save config, then download combined for all saved configs." />
          <CardBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Select label="Template" value={templateId} onChange={(e) => setTemplateId(e.target.value)} options={[{value:'',label:'Default template'}, ...templates.map((t:any)=>({value:t.id,label:t.name || t.sourceFileName || t.id}))]} />
              <Select label="Student Database" value={(draft as any).studentDatasetTemplateId || ''} onChange={(e) => updateDraft({ ...( { studentDatasetTemplateId: e.target.value } as any) })} options={[{value:'',label:'Seating arrangement (default)'}, ...datasetOptions.map((d)=>({value:d.key,label:d.label}))]} />
              <Input label="Name" value={draft.name} onChange={(e) => updateDraft({ name: e.target.value })} />
              <Select label="Department" value={draft.department} onChange={(e) => updateDraft({ department: e.target.value as any })} options={DEPTS} />
              <Select label="Term" value={draft.term || 'WINTER'} onChange={(e) => updateDraft({ term: e.target.value as any })} options={[{value:'WINTER',label:'Winter'},{value:'SUMMER',label:'Summer'}]} />
              <Select label="Students per bench" value={String(draft.studentsPerBench ?? 1)} onChange={(e) => updateDraft({ studentsPerBench: Number(e.target.value) as 1 | 2 })} options={[{value:'1',label:'1'},{value:'2',label:'2'}]} />
              <div className="relative">
                <label className="mb-1 block text-sm font-medium text-slate-700">Block (where students sit)</label>
                <button type="button" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-left text-sm text-slate-700" onClick={() => setBlockPickerOpen((v)=>!v)}>
                  {(draft.blocks && draft.blocks.length > 0) ? draft.blocks.join(', ') : 'Select blocks'}
                </button>
                {blockPickerOpen && (
                  <div className="absolute z-20 mt-1 w-full max-h-48 overflow-auto rounded-md border border-slate-200 bg-white p-2 shadow-lg space-y-1">
                    {Array.from(new Set(allRooms.map((r:any)=>r.block).filter(Boolean))).sort().map((b:any) => {
                      const checked = (draft.blocks || []).includes(String(b));
                      return (
                        <label key={String(b)} className="flex items-center gap-2 text-sm text-slate-700">
                          <input type="checkbox" checked={checked} onChange={(e) => {
                            const cur = new Set(draft.blocks || []);
                            if (e.target.checked) cur.add(String(b)); else cur.delete(String(b));
                            updateDraft({ blocks: Array.from(cur) } as any);
                          }} />
                          <span>{String(b)}</span>
                        </label>
                      );
                    })}
                    {allRooms.length === 0 && <div className="text-xs text-slate-500">No blocks found</div>}
                  </div>
                )}
              </div>
              <div className="relative">
                <label className="mb-1 block text-sm font-medium text-slate-700">Rooms</label>
                <button type="button" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-left text-sm text-slate-700" onClick={() => setRoomPickerOpen((v)=>!v)}>
                  {((draft as any).rooms && (draft as any).rooms.length > 0) ? (draft as any).rooms.join(', ') : 'Select rooms'}
                </button>
                {roomPickerOpen && (
                  <div className="absolute z-20 mt-1 w-full max-h-48 overflow-auto rounded-md border border-slate-200 bg-white p-2 shadow-lg space-y-1">
                    {allRooms
                      .filter((rm:any) => {
                        const selectedBlocks = (draft.blocks && draft.blocks.length > 0) ? draft.blocks : [];
                        return selectedBlocks.length === 0 || selectedBlocks.includes(rm.block);
                      })
                      .sort((a:any,b:any)=>String(a.roomNumber||a.name).localeCompare(String(b.roomNumber||b.name)))
                      .map((rm:any) => {
                        const name = rm.roomNumber || rm.name || rm.id;
                        const checked = (((draft as any).rooms) || []).includes(name);
                        return (
                          <label key={rm.id} className="flex items-center gap-2 text-sm text-slate-700">
                            <input type="checkbox" checked={checked} onChange={(e) => {
                              const cur = new Set(((draft as any).rooms) || []);
                              if (e.target.checked) cur.add(name); else cur.delete(name);
                              updateDraft({ ...( { rooms: Array.from(cur) } as any) });
                            }} />
                            <span>{rm.block ? `${rm.block} - ` : ''}{name}</span>
                          </label>
                        );
                      })}
                    {allRooms.length === 0 && <div className="text-xs text-slate-500">No rooms found</div>}
                  </div>
                )}
              </div>
              {Number(draft.studentsPerBench ?? 1) === 2 && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Course & Year (combined)</label>
                  <input list="gatecopy-course-year-options" className="app-input" value={draft.courseYear || ''} onChange={(e) => updateDraft({ courseYear: e.target.value })} placeholder="e.g. IF3K-A/B" />
                  <datalist id="gatecopy-course-year-options">
                    {Array.from(new Set(previewRows.map((r:any)=>r.className).filter(Boolean))).sort().map((v:any)=> <option key={String(v)} value={String(v)} />)}
                    {(() => {
                      const names = Array.from(new Set(previewRows.map((r:any)=>r.className).filter(Boolean))).sort();
                      const out: any[] = [];
                      for (let i=0;i<names.length;i++) for (let j=i+1;j<names.length;j++) { const a=String(names[i]); const b=String(names[j]); const ma=a.match(/^(.*?)([A-Z])$/i); const mb=b.match(/^(.*?)([A-Z])$/i); if (ma&&mb&&ma[1]===mb[1]) out.push(`${ma[1]}${ma[2].toUpperCase()}/${mb[2].toUpperCase()}`); }
                      return Array.from(new Set(out)).map((v)=> <option key={v} value={v} />);
                    })()}
                  </datalist>
                </div>
              )}
              <Input label="Date" type="date" value={draft.date} onChange={(e) => updateDraft({ date: e.target.value })} />
              <Input label="From" type="time" value={draft.fromTime} onChange={(e) => updateDraft({ fromTime: e.target.value })} />
              <Input label="To" type="time" value={draft.toTime} onChange={(e) => updateDraft({ toTime: e.target.value })} />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-slate-800">Gate Copy Data Rows</div>
                  <div className="text-xs text-slate-500">Each row becomes a section in the generated seating arrangement. Set Course &amp; Year to any class or combination (e.g. IF3K-A/B, CO5I-A/CO5I-B) to stack roll ranges with &ldquo;,&amp;&rdquo;.</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => updateDraft({ dataRows: [...dataRowsFor(draft), newDataRow()] })}><Plus className="h-4 w-4 mr-1" />Add row</Button>
              </div>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Date</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">From</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">To</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Course &amp; Year (combined)</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Seat No.</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Total</th>
                      <th className="px-3 py-2 w-12"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {dataRowsFor(draft).map((row, idx) => {
                      const computed = previewSections.find((s) => s.key === row.id);
                      const updateRow = (patch: Partial<GateCopyDataRow>) => {
                        const list = dataRowsFor(draft);
                        list[idx] = { ...list[idx]!, ...patch };
                        updateDraft({ dataRows: list });
                      };
                      return (
                        <>
                        <tr key={row.id} className="border-t border-slate-100">
                          <td className="px-2 py-1.5"><input type="date" className="app-input !py-1.5" value={row.date || ''} onChange={(e) => updateRow({ date: e.target.value })} /></td>
                          <td className="px-2 py-1.5"><input type="time" className="app-input !py-1.5 w-28" value={row.fromTime || ''} onChange={(e) => updateRow({ fromTime: e.target.value })} /></td>
                          <td className="px-2 py-1.5"><input type="time" className="app-input !py-1.5 w-28" value={row.toTime || ''} onChange={(e) => updateRow({ toTime: e.target.value })} /></td>
                          <td className="px-2 py-1.5">
                            <input list="gatecopy-row-course-year" className="app-input !py-1.5" value={row.courseYear || ''} onChange={(e) => updateRow({ courseYear: e.target.value })} placeholder="e.g. IF3K-A/B" />
                          </td>
                          <td className="px-2 py-1.5"><input className="app-input !py-1.5 w-36" value={row.seatNo || ''} onChange={(e) => updateRow({ seatNo: e.target.value })} placeholder="Auto" /></td>
                          <td className="px-2 py-1.5"><input className="app-input !py-1.5 w-20" value={row.total || ''} onChange={(e) => updateRow({ total: e.target.value })} placeholder="Auto" /></td>
                          <td className="px-2 py-1.5 text-right">
                            {dataRowsFor(draft).length > 1 && (
                              <button type="button" className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => updateDraft({ dataRows: dataRowsFor(draft).filter((_, i) => i !== idx) })}><Trash2 className="h-4 w-4" /></button>
                            )}
                          </td>
                        </tr>
                        {computed && computed.rows.length > 0 && (
                          <tr key={`${row.id}-detail`} className="border-t border-slate-100 bg-slate-50/60">
                            <td colSpan={7} className="px-3 py-2">
                              <div className="text-xs font-medium text-slate-600 mb-1">Seat numbers (auto-aligned)</div>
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
                <datalist id="gatecopy-row-course-year">
                  {(() => {
                    const names = Array.from(new Set([
                      ...previewRows.map((r:any) => r.className).filter(Boolean),
                      ...datasetOptions.flatMap((d) => d.students.map((s) => s.className)).filter(Boolean),
                    ].map(String))).sort();
                    const combine = (arr: string[]) => {
                      if (arr.length <= 1) return arr[0] || '';
                      let prefix = arr[0]!;
                      for (let i = 1; i < arr.length; i++) {
                        const n = arr[i]!;
                        let k = 0; while (k < prefix.length && k < n.length && prefix[k] === n[k]) k++;
                        prefix = prefix.slice(0, k);
                      }
                      const cut = Math.max(prefix.lastIndexOf('-'), prefix.lastIndexOf(' '), prefix.lastIndexOf('_'));
                      const safe = cut >= 0 ? prefix.slice(0, cut + 1) : prefix;
                      const suffixes = arr.map((n) => n.slice(safe.length)).filter(Boolean);
                      return safe && suffixes.length === arr.length ? `${safe}${suffixes.join('/')}` : arr.join('/');
                    };
                    const out = new Set<string>(names);
                    // suggest combined form for all names, and for groups sharing a prefix
                    if (names.length > 1) out.add(combine(names));
                    const groups = new Map<string, string[]>();
                    for (const n of names) {
                      const key = (n.match(/^([A-Za-z]+\d+[A-Za-z]*)/)?.[1] || n.slice(0, 3)).toUpperCase();
                      const arr = groups.get(key) || []; arr.push(n); groups.set(key, arr);
                    }
                    for (const g of groups.values()) {
                      if (g.length > 1) out.add(combine(g));
                      for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) out.add(combine([g[i]!, g[j]!]));
                    }
                    return Array.from(out).sort().map((v) => <option key={v} value={v} />);
                  })()}
                </datalist>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void handleSave()} loading={busy} disabled={busy}><Save className="h-4 w-4 mr-2" />Save</Button>
              <Button variant="outline" onClick={() => void downloadOne(draft)} loading={busy} disabled={busy}><Download className="h-4 w-4 mr-2" />Download</Button>
              <Button variant="outline" onClick={() => void downloadCombined()} loading={busy} disabled={busy}><Download className="h-4 w-4 mr-2" />Download combined (all saved)</Button>
            </div>
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Seating Arrangement Preview (Gate Copy format)" description="Live preview in the exact uploaded format: institute header, department/date/time, SR.NO. · Block No. · Course & Year · Seat No. · Total, and exam-cell footer." />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Department" value={previewDept} onChange={(e) => setPreviewDept(e.target.value)} options={[{value:'',label:'All departments'},{value:'IF',label:'IF'},{value:'CO',label:'CO'},{value:'TE',label:'TE'}]} />
            <Select label="Room" value={previewRoom} onChange={(e) => setPreviewRoom(e.target.value)} options={[{value:'',label:'All rooms'}, ...Array.from(new Set(previewRows.map((r:any)=>r.room).filter(Boolean))).sort().map((v:any)=>({value:v,label:v}))]} />
            <Select label="Class" value={previewClass} onChange={(e) => setPreviewClass(e.target.value)} options={[{value:'',label:'All classes'}, ...classOptions.map((v)=>({value:String(v),label:String(v)}))]} />
          </div>
          {previewRows.length === 0 && <EmptyState title="No seating arrangement found" description="Generate/save seating arrangement for this exam first." />}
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
