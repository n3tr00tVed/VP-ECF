import { useEffect, useState } from 'react';
import { Plus, Trash2, Download, Save } from 'lucide-react';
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
import { buildCombinedGateCopyDocx, summarizeGateCopyRows } from '@/services/documents/gateCopyDocx';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { newId } from '@/utils/id';
import type { GateCopyConfig } from '@/types';
import { listGateCopyConfigs, saveGateCopyConfig, deleteGateCopyConfig } from '@/services/repositories/gateCopies';
import { listTemplates } from '@/services/repositories/templates';
import { listRooms } from '@/services/repositories/rooms';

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

function makeNewEntry(): any { return { id: newId(), date: '', fromTime: '', toTime: '', seatNo: '', total: '' }; }
function makeNew(userId?: string): GateCopyConfig {
  const now = new Date().toISOString();
  return { id: newId(), name: 'Gate Copy', department: '', term: 'WINTER', studentsPerBench: 1, date: '', fromTime: '', toTime: '', blocks: [], entries: [makeNewEntry()], createdAt: now, updatedAt: now, createdBy: userId };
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
  const [studentDatasets, setStudentDatasets] = useState<any[]>([]);
  const [arrangementInfo, setArrangementInfo] = useState<string>('');
  const [allRooms, setAllRooms] = useState<any[]>([]);
  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);

  async function refresh(selectId?: string) {
    setLoading(true);
    try {
      const list = await listGateCopyConfigs();
      setItems(list);
      const normalize = (x:any) => ({ ...x, entries: (x.entries && x.entries.length>0) ? x.entries : [{ id: newId(), date: x.date||'', fromTime: x.fromTime||'', toTime: x.toTime||'', seatNo:'', total:'' }] });
      const pickRaw = (selectId ? list.find((x) => x.id === selectId) : undefined) ?? list[0];
      if (pickRaw) { const pick = normalize(pickRaw); setSelectedId(pick.id); setDraft(pick); }
      else { const n = makeNew(user?.id); setSelectedId(''); setDraft(n); }
    } catch (e) { notify.error('Failed to load gate copies', toErrorMessage(e)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);
  useEffect(() => { (async () => {
    try {
      const [a,b,rooms,ds] = await Promise.all([listTemplates('gate_copy' as any), listTemplates('seating_chart' as any), listRooms(), listTemplates('student_dataset' as any)]);
      const all = [...a, ...b].filter((t:any)=>t && !t.isProvisional);
      setTemplates(all);
      setAllRooms(rooms as any[]);
      setStudentDatasets((ds as any[]).filter(Boolean));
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
    return source.map((cfg) => {
      let rows = buildRows(arrangement, {});
      if (cfg.department) rows = rows.filter((r) => r.className.toUpperCase().startsWith(cfg.department));
      const selectedBlocks = (cfg.blocks && cfg.blocks.length > 0) ? cfg.blocks : (cfg.block ? [cfg.block] : []);
      if (selectedBlocks.length > 0) rows = rows.filter((r:any) => selectedBlocks.includes(r.block));
      const selectedRooms = ((cfg as any).rooms && (cfg as any).rooms.length > 0) ? (cfg as any).rooms : ((cfg as any).room ? [(cfg as any).room] : []);
      if (selectedRooms.length > 0) rows = rows.filter((r:any) => selectedRooms.includes(r.room) || selectedRooms.includes(r.roomId));
      const time = cfg.fromTime && cfg.toTime ? `${fmtTime(cfg.fromTime)} TO ${fmtTime(cfg.toTime)}` : (cfg.fromTime ? fmtTime(cfg.fromTime) : cfg.toTime ? fmtTime(cfg.toTime) : '');
      const meta = { exam: { ...exam, name: `${cfg.term || 'WINTER'} - ${ (exam.academicYear || settings?.defaultAcademicYear || '').match(/(20\d{2})/)?.[1] || '' } EXAMINATION`.trim(), date: cfg.date || exam.date, session: (time || exam.session) as any }, settings: settings!, rows, templateLabel: 'Gate Copy', courseYear: cfg.courseYear, studentsPerBench: cfg.studentsPerBench } as any;
      return { rows, meta, cfg };
    }).filter((x) => x.rows.length > 0);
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
        description="Save multiple gate copy configs by department and download combined (like Timetable)."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=gate_copy"><Button variant="outline" size="sm">Upload Gate Copy format</Button></Link>
            <Link to="/templates?type=student_dataset"><Button variant="outline" size="sm">Upload Student Database</Button></Link>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void downloadCombined()}><Download className="h-4 w-4 mr-2" />Download combined (all saved)</Button>
          </div>
        }
      />

      {arrangementInfo && (
        <div className={`mb-4 rounded-md border px-3 py-2 text-sm ${arrangementInfo.includes('No saved') ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
          {arrangementInfo} {arrangementInfo.includes('No saved') ? <Link className="underline ml-1" to="/seating-setup">Go to Seating Setup</Link> : null}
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
                            <button className="text-blue-600 hover:underline text-xs" onClick={() => { setSelectedId(it.id); setDraft({ ...it, entries: (it.entries && it.entries.length>0) ? it.entries : [{ id: newId(), date: it.date||'', fromTime: it.fromTime||'', toTime: it.toTime||'', seatNo:'', total:'' }] } as any); }}>Edit</button>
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
              <Select label="Student Database" value={(draft as any).studentDatasetTemplateId || ''} onChange={(e) => updateDraft({ ...( { studentDatasetTemplateId: e.target.value } as any) })} options={[{value:'',label:'Select student database'}, ...studentDatasets.map((t:any)=>({value:t.id,label:t.name || t.sourceFileName || t.id}))]} />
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
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-slate-800">Exam entries (like timetable)</div>
                  <div className="text-xs text-slate-500">Add date/time/course details for this gate copy.</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => updateDraft({ entries: [ ...(draft.entries || []), { id: newId(), date: '', fromTime: '', toTime: '', seatNo: '', total: '' } ] } as any)}><Plus className="h-4 w-4 mr-1" />Add row</Button>
              </div>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Date</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Time (From / To)</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Seat No</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Total</th>
                      <th className="px-3 py-2 w-16"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(draft.entries && draft.entries.length > 0 ? draft.entries : [{ id: 'empty', date: draft.date, fromTime: draft.fromTime, toTime: draft.toTime, seatNo: '', total: '' }]).map((row:any, idx:number) => (
                      <tr key={row.id || idx} className="border-t border-slate-100">
                        <td className="px-2 py-1.5"><input type="date" className="app-input !py-1.5" value={row.date || ''} onChange={(e) => {
                          const entries = [...(draft.entries || [])];
                          entries[idx] = { ...(entries[idx] || { id: newId(), courseCode:'', courseName:'', fromTime:'', toTime:'' }), date: e.target.value };
                          const first = entries[0] || entries[idx];
                          updateDraft({ entries, date: first?.date || draft.date, fromTime: first?.fromTime || draft.fromTime, toTime: first?.toTime || draft.toTime } as any);
                        }} /></td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-2">
                            <input type="time" className="app-input !py-1.5 w-28" value={row.fromTime || ''} onChange={(e) => {
                              const entries = [...(draft.entries || [])];
                              entries[idx] = { ...(entries[idx] || { id: newId(), courseCode:'', courseName:'', date:'' , toTime:'' }), fromTime: e.target.value };
                              const first = entries[0] || entries[idx];
                              updateDraft({ entries, date: first?.date || draft.date, fromTime: first?.fromTime || draft.fromTime, toTime: first?.toTime || draft.toTime } as any);
                            }} />
                            <input type="time" className="app-input !py-1.5 w-28" value={row.toTime || ''} onChange={(e) => {
                              const entries = [...(draft.entries || [])];
                              entries[idx] = { ...(entries[idx] || { id: newId(), courseCode:'', courseName:'', date:'', fromTime:'' }), toTime: e.target.value };
                              const first = entries[0] || entries[idx];
                              updateDraft({ entries, date: first?.date || draft.date, fromTime: first?.fromTime || draft.fromTime, toTime: first?.toTime || draft.toTime } as any);
                            }} />
                          </div>
                        </td>
                        <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={row.seatNo || ''} onChange={(e) => {
                          const entries = [...(draft.entries || [])];
                          entries[idx] = { ...(entries[idx] || { id: newId(), date:'', fromTime:'', toTime:'', total:'' }), seatNo: e.target.value };
                          updateDraft({ entries } as any);
                        }} placeholder="Seat no" /></td>
                        <td className="px-2 py-1.5"><input className="app-input !py-1.5" value={row.total || ''} onChange={(e) => {
                          const entries = [...(draft.entries || [])];
                          entries[idx] = { ...(entries[idx] || { id: newId(), date:'', fromTime:'', toTime:'', seatNo:'' }), total: e.target.value };
                          updateDraft({ entries } as any);
                        }} placeholder="Total" /></td>
                        <td className="px-2 py-1.5 text-right">
                          <button type="button" className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => {
                            const entries = [...(draft.entries || [])];
                            entries.splice(idx,1);
                            const first = entries[0];
                            updateDraft({ entries, date: first?.date || '', fromTime: first?.fromTime || '', toTime: first?.toTime || '' } as any);
                          }}><Trash2 className="h-4 w-4" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
        <CardHeader title="Seating Preview (Gate Copy format)" description={`Preview uses selected format: ${Number(draft.studentsPerBench ?? 1) === 2 ? '2 students/bench (combined ranges)' : '1 student/bench (separate rows)'}`} />
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Department" value={previewDept} onChange={(e) => setPreviewDept(e.target.value)} options={[{value:'',label:'All departments'},{value:'IF',label:'IF'},{value:'CO',label:'CO'},{value:'TE',label:'TE'}]} />
            <Select label="Room" value={previewRoom} onChange={(e) => setPreviewRoom(e.target.value)} options={[{value:'',label:'All rooms'}, ...Array.from(new Set(previewRows.map((r:any)=>r.room).filter(Boolean))).sort().map((v:any)=>({value:v,label:v}))]} />
            <Select label="Class" value={previewClass} onChange={(e) => setPreviewClass(e.target.value)} options={[{value:'',label:'All classes'}, ...Array.from(new Set(previewRows.map((r:any)=>r.className).filter(Boolean))).sort().map((v:any)=>({value:v,label:v}))]} />
          </div>
          {(() => {
            const filtered = previewRows.filter((r:any) => {
              if (previewDept && !String(r.className||'').toUpperCase().startsWith(previewDept)) return false;
              if (previewRoom && r.room !== previewRoom) return false;
              if (previewClass && r.className !== previewClass) return false;
              return true;
            });
            if (previewRows.length === 0) return <EmptyState title="No seating arrangement found" description="Generate/save seating arrangement for this exam first." />;
            const formatted = summarizeGateCopyRows(filtered as any, {}, draft.courseYear, Number(draft.studentsPerBench ?? 1) as any);
            return (
              <div className="overflow-auto rounded-lg border border-slate-200">
                <div className="px-3 py-2 text-xs text-slate-500 border-b bg-slate-50">Showing {formatted.length} row(s) · {filtered.length} students</div>
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Room</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Course &amp; Year</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Seat Range</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-600">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {formatted.map((r:any, i:number) => (
                      <tr key={`${r.room}-${i}`} className="border-t border-slate-100">
                        <td className="px-3 py-2">{r.room}</td>
                        <td className="px-3 py-2">{r.className || '-'}</td>
                        <td className="px-3 py-2 whitespace-pre-line">{r.seatRange}</td>
                        <td className="px-3 py-2">{r.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </CardBody>
      </Card>
    </div>
  );
}
