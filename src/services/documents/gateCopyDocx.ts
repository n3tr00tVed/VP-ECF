import PizZip from 'pizzip';
import type { FieldMeta, RowContext } from './context';
import { naturalCompare } from './context';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { getRoomsByIds } from '@/services/repositories/rooms';
import { resolveTemplate } from '@/services/repositories/templates';

type Group = { department: string; date: string; time: string; term: string; courseYear?: string; studentsPerBench?: number; seatNoOverride?: string; totalOverride?: string; manualRows?: Array<{ room: string; className: string; seatRange: string; total: string }>; rows: RowContext[] };

export const DEPARTMENT_NAMES: Record<string, string> = {
  IF: 'Information Technology',
  CO: 'Computer Engineering',
  TE: 'Electronics & Telecommunication Engineering',
};

export function departmentFullName(code: string): string {
  return DEPARTMENT_NAMES[code.toUpperCase()] || code;
}

function formatSlashDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return iso || '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function groupRows(rows: RowContext[], meta: FieldMeta): Group[] {
  const map = new Map<string, Group>();
  const date = formatSlashDate(meta.exam.date);
  const session = String(meta.exam.session || '');
  const time = session === 'morning'
    ? '09:30 AM TO 12:30 PM'
    : session === 'afternoon'
      ? '02:00 PM TO 05:00 PM'
      : session || '';
  for (const row of rows) {
    const dept = row.className?.match(/^([A-Za-z]+)/)?.[1]?.toUpperCase() || (meta.exam as any).department || '—';
    const term = /SUMMER/i.test(String(meta.exam.name || '')) ? 'SUMMER' : 'WINTER';
    const courseYear = (meta as any).courseYear as string | undefined;
    const studentsPerBench = (meta as any).studentsPerBench as number | undefined;
    const seatNoOverride = (meta as any).seatNoOverride as string | undefined;
    const totalOverride = (meta as any).totalOverride as string | undefined;
    const manualRows = (meta as any).manualRows as Group['manualRows'];
    const key = `${dept}__${date}__${time}__${term}__${courseYear || ''}__${studentsPerBench || ''}__${manualRows ? 'manual' : ''}`;
    let g = map.get(key);
    if (!g) { g = { department: departmentFullName(dept), date, time, term, courseYear, studentsPerBench, seatNoOverride, totalOverride, manualRows, rows: [] }; map.set(key, g); }
    g.rows.push(row);
  }
  return [...map.values()];
}

