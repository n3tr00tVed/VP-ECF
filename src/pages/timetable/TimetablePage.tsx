import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Download, Save } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Alert, EmptyState } from '@/components/ui/Feedback';
import { useAuthStore } from '@/stores/useAuthStore';
import { notify } from '@/stores/useUIStore';
import { toErrorMessage } from '@/utils/errors';
import { newId } from '@/utils/id';
import type { Timetable, TimetableEntry } from '@/types';
import { listTimetables, saveTimetable, deleteTimetable, makeEmptyRow } from '@/services/repositories/timetables';
import { downloadTimetableDocx, downloadCombinedTimetablesDocx, downloadTimetablePdf, downloadCombinedTimetablesPdf } from '@/services/documents/timetableDocument';
import { getCourseOptions } from '@/services/timetable/courses';
import { parseTimetableFile } from '@/services/timetable/import';

const DEPARTMENTS = ['IF', 'CO', 'TE'].map((d) => ({ value: d, label: d }));
const SEMESTERS = [1, 2, 3, 4, 5, 6].map((s) => ({ value: String(s), label: `Semester ${s}` }));

function termTypeForSemester(semester: number): 'odd' | 'even' {
  return semester % 2 === 0 ? 'even' : 'odd';
}

function parseTimeRange(value: string): { start: string; end: string } {
  const parts = (value || '').split(/\s*(?:-|to|–)\s*/i).map((p) => p.trim()).filter(Boolean);
  const to24 = (t: string) => {
    if (!t) return '';
    const m = t.match(/^(\d{1,2}):(\d{2})(?:\s*([AP]M))?$/i);
    if (!m) return '';
    let hh = Number(m[1]);
    const mm = m[2];
    const ap = m[3]?.toUpperCase();
    if (ap === 'PM' && hh < 12) hh += 12;
    if (ap === 'AM' && hh === 12) hh = 0;
    return `${String(hh).padStart(2, '0')}:${mm}`;
  };
  return { start: to24(parts[0] ?? '') || (parts[0] ?? ''), end: to24(parts[1] ?? '') || (parts[1] ?? '') };
}

