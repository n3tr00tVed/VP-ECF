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
import type { GateCopyConfig, GateCopyDataRow, GateCopyTableRow, Room } from '@/types';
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
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const [templates, setTemplates] = useState<any[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [datasetOptions, setDatasetOptions] = useState<DatasetOption[]>([]);
  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [arrangement, setArrangement] = useState<any>(null);

  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);

  const [previewSections, setPreviewSections] = useState<Array<{ key: string; department: string; date: string; time: string; term: string; rows: any[] }>>([]);
  const [resolvedCount, setResolvedCount] = useState(0);
  const [previewNote, setPreviewNote] = useState('');

  function updateDraft(patch: Partial<GateCopyConfig>) {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      // If scope changes, clear auto/manual table rows so they regenerate from new scope.
      const scopeKeys: (keyof GateCopyConfig)[] = ['department', 'blocks', 'rooms', 'studentsPerBench', 'studentDatasetTemplateId', 'term'];
      const scopeChanged = scopeKeys.some((k) => k in patch);
      if (scopeChanged && !('dataRows' in patch)) {
        next.dataRows = dataRowsFor(prev).map((r) => ({ ...r, tableRows: [] }));
      }
      return next;
    });
  }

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
    if (!exam) { setArrangement(null); return; }
    try {
      const arr = await getLatestArrangement(exam.id);
      setArrangement(arr ?? null);
    } catch { setArrangement(null); }
  })(); }, [exam?.id]);

  // Preview follows the current draft/options.
  useEffect(() => {
    let active = true;
    void (async () => {
      const base = arrangement ? buildRows(arrangement, {}) : [];
      const rows = await resolveGateCopyRows(draft, base, allRooms);
      const totalResolved = rows.length;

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

      // Auto-fill table rows from resolved data when section has no manual rows yet.
      if (sections.length > 0) {
        let changed = false;
        const nextRows = dataRowsFor(draft).map((dr) => {
          if (dr.tableRows && dr.tableRows.length > 0) return dr;
          const sec = sections.find((s) => s.key === dr.id);
          if (!sec || sec.rows.length === 0) return dr;
          changed = true;
          return {
            ...dr,
            tableRows: sec.rows.map((r: any) => ({
              id: newId(),
              blockNo: r.room || '',
              courseYear: r.className || '',
              seatNo: r.seatRange || '',
              total: String(r.total ?? ''),
            })),
          };
        });
        if (changed) setDraft((prev) => ({ ...prev, dataRows: nextRows }));
      }
    })();
    return () => { active = false; };
  }, [arrangement, draft, allRooms, exam?.name, exam?.date, exam?.startTime, exam?.endTime, exam?.id]);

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
      const hasManual = (cfg.dataRows || []).some((r) => r.tableRows && r.tableRows.length > 0);
      if (!arr && !hasDataset && !hasManual) throw new Error('No saved seating arrangement found for this exam. Select a student database or generate a seating arrangement.');
      const base = arr ? buildRows(arr, {}) : [];
      const rows = (!arr && !hasDataset) ? [] : await resolveGateCopyRows(cfg, base, allRooms);
      if (rows.length === 0 && !hasManual) {
        const parts = [cfg.department, ...(cfg.blocks ?? []), ...(((cfg as any).rooms) ?? [])].filter(Boolean);
        throw new Error(`No students match "${cfg.name || 'Gate Copy'}"${parts.length ? ` (${parts.join(', ')})` : ''}. Check its department, block and room filters.`);
      }
      for (const row of dataRowsFor(cfg)) {
        const time = row.fromTime && row.toTime
          ? `${fmtTime(row.fromTime)} TO ${fmtTime(row.toTime)}`
          : (row.fromTime ? fmtTime(row.fromTime) : row.toTime ? fmtTime(row.toTime) : '');
        const sectionCfg = { ...cfg, date: row.date || cfg.date, fromTime: row.fromTime || cfg.fromTime, toTime: row.toTime || cfg.toTime, courseYear: row.courseYear || cfg.courseYear };
        const computed = rows.length > 0 ? summarizeGateCopyRows(rows as any, {}, row.courseYear || cfg.courseYear, Number(cfg.studentsPerBench ?? 1) as any) : [];
        const manualRows = row.tableRows && row.tableRows.length > 0
          ? row.tableRows.map((tr) => ({ room: tr.blockNo || '', className: tr.courseYear || '', seatRange: tr.seatNo || '', total: tr.total || '' }))
          : (computed.length > 0 ? computed.map((r: any) => ({ room: r.room, className: r.className, seatRange: r.seatRange, total: String(r.total ?? '') })) : null);
        const meta = { exam: { ...exam, name: `${cfg.term || 'WINTER'} - ${ (settings?.defaultAcademicYear || exam?.academicYear || '').match(/(20\d{2})/)?.[1] || '' } EXAMINATION`.trim(), date: sectionCfg.date || exam.date, session: (time || exam.session) as any }, settings: settings!, rows, templateLabel: 'Gate Copy', courseYear: sectionCfg.courseYear, studentsPerBench: cfg.studentsPerBench, seatNoOverride: row.seatNo, totalOverride: row.total, manualRows } as any;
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
  const year = (settings?.defaultAcademicYear || exam?.academicYear || '').match(/(20\d{2})/)?.[1] || '2026';

  return (
    <div>
      <PageHeader
        title="Seating Chart / Gate Copy"
        description="Create gate copy in the same format as the uploaded seating arrangement."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/templates?type=gate_copy"><Button variant="outline" size="sm">Upload format</Button></Link>
            <Link to="/templates?type=student_dataset"><Button variant="outline" size="sm">Upload Student Database</Button></Link>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void downloadCombined()}><Download className="h-4 w-4 mr-2" />Download combined</Button>
            <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="h-4 w-4 mr-2" />Print</Button>
          </div>
        }
      />

      <div className={`mb-4 rounded-md border px-3 py-2 text-sm ${resolvedCount === 0 ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
        {previewNote || 'Configure options to build the gate copy.'}
      </div>

      <div className="grid gap-6 xl:grid-cols-[280px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card>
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
                        <th className="px-2 py-2"></th>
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

          <Card>
            <CardHeader title="Settings / Scope" description="Options used to generate the rows." />
            <CardBody className="space-y-3">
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
              <Select label="Students per bench" value={String(draft.studentsPerBench ?? 1)} onChange={(e) => updateDraft({ studentsPerBench: Number(e.target.value) as 1 | 2 })} options={[{ value: '1', label: '1 student per bench' }, { value: '2', label: '2 students per bench (combined)' }]} />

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

              <div className="flex flex-wrap gap-2 pt-2">
                <Button onClick={() => void handleSave()} loading={busy} disabled={busy}><Save className="h-4 w-4 mr-2" />Save</Button>
                <Button variant="outline" onClick={() => void downloadOne(draft)} loading={busy} disabled={busy}><Download className="h-4 w-4 mr-2" />Download</Button>
              </div>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Gate Copy Format"
              description="This editor follows the uploaded seating-arrangement format. Fill section details; table rows are generated from the selected scope."
              actions={<Button variant="outline" size="sm" onClick={() => updateDraft({ dataRows: [...draftRows, newDataRow()] })}><Plus className="h-4 w-4 mr-1" />Add section</Button>}
            />
            <CardBody>
              <div id="gate-copy-preview" className="form-preview-print rounded border border-slate-300 bg-white p-6 text-slate-900 shadow-sm">
                <div className="text-center">
                  <p className="text-sm font-bold tracking-wide">{institutionDisplayName(settings?.institutionName || 'Vidyalankar Polytechnic')}{settings?.institutionCode ? ` (${settings.institutionCode})` : ''}</p>
                  <p className="mt-1 text-sm font-bold">{draft.term || 'WINTER'} - {year} EXAMINATION</p>
                  <p className="mt-1 text-sm font-bold underline">SEATING ARRANGEMENT</p>
                </div>

                <div className="mt-6 space-y-8">
                  {draftRows.map((row, idx) => {
                    const computed = previewSections.find((s) => s.key === row.id);
                    const autoRows: GateCopyTableRow[] = (computed?.rows || []).map((r: any) => ({
                      id: newId(),
                      blockNo: r.room || '',
                      courseYear: r.className || '',
                      seatNo: r.seatRange || '',
                      total: String(r.total ?? ''),
                    }));
                    const manualRows = row.tableRows && row.tableRows.length > 0 ? row.tableRows : null;
                    const displayRows = manualRows ?? autoRows;

                    const updateRow = (patch: Partial<GateCopyDataRow>) => {
                      const list = [...draftRows];
                      list[idx] = { ...list[idx]!, ...patch };
                      updateDraft({ dataRows: list });
                    };
                    const setTableRows = (next: GateCopyTableRow[]) => updateRow({ tableRows: next });
                    const ensureManual = () => manualRows ?? autoRows.map((r) => ({ ...r, id: newId() }));
                    const updateTableRow = (rowIndex: number, patch: Partial<GateCopyTableRow>) => {
                      const base = ensureManual();
                      base[rowIndex] = { ...base[rowIndex]!, ...patch };
                      setTableRows(base);
                    };
                    const addTableRow = () => setTableRows([...ensureManual(), newTableRow()]);
                    const removeTableRow = (rowIndex: number) => {
                      const base = ensureManual();
                      setTableRows(base.filter((_, i) => i !== rowIndex));
                    };
                    const autoFillRows = () => {
                      if (autoRows.length === 0) { notify.error('No rows to auto-fill', 'Check exam/student source and scope filters.'); return; }
                      setTableRows(autoRows.map((r) => ({ ...r, id: newId() })));
                    };

                    return (
                      <div key={row.id} className="space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-[13px] font-medium">Department: - {draft.department ? departmentFullName(draft.department) : 'All Departments'}</p>
                          <div className="flex items-center gap-2 no-print">
                            <Button variant="outline" size="sm" onClick={autoFillRows}>Auto-fill rows</Button>
                            {draftRows.length > 1 && (
                              <button type="button" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => updateDraft({ dataRows: draftRows.filter((_, i) => i !== idx) })} title="Remove section"><Trash2 className="h-4 w-4" /></button>
                            )}
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-[160px_120px_120px_minmax(0,1fr)] items-end">
                          <label className="block">
                            <span className="mb-1 block text-xs font-medium text-slate-600">Date</span>
                            <input type="date" className="app-input !py-1.5" value={row.date || ''} onChange={(e) => updateRow({ date: e.target.value })} />
                          </label>
                          <label className="block">
                            <span className="mb-1 block text-xs font-medium text-slate-600">From</span>
                            <input type="time" className="app-input !py-1.5" value={row.fromTime || ''} onChange={(e) => updateRow({ fromTime: e.target.value })} />
                          </label>
                          <label className="block">
                            <span className="mb-1 block text-xs font-medium text-slate-600">To</span>
                            <input type="time" className="app-input !py-1.5" value={row.toTime || ''} onChange={(e) => updateRow({ toTime: e.target.value })} />
                          </label>
                          <label className="block">
                            <span className="mb-1 block text-xs font-medium text-slate-600">Course &amp; Year (any / combined)</span>
                            <input className="app-input !py-1.5" value={row.courseYear || ''} onChange={(e) => updateRow({ courseYear: e.target.value, tableRows: [] })} placeholder="e.g. IF3K-A/B" />
                          </label>
                        </div>

                        <div className="text-[12px] text-slate-600">
                          <span className="font-medium">DATE:</span> {formatSlashDate(row.date || exam?.date || '')}
                          <span className="ml-8 font-medium">TIME:</span> {(row.fromTime || row.toTime) ? `${row.fromTime ? fmtTime(row.fromTime) : ''}${row.fromTime && row.toTime ? ' TO ' : ''}${row.toTime ? fmtTime(row.toTime) : ''}` : '—'}
                        </div>

                        <div className="overflow-auto">
                          <table className="w-full border-collapse text-[12px]">
                            <thead>
                              <tr>
                                {['SR.NO.', 'Block No.', 'Course & Year', 'Seat No.', 'Total', ''].map((h) => (
                                  <th key={h} className="border border-slate-800 px-2 py-1 text-center font-bold">{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {displayRows.length === 0 ? (
                                <tr><td colSpan={6} className="border border-slate-800 px-2 py-3 text-center text-slate-500">No rows. Click “Auto-fill rows” or “Add row”.</td></tr>
                              ) : (
                                displayRows.map((r, i) => (
                                  <tr key={manualRows ? r.id : `${row.id}-auto-${i}`}>
                                    <td className="border border-slate-800 px-2 py-1 text-center w-14">{i + 1}</td>
                                    <td className="border border-slate-800 px-1 py-1">
                                      <input className="w-full bg-transparent px-1 py-0.5 outline-none" value={r.blockNo} onChange={(e) => updateTableRow(i, { blockNo: e.target.value })} placeholder="Block" />
                                    </td>
                                    <td className="border border-slate-800 px-1 py-1">
                                      <input className="w-full bg-transparent px-1 py-0.5 outline-none" value={r.courseYear} onChange={(e) => updateTableRow(i, { courseYear: e.target.value })} placeholder="Course & Year" />
                                    </td>
                                    <td className="border border-slate-800 px-1 py-1">
                                      <input className="w-full bg-transparent px-1 py-0.5 outline-none" value={r.seatNo} onChange={(e) => updateTableRow(i, { seatNo: e.target.value })} placeholder="Auto / manual" />
                                    </td>
                                    <td className="border border-slate-800 px-1 py-1 w-20">
                                      <input className="w-full bg-transparent px-1 py-0.5 text-center outline-none" value={r.total} onChange={(e) => updateTableRow(i, { total: e.target.value })} placeholder="Total" />
                                    </td>
                                    <td className="border border-slate-800 px-1 py-1 w-10 text-center no-print">
                                      <button type="button" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => removeTableRow(i)} title="Remove row"><Trash2 className="h-3.5 w-3.5" /></button>
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                        <div className="no-print">
                          <Button variant="outline" size="sm" onClick={addTableRow}><Plus className="h-4 w-4 mr-1" />Add row</Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className="pt-8 text-center text-[11px]">VP EXAM CELL CT-1-SA-W- {year}</p>
              </div>
            </CardBody>
          </Card>

        </div>
      </div>
    </div>
  );
}