export function summarizeGateCopyRows(rows: RowContext[], seatsPerBenchByRoom: Record<string, number>, courseYearOverride?: string, forceSeatsPerBench?: number) {
  // group by room+class first
  const byRoomClass = new Map<string, { room: string; roomId: string; className: string; rolls: string[]; benches: Set<number>; min: string; max: string }>();
  for (const r of rows) {
    const key = `${r.room}__${r.className}`;
    const roll = r.registerNumber || String(r.seat);
    let g = byRoomClass.get(key);
    if (!g) { g = { room: r.room, roomId: r.roomId, className: r.className, rolls: [], benches: new Set<number>(), min: roll, max: roll }; byRoomClass.set(key, g); }
    g.rolls.push(roll);
    g.benches.add(r.bench);
    if (naturalCompare(roll, g.min) < 0) g.min = roll;
    if (naturalCompare(roll, g.max) > 0) g.max = roll;
  }

  // then combine classes that share the same room into one row (stacked lines)
  const byRoom = new Map<string, { room: string; roomId: string; entries: Array<{ className: string; seatRange: string; total: number }> }>();
  for (const g of byRoomClass.values()) {
    const seatsPerBench = seatsPerBenchByRoom[g.roomId] ?? Math.max(1, Math.ceil(g.rolls.length / Math.max(1, g.benches.size)));
    const entry = { className: g.className, seatRange: g.min === g.max ? g.min : `${g.min} to ${g.max}`, total: g.benches.size * seatsPerBench };
    const roomKey = g.room;
    let rg = byRoom.get(roomKey);
    if (!rg) { rg = { room: g.room, roomId: g.roomId, entries: [] }; byRoom.set(roomKey, rg); }
    rg.entries.push(entry);
  }

  const combineClassNames = (names: string[]) => {
    const unique = Array.from(new Set(names.filter(Boolean)));
    if (unique.length <= 1) return unique[0] || '';
    // Generic combine: share common prefix => prefix + suffixes joined by '/'
    // e.g. IF3K-A + IF3K-B => IF3K-A/B, CO5I-A + CO5I-B => CO5I-A/B,
    // any other names => joined with '/'.
    let prefix = unique[0]!;
    for (let i = 1; i < unique.length; i++) {
      const n = unique[i]!;
      let k = 0;
      while (k < prefix.length && k < n.length && prefix[k] === n[k]) k++;
      prefix = prefix.slice(0, k);
    }
    // Trim prefix back to a natural separator (-, space, _) so we don't cut mid-token.
    const cut = Math.max(prefix.lastIndexOf('-'), prefix.lastIndexOf(' '), prefix.lastIndexOf('_'));
    const safePrefix = cut >= 0 ? prefix.slice(0, cut + 1) : prefix;
    const suffixes = unique.map((n) => n.slice(safePrefix.length)).filter(Boolean);
    if (safePrefix && suffixes.length === unique.length) return `${safePrefix}${suffixes.join('/')}`;
    return unique.join('/');
  };

  const combinedRange = (entries: Array<{ seatRange: string }>) => {
    // Format like "25202C0001 to 25202C0034" (single range spanning all entries).
    const nums: string[] = [];
    for (const e of entries) {
      const parts = String(e.seatRange).split(/\s+to\s+/i).map((x) => x.trim()).filter(Boolean);
      nums.push(...parts);
    }
    if (nums.length === 0) return entries.map((e) => e.seatRange).join(', ');
    let min = nums[0]!;
    let max = nums[0]!;
    for (const n of nums) {
      if (naturalCompare(n, min) < 0) min = n;
      if (naturalCompare(n, max) > 0) max = n;
    }
    return min === max ? min : `${min} to ${max}`;
  };

  return [...byRoom.values()].flatMap((rg) => {
    const seatsPerBench = forceSeatsPerBench ?? seatsPerBenchByRoom[rg.roomId] ?? 1;
    const override = courseYearOverride?.trim();
    // Explicit combined Course & Year (e.g. IF3K-A/B): one row per room.
    if (override) {
      return [{
        room: rg.room,
        className: override,
        seatRange: combinedRange(rg.entries),
        total: String(rg.entries.reduce((sum, e) => sum + e.total, 0)),
      }];
    }
    if (rg.entries.length === 1 || seatsPerBench <= 1) {
      return rg.entries.map((e) => ({ room: rg.room, className: e.className, seatRange: e.seatRange, total: String(e.total) }));
    }
    return [{
      room: rg.room,
      className: combineClassNames(rg.entries.map((e) => e.className)),
      seatRange: combinedRange(rg.entries),
      total: String(rg.entries.reduce((sum, e) => sum + e.total, 0)),
    }];
  });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function loadTemplate(templateId?: string): Promise<ArrayBuffer> {
  if (templateId) {
    const all = [...await (await import('@/services/repositories/templates')).listActiveTemplates('gate_copy' as any), ...await (await import('@/services/repositories/templates')).listActiveTemplates('seating_chart' as any)];
    const t = all.find((x:any) => x.id === templateId);
    if (t && !t.isProvisional && t.sourceFormat === 'docx' && t.sourceFileData) {
      return base64ToArrayBuffer(t.sourceFileData);
    }
  }
  // Prefer uploaded template (Gate Copy / Seating Arrangement share same format)
  for (const type of ['gate_copy', 'seating_chart'] as const) {
    const t = await resolveTemplate(type as any);
    if (t && !t.isProvisional && t.sourceFormat === 'docx' && t.sourceFileData) {
      return base64ToArrayBuffer(t.sourceFileData);
    }
  }
  const base = (import.meta as any).env?.BASE_URL || '/';
  const res = await fetch(`${base}gate-copy-template.docx`);
  if (!res.ok) throw new Error('Gate copy format template not found.');
  return await res.arrayBuffer();
}

function setCellText(cell: Element, text: string, W: string) {
  const doc = cell.ownerDocument!;
  const p = cell.getElementsByTagNameNS(W, 'p')[0] ?? cell.appendChild(doc.createElementNS(W, 'w:p'));
  const runs = Array.from(p.getElementsByTagNameNS(W, 'r'));
  const rPr = runs[0]?.getElementsByTagNameNS(W, 'rPr')[0]?.cloneNode(true) ?? null;
  runs.forEach((r) => r.parentNode?.removeChild(r));
  const parts = String(text ?? '').split('\n');
  parts.forEach((part, i) => {
    const r = doc.createElementNS(W, 'w:r');
    if (rPr) r.appendChild(rPr.cloneNode(true));
    if (i > 0) r.appendChild(doc.createElementNS(W, 'w:br'));
    const t = doc.createElementNS(W, 'w:t');
    if (/^\s|\s$/.test(part)) t.setAttribute('xml:space', 'preserve');
    t.textContent = part;
    r.appendChild(t);
    p.appendChild(r);
  });
}

function getText(el: Element, W: string) {
  return Array.from(el.getElementsByTagNameNS(W, 't')).map((n) => n.textContent || '').join('');
}
function setParagraphText(p: Element, W: string, text: string) {
  const runs = Array.from(p.getElementsByTagNameNS(W, 'r'));
  if (runs.length === 0) return;
  const first = runs[0]!;
  for (let i = 1; i < runs.length; i++) runs[i]!.parentNode?.removeChild(runs[i]!);
  Array.from(first.getElementsByTagNameNS(W, 't')).forEach((n) => n.parentNode?.removeChild(n));
  const t = p.ownerDocument!.createElementNS(W, 'w:t');
  t.setAttribute('xml:space', 'preserve');
  t.textContent = text;
  first.appendChild(t);
}

export async function buildGateCopyDocx(rows: RowContext[], meta: FieldMeta, templateId?: string): Promise<Blob> {
  return buildCombinedGateCopyDocx([{ rows, meta }], templateId);
}

export async function buildCombinedGateCopyDocx(items: Array<{ rows: RowContext[]; meta: FieldMeta }>, templateId?: string): Promise<Blob> {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const buf = await loadTemplate(templateId);
  const zip = new PizZip(buf);
  const xml = zip.file('word/document.xml')?.asText();
  if (!xml) throw new Error('Template document.xml not found.');

  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const body = doc.getElementsByTagNameNS(W, 'body')[0]!;
  const children = Array.from(body.childNodes).filter((n) => n.nodeType === 1) as Element[];

  const first = items[0]!;
  const groups = items.flatMap((it) => groupRows(it.rows, it.meta));
  const settings = useSettingsStore.getState().settings;
  const ay = (((first.meta.exam.academicYear || (settings as any)?.defaultAcademicYear || '2026-27') as string)).trim();
  const yr = ay.match(/(20\d{2})/)?.[1] || '2026';

  const roomIds = [...new Set(items.flatMap((it) => it.rows.map((r) => r.roomId)).filter(Boolean))];
  const rooms = roomIds.length > 0 ? await getRoomsByIds(roomIds) : [];
  const seatsPerBenchByRoom: Record<string, number> = {};
  for (const room of rooms) seatsPerBenchByRoom[room.id] = room.seatsPerBench || 1;

  const sectPr = children.find((el) => el.localName === 'sectPr');

  // locate first header (VIDYALANKAR POLYTECHNIC) and first group (Department/Date/table)
  const headerStart = children.findIndex((el) => el.localName === 'p' && getText(el, W).trim() === 'VIDYALANKAR POLYTECHNIC');
  const firstDeptIdx = children.findIndex((el) => el.localName === 'p' && /^Department\s*:/i.test(getText(el, W).trim()));
  const firstTableIdx = children.findIndex((el, i) => i >= firstDeptIdx && el.localName === 'tbl');

  if (headerStart < 0 || firstDeptIdx < 0 || firstTableIdx < 0) {
    throw new Error('Gate copy template format not recognized.');
  }

  // header part: from VIDYALANKAR up to (but not including) first Department line
  const headerTemplate = children.slice(headerStart, firstDeptIdx).map((el) => el.cloneNode(true) as Element);
  // If logo/drawing exists elsewhere before header, ensure it's included
  const hasDrawing = (els: Element[]) => els.some((el) => el.getElementsByTagNameNS(W, 'drawing').length > 0 || el.getElementsByTagNameNS(W, 'pict').length > 0);
  if (!hasDrawing(headerTemplate)) {
    const drawingPara = children.find((el) => el.localName === 'p' && hasDrawing([el]));
    if (drawingPara) headerTemplate.unshift(drawingPara.cloneNode(true) as Element);
  }
  // group part: from Department line up to and including the first table, plus one following blank paragraph if present
  let groupEnd = firstTableIdx + 1;
  if (groupEnd < children.length && children[groupEnd]!.localName === 'p' && !getText(children[groupEnd]!, W).trim()) {
    groupEnd++;
  }
  const groupTemplate = children.slice(firstDeptIdx, groupEnd).map((el) => el.cloneNode(true) as Element);

  // clear body
  Array.from(body.childNodes).forEach((n) => body.removeChild(n));

  function fillElements(els: Element[], g: Group, summary: ReturnType<typeof summarizeGateCopyRows>) {
    for (const el of els) {
      if (el.localName === 'p') {
        const txt = getText(el, W).trim();
        if (/WINTER|EXAMINATION|SUMMER/i.test(txt) && /EXAM|TEST/i.test(txt) && txt !== 'SEATING ARRANGEMENT') {
          // Keep template title style but replace term + academic year/year with settings year
          const term = g.term || 'WINTER';
          let replaced = txt.replace(/WINTER|SUMMER/ig, term);
          replaced = replaced.replace(/20\d{2}\s*-\s*20\d{2}/g, ay).replace(/20\d{2}-\d{2}/g, ay);
          if (!/20\d{2}\s*-\s*20\d{2}/.test(txt) && !/20\d{2}-\d{2}/.test(txt)) {
            replaced = replaced.replace(/20\d{2}/g, yr);
          }
          setParagraphText(el, W, replaced);
        } else if (/VP\s*EXAM\s*CELL/i.test(txt)) {
          let replaced = txt.replace(/20\d{2}\s*-\s*20\d{2}/g, ay).replace(/20\d{2}-\d{2}/g, ay);
          if (replaced === txt) replaced = txt.replace(/20\d{2}/g, yr);
          setParagraphText(el, W, replaced);
        } else if (/^Department\s*:/i.test(txt) && /DATE\s*:/i.test(txt)) {
          setParagraphText(el, W, `Department: - ${g.department}                    DATE:  ${g.date}                                    TIME: ${g.time}`);
        } else if (/^Department\s*:/i.test(txt)) {
          setParagraphText(el, W, `Department: - ${g.department}`);
        } else if (/^DATE\s*:/i.test(txt)) {
          setParagraphText(el, W, `DATE:  ${g.date}                                    TIME: ${g.time}`);
        } else if (/20\d{2}\s*-\s*20\d{2}/.test(txt) || /20\d{2}-\d{2}/.test(txt)) {
          let replaced = txt.replace(/20\d{2}\s*-\s*20\d{2}/g, ay).replace(/20\d{2}-\d{2}/g, ay);
          setParagraphText(el, W, replaced);
        }
      } else if (el.localName === 'tbl') {
        const trs = Array.from(el.getElementsByTagNameNS(W, 'tr'));
        let headerCount = 0;
        for (const tr of trs) {
          const t = getText(tr, W).toLowerCase();
          if (t.includes('sr.no') || t.includes('block')) { headerCount++; continue; }
          break;
        }
        const dataRows = trs.slice(headerCount);
        const needed = Math.max(summary.length, 1);
        const templateRow = dataRows[0] || trs[trs.length - 1];
        while (dataRows.length < needed) {
          const clone = templateRow!.cloneNode(true) as Element;
          Array.from(clone.getElementsByTagNameNS(W, 'tc')).forEach((c) => setCellText(c, '', W));
          el.appendChild(clone);
          dataRows.push(clone);
        }
        while (dataRows.length > needed) {
          const last = dataRows.pop()!;
          last.parentNode?.removeChild(last);
        }
        const finalRows = Array.from(el.getElementsByTagNameNS(W, 'tr')).slice(headerCount);
        for (let i = 0; i < finalRows.length; i++) {
          const row = finalRows[i]!;
          const cells = Array.from(row.getElementsByTagNameNS(W, 'tc'));
          const src = summary[i];
          let vals = src ? [String(i + 1), src.room, src.className, src.seatRange, String(src.total)] : ['', '', '', '', ''];
          if (i === 0 && g.seatNoOverride) vals[3] = g.seatNoOverride;
          if (i === 0 && g.totalOverride) vals[4] = g.totalOverride;
          for (let c = 0; c < cells.length; c++) setCellText(cells[c]!, vals[c] ?? '', W);
        }
      }
    }
  }

  let lastDept = '';
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    const summary = summarizeGateCopyRows(g.rows, seatsPerBenchByRoom, g.courseYear, g.studentsPerBench);
    const needHeader = gi === 0 || g.department !== lastDept;
    const block: Element[] = [];
    if (needHeader) block.push(...headerTemplate.map((el) => el.cloneNode(true) as Element));
    block.push(...groupTemplate.map((el) => el.cloneNode(true) as Element));
    fillElements(block, g, summary);
    block.forEach((n) => body.appendChild(n));
    lastDept = g.department;
  }

  if (sectPr) body.appendChild(sectPr);

  // Global academic-year replacement in body (safe: won't match roll numbers)
  for (const t of Array.from(doc.getElementsByTagNameNS(W, 't'))) {
    const val = t.textContent || '';
    if (/20\d{2}\s*-\s*20\d{2}/.test(val) || /20\d{2}-\d{2}/.test(val)) {
      t.textContent = val.replace(/20\d{2}\s*-\s*20\d{2}/g, ay).replace(/20\d{2}-\d{2}/g, ay);
      continue;
    }
    if (/\b20\d{2}\b/.test(val) && /(EXAMINATION|EXAM|WINTER|SUMMER|VP\s*EXAM\s*CELL|W-)/i.test(val)) {
      t.textContent = val.replace(/\b20\d{2}\b/g, yr);
      continue;
    }
    // Handle split runs: a bare year node inside a title/footer paragraph.
    if (/^\s*\/?\s*20\d{2}\s*$/.test(val) || /^\s*20\d{2}\s*$/.test(val)) {
      // walk up to paragraph
      let p: any = t.parentNode;
      while (p && p.localName !== 'p') p = p.parentNode;
      const pText = p ? getText(p as Element, W) : '';
      if (/(EXAMINATION|EXAM|WINTER|SUMMER|VP\s*EXAM\s*CELL|W-)/i.test(pText)) {
        t.textContent = val.replace(/20\d{2}/g, yr);
      }
    }
  }

  zip.file('word/document.xml', new XMLSerializer().serializeToString(doc));

  // Update footer (template footer1.xml) to use academic-year start
  const footerName = Object.keys(zip.files).find((n) => n.startsWith('word/footer') && n.endsWith('.xml'));
  if (footerName) {
    const footerXml = zip.file(footerName)?.asText();
    if (footerXml) {
      const fdoc = new DOMParser().parseFromString(footerXml, 'application/xml');
      const texts = Array.from(fdoc.getElementsByTagNameNS(W, 't'));
      const all = texts.map((t) => t.textContent || '').join('');
      if (all.includes('VP EXAM CELL')) {
        // Put full footer text in first run, clear others (preserves footer presence)
        texts.forEach((t, i) => { t.textContent = i === 0 ? `VP EXAM CELL CT-1-SA-W- ${yr}` : ''; });
      } else {
        for (const t of texts) {
          const val = t.textContent || '';
          if (/20\d{2}/.test(val)) t.textContent = val.replace(/20\d{2}/g, yr);
        }
      }
      zip.file(footerName, new XMLSerializer().serializeToString(fdoc));
    }
  }

  const out = zip.generate({ type: 'uint8array', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  return new Blob([new Uint8Array(out)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