function formatTime12(value: string): string {
  const m = (value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return value || '';
  let hh = Number(m[1]);
  const mm = m[2];
  const ap = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${hh}:${mm} ${ap}`;
}

function makeTimeRange(start: string, end: string): string {
  const s = formatTime12(start);
  const e = formatTime12(end);
  if (s && e) return `${s} - ${e}`;
  return s || e || '';
}

const TIME_OPTIONS: string[] = (() => {
  const out: string[] = [];
  for (let h = 7; h <= 18; h++) {
    for (const m of [0, 30]) {
      const hh = String(h).padStart(2, '0');
      const mm = String(m).padStart(2, '0');
      out.push(`${hh}:${mm}`);
    }
  }
  return out;
})();

function defaultClassLabel(dept: string, semester: number) {
  const cls = `${dept}${semester}K`;
  if (semester === 3 || semester === 4) return `Class: ${cls} -D2Y- A/B/C/D`;
  return `Class: ${cls} - A/B/C`;
}

function makeNew(dept = 'IF', semester = 1): Timetable {
  const now = new Date().toISOString();
  return {
    id: newId(),
    title: `Timetable for Class Test-1 (Odd Semester 2026-27)`,
    department: dept,
    semester,
    division: 'A',
    classLabel: defaultClassLabel(dept, semester),
    termType: termTypeForSemester(semester),
    rows: [makeEmptyRow(), makeEmptyRow(), makeEmptyRow()],
    createdAt: now,
    updatedAt: now,
  };
}

export function TimetablePage() {
  const user = useAuthStore((s) => s.user);
  const [items, setItems] = useState<Timetable[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [formatTitle, setFormatTitle] = useState<string>('Timetable for Class Test-1 (Odd Semester 2026-27)');
  const [draft, setDraft] = useState<Timetable>(makeNew());
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh(selectId?: string) {
    setLoading(true);
    try {
      const list = await listTimetables();
      setItems(list);
      const target = selectId ?? selectedId;
      if (target && list.some((i) => i.id === target)) {
        setSelectedId(target);
        setDraft(list.find((i) => i.id === target)!);
      } else if (list[0]) {
        setSelectedId(list[0].id);
        setDraft(list[0]);
      }
    } catch (e) {
      setError(toErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  function applyTermToTitle(title: string, term: 'odd' | 'even') {
    if (/even semester/i.test(title)) return title.replace(/even semester/ig, term === 'even' ? 'Even Semester' : 'Odd Semester');
    if (/odd semester/i.test(title)) return title.replace(/odd semester/ig, term === 'even' ? 'Even Semester' : 'Odd Semester');
    return title;
  }

  function updateDraft(patch: Partial<Timetable>) {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      if (patch.department !== undefined || patch.semester !== undefined) {
        const dept = patch.department ?? prev.department;
        const sem = patch.semester ?? prev.semester;
        next.termType = termTypeForSemester(sem);
        // prefer class label from uploaded/saved timetable for this department+semester (format)
        const fromFormat = items.find((t) => t.department === dept && t.semester === sem && t.classLabel)?.classLabel;
        const auto = fromFormat || defaultClassLabel(dept, sem);
        const prevAuto = defaultClassLabel(prev.department, prev.semester);
        const prevFormat = items.find((t) => t.department === prev.department && t.semester === prev.semester && t.classLabel)?.classLabel;
        if (!prev.classLabel || prev.classLabel === prevAuto || prev.classLabel === prevFormat) next.classLabel = auto;
        const baseTitle = formatTitle || prev.title;
        next.title = applyTermToTitle(baseTitle, next.termType);
      }
      return next;
    });
  }

  function updateRow(id: string, patch: Partial<TimetableEntry>) {
    setDraft((prev) => ({ ...prev, rows: prev.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  }

  function validateRows(rows: TimetableEntry[]) {
    if (rows.length === 0) return 'Add at least one timetable row.';
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (!r.date?.trim() || !r.time?.trim() || !r.courseCode?.trim() || !r.courseName?.trim()) {
        return `Row ${i + 1}: Date, Time, Course Code and Course Name are all required.`;
      }
    }
    return null;
  }

  async function handleSave() {
    const validationError = validateRows(draft.rows);
    if (validationError) { setError(validationError); notify.error('Timetable incomplete', validationError); return; }
    setBusy(true); setError(null);
    try {
      const saved = await saveTimetable({ ...draft, createdBy: user?.id });
      notify.success('Timetable saved', `${saved.title} saved.`);
      await refresh(saved.id);
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function handleDelete() {
    if (!draft.id) return;
    setBusy(true); setError(null);
    try {
      await deleteTimetable(draft.id);
      notify.success('Timetable deleted');
      const remaining = items.filter((i) => i.id !== draft.id);
      setItems(remaining);
      if (remaining[0]) { setSelectedId(remaining[0].id); setDraft(remaining[0]); }
      else { const n = makeNew(); setSelectedId(''); setDraft(n); }
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function handleDuplicate() {
    setBusy(true); setError(null);
    try {
      const copy = await saveTimetable({
        ...draft,
        id: undefined,
        title: `${draft.title} (Copy)`,
        rows: draft.rows.map((r) => ({ ...r, id: newId() })),
        createdBy: user?.id,
      });
      notify.success('Timetable duplicated', copy.title);
      await refresh(copy.id);
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  function oppositeSemester(sem: number) {
    const map: Record<number, number> = { 1: 2, 2: 1, 3: 4, 4: 3, 5: 6, 6: 5 };
    return map[sem] ?? sem;
  }

  async function handleCreateOppositeCopy() {
    setBusy(true); setError(null);
    try {
      const sem = oppositeSemester(draft.semester);
      const term = termTypeForSemester(sem);
      const baseTitle = applyTermToTitle(draft.title || formatTitle, term);
      const fromFormat = items.find((t) => t.department === draft.department && t.semester === sem && t.classLabel)?.classLabel;
      const copy = await saveTimetable({
        ...draft,
        id: undefined,
        semester: sem,
        termType: term,
        title: baseTitle,
        classLabel: fromFormat || defaultClassLabel(draft.department, sem),
        rows: draft.rows.map((r) => ({ ...r, id: newId() })),
        createdBy: user?.id,
      });
      notify.success('Opposite semester timetable created', copy.title);
      await refresh(copy.id);
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function handleDownload(kind: 'docx' | 'pdf') {
    try {
      if (kind === 'pdf') await downloadTimetablePdf(draft);
      else await downloadTimetableDocx(draft);
    } catch (e) { setError(toErrorMessage(e)); }
  }



  const classOptions = useMemo(() => {
    const dept = draft.department || 'IF';
    return [1, 2, 3, 4, 5, 6].map((s) => ({ value: `${dept}${s}K`, label: `${dept}${s}K` }));
  }, [draft.department]);

  const classLabelOptions = useMemo(() => {
    const dept = draft.department || 'IF';
    const labels = [1, 2, 3, 4, 5, 6].map((s) => defaultClassLabel(dept, s));
    // include labels extracted from saved/uploaded timetables for this department
    for (const t of items) {
      if (t.department === dept && t.classLabel && !labels.includes(t.classLabel)) labels.push(t.classLabel);
    }
    if (draft.classLabel && !labels.includes(draft.classLabel)) labels.push(draft.classLabel);
    return labels.map((l) => ({ value: l, label: l.replace(/^Class:\s*/i, '') }));
  }, [draft.department, draft.classLabel, items]);


  async function handleUploadFormat(files: File[]) {
    if (files.length === 0) return;
    setBusy(true); setError(null);
    try {
      let total = 0;
      let lastId: string | undefined;
      for (const file of files) {
        const parsed = await parseTimetableFile(file);
        if (parsed[0]?.title) {
          setFormatTitle(parsed[0].title);
          setDraft((prev) => ({
            ...prev,
            title: applyTermToTitle(parsed[0]!.title, termTypeForSemester(prev.semester)),
            termType: termTypeForSemester(prev.semester),
          }));
        }
        for (const t of parsed) {
          const saved = await saveTimetable({ ...t, createdBy: user?.id });
          lastId = saved.id;
          total++;
        }
      }
      notify.success('Timetable format uploaded', `${total} timetable(s) imported from ${files.length} file(s).`);
      await refresh(lastId);
    } catch (e) { setError(toErrorMessage(e)); }
    finally { setBusy(false); }
  }
  const selectedClass = `${draft.department}${draft.semester}K`;
  const courseOptions = useMemo(() => getCourseOptions(draft.department, draft.semester), [draft.department, draft.semester]);

  return (
    <div className="space-y-6 [&_button.rounded-xl:not(:disabled)]:!bg-[#007C39] [&_button.rounded-xl:not(:disabled)]:!text-white [&_button.rounded-xl:not(:disabled)]:!border-[#007C39] [&_button.rounded-xl:not(:disabled)]:!shadow-none [&_button.rounded-xl:not(:disabled):hover]:!bg-[#00652e] [&_button.rounded-xl:disabled]:!bg-[#007C39]/40 [&_button.rounded-xl:disabled]:!text-white [&_label.inline-flex]:!bg-[#007C39] [&_label.inline-flex]:!text-white [&_label.inline-flex]:!border-[#007C39] [&_label.inline-flex:hover]:!bg-[#00652e]">
      <PageHeader
        title="Timetable"
        description="Upload department timetable formats, edit timetables, and download/print for all departments."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => {
              const list = (items.length ? items : [draft]).slice().sort((a,b)=>a.department.localeCompare(b.department) || a.semester-b.semester || a.division.localeCompare(b.division));
              void downloadCombinedTimetablesDocx(list, 'all-departments-timetables.docx');
            }} disabled={busy || (items.length === 0 && !draft.title)}>
              <Download className="h-4 w-4 mr-2" /> Combined DOCX
            </Button>
            <Button variant="secondary" onClick={() => {
              const list = (items.length ? items : [draft]).slice().sort((a,b)=>a.department.localeCompare(b.department) || a.semester-b.semester);
              void downloadCombinedTimetablesPdf(list, 'all-departments-timetables.pdf');
            }} disabled={busy || (items.length === 0 && !draft.title)}>
              <Download className="h-4 w-4 mr-2" /> Combined PDF
            </Button>
            <Button variant="secondary" onClick={() => {
              const list = (items.length ? items : [draft]).slice().sort((a,b)=>a.department.localeCompare(b.department) || a.semester-b.semester);
              void downloadCombinedTimetablesPdf(list, 'all-departments-timetables.pdf');
            }} disabled={busy || (items.length === 0 && !draft.title)}>
              <Download className="h-4 w-4 mr-2" /> Print all departments
            </Button>
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
              Upload timetable format
              <input type="file" accept=".docx" multiple className="hidden" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.currentTarget.value=''; if (files.length) void handleUploadFormat(files); }} />
            </label>
            <Button variant="secondary" onClick={() => void handleDuplicate()} disabled={busy}>
              Duplicate
            </Button>
            <Button variant="secondary" onClick={() => void handleCreateOppositeCopy()} disabled={busy}>
              Create opposite sem copy
            </Button>
            <Button variant="secondary" onClick={() => { const n = makeNew(draft.department, draft.semester); setSelectedId(''); setDraft(n); }}>
              <Plus className="h-4 w-4 mr-2" /> New timetable
            </Button>
            <Button onClick={() => void handleSave()} disabled={busy}><Save className="h-4 w-4 mr-2" />Save</Button>
          </div>
        }
      />

      {error && <Alert tone="error" title="Timetable error">{error}</Alert>}

      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Saved timetables" description={loading ? 'Loading...' : `${items.length} timetable(s)`} />
          <CardBody className="space-y-2">
            {items.length === 0 ? <EmptyState title="No timetables yet" description="Upload or create a timetable for a department and semester." /> : (
              <div className="space-y-2 max-h-[60vh] overflow-auto">
                {items.map((t) => (
                  <button key={t.id} type="button" onClick={() => { setSelectedId(t.id); setDraft(t); }}
                    className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${selectedId === t.id ? 'border-primary-300 bg-primary-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                    <div className="font-medium text-slate-900">{t.title}</div>
                    <div className="text-xs text-slate-500">{t.department} · Sem {t.semester} · {t.termType}</div>
                  </button>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Timetable details"
            description="Set department and semester, then fill the table."
            actions={<div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => void handleDownload('docx')}><Download className="h-4 w-4 mr-1" />DOCX</Button>
              <Button variant="secondary" size="sm" onClick={() => void handleDownload('pdf')}><Download className="h-4 w-4 mr-1" />PDF</Button>
              {items.some((i) => i.id === draft.id) && <Button variant="danger" size="sm" onClick={() => void handleDelete()} disabled={busy}><Trash2 className="h-4 w-4 mr-1" />Delete</Button>}
            </div>}
          />
          <CardBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Select label="Department" value={draft.department} onChange={(e) => updateDraft({ department: e.target.value })} options={DEPARTMENTS} />
              <Select label="Semester" value={String(draft.semester)} onChange={(e) => updateDraft({ semester: Number(e.target.value) })} options={SEMESTERS} />
              <Select label="Class" value={selectedClass} onChange={(e) => {
                const v = e.target.value;
                const sem = Number(v.replace(/\D/g, '')) || draft.semester;
                updateDraft({ semester: sem, classLabel: defaultClassLabel(draft.department, sem) });
              }} options={classOptions} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Title" value={draft.title} onChange={(e) => updateDraft({ title: e.target.value })} />
              <Select label="Class label (shown on timetable)" value={draft.classLabel} onChange={(e) => updateDraft({ classLabel: e.target.value })} options={classLabelOptions} />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className={`rounded-full px-3 py-1 font-medium ${draft.termType === 'even' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                {draft.termType.toUpperCase()} SEMESTER
              </span>
              <span className="text-slate-500">Class: {draft.department}{draft.semester}K · ({draft.termType === 'even' ? 'Even' : 'Odd'})</span>
            </div>

            <div className="overflow-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">Date</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">
                      <div>Time</div>
                      <div className="mt-1 flex gap-2 text-[11px] font-normal text-slate-500"><span className="w-28">From</span><span className="w-28">To</span></div>
                    </th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">Course Code</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">Course Name</th>
                    <th className="px-3 py-2 w-16"></th>
                  </tr>
                </thead>
                <tbody>
                  {draft.rows.map((row) => {
                    const tr = parseTimeRange(row.time);
                    const dateValue = /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : (() => {
                      const m = row.date.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
                      return m ? `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}` : '';
                    })();
                    return (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="px-2 py-1.5">
                        <input type="date" className="app-input !py-1.5" value={dateValue} onChange={(e) => updateRow(row.id, { date: e.target.value })} />
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-2">
                          <select className="app-input !py-1.5 w-28" value={tr.start.match(/^\d{2}:\d{2}$/) ? tr.start : ''} onChange={(e) => updateRow(row.id, { time: makeTimeRange(e.target.value, tr.end.match(/^\d{2}:\d{2}$/) ? tr.end : '') })}>
                            <option value="">From</option>
                            {tr.start && !TIME_OPTIONS.includes(tr.start) && <option value={tr.start}>{formatTime12(tr.start)}</option>}
                            {TIME_OPTIONS.map((t) => <option key={t} value={t}>{formatTime12(t)}</option>)}
                          </select>
                          <select className="app-input !py-1.5 w-28" value={tr.end.match(/^\d{2}:\d{2}$/) ? tr.end : ''} onChange={(e) => updateRow(row.id, { time: makeTimeRange(tr.start.match(/^\d{2}:\d{2}$/) ? tr.start : '', e.target.value) })}>
                            <option value="">To</option>
                            {tr.end && !TIME_OPTIONS.includes(tr.end) && <option value={tr.end}>{formatTime12(tr.end)}</option>}
                            {TIME_OPTIONS.map((t) => <option key={t} value={t}>{formatTime12(t)}</option>)}
                          </select>
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        {courseOptions.length > 0 ? (
                          <select className="app-input !py-1.5" value={row.courseCode} onChange={(e) => {
                            const code = e.target.value;
                            const match = courseOptions.find((c) => c.code === code);
                            updateRow(row.id, { courseCode: code, courseName: match?.name ?? row.courseName });
                          }}>
                            <option value="">Select code</option>
                            {row.courseCode && !courseOptions.some((c) => c.code === row.courseCode) && <option value={row.courseCode}>{row.courseCode}</option>}
                            {courseOptions.filter((c)=>c.code).map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
                          </select>
                        ) : (
                          <input className="app-input !py-1.5" value={row.courseCode} onChange={(e) => updateRow(row.id, { courseCode: e.target.value })} placeholder="Code" />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {courseOptions.length > 0 ? (
                          <select className="app-input !py-1.5" value={row.courseName} onChange={(e) => {
                            const name = e.target.value;
                            const match = courseOptions.find((c) => c.name === name);
                            updateRow(row.id, { courseName: name, courseCode: match ? match.code : row.courseCode });
                          }}>
                            <option value="">Select course</option>
                            {row.courseName && !courseOptions.some((c) => c.name === row.courseName) && <option value={row.courseName}>{row.courseName}</option>}
                            {courseOptions.map((c) => <option key={c.code + c.name} value={c.name}>{c.name}</option>)}
                          </select>
                        ) : (
                          <input className="app-input !py-1.5" value={row.courseName} onChange={(e) => updateRow(row.id, { courseName: e.target.value })} placeholder="Course name" />
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <button type="button" className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setDraft((p) => ({ ...p, rows: p.rows.filter((r) => r.id !== row.id) }))}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Button variant="secondary" onClick={() => setDraft((p) => ({ ...p, rows: [...p.rows, makeEmptyRow()] }))}>
              <Plus className="h-4 w-4 mr-2" /> Add row
            </Button>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
