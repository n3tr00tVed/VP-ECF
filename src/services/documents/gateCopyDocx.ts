import PizZip from 'pizzip';
import type { FieldMeta, RowContext } from './context';
import { formatDate } from '@/utils/format';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { getRoomsByIds } from '@/services/repositories/rooms';

type Group = { department: string; date: string; time: string; rows: RowContext[] };

function groupRows(rows: RowContext[], meta: FieldMeta): Group[] {
  const map = new Map<string, Group>();
  const date = formatDate(meta.exam.date);
  const session = String(meta.exam.session || '');
  const time = session === 'morning'
    ? '09:30 AM TO 12:30 PM'
    : session === 'afternoon'
      ? '02:00 PM TO 05:00 PM'
      : session || '';
  for (const row of rows) {
    const dept = row.className?.match(/^([A-Za-z]+)/)?.[1]?.toUpperCase() || (meta.exam as any).department || '—';
    const key = `${dept}__${date}__${time}`;
    let g = map.get(key);
    if (!g) { g = { department: dept, date, time, rows: [] }; map.set(key, g); }
    g.rows.push(row);
  }
  return [...map.values()];
}

function summarizeRows(rows: RowContext[], seatsPerBenchByRoom: Record<string, number>) {
  const map = new Map<string, { room: string; roomId: string; className: string; rolls: string[]; benches: Set<number>; min: string; max: string }>();
  for (const r of rows) {
    const key = `${r.room}__${r.className}`;
    const roll = r.registerNumber || String(r.seat);
    let g = map.get(key);
    if (!g) { g = { room: r.room, roomId: r.roomId, className: r.className, rolls: [], benches: new Set<number>(), min: roll, max: roll }; map.set(key, g); }
    g.rolls.push(roll);
    g.benches.add(r.bench);
    if (roll < g.min) g.min = roll;
    if (roll > g.max) g.max = roll;
  }
  return [...map.values()].map((g) => {
    const seatsPerBench = seatsPerBenchByRoom[g.roomId] ?? Math.max(1, Math.ceil(g.rolls.length / Math.max(1, g.benches.size)));
    return {
      room: g.room,
      className: g.className,
      seatRange: g.min === g.max ? g.min : `${g.min} to ${g.max}`,
      total: g.benches.size * seatsPerBench,
    };
  });
}

async function loadTemplate(): Promise<ArrayBuffer> {
  const base = (import.meta as any).env?.BASE_URL || '/';
  const res = await fetch(`${base}gate-copy-template.docx`);
  if (!res.ok) throw new Error('Gate copy format template not found.');
  return await res.arrayBuffer();
}

function setCellText(cell: Element, text: string, W: string) {
  const doc = cell.ownerDocument!;
  const p = cell.getElementsByTagNameNS(W, 'p')[0] ?? cell.appendChild(doc.createElementNS(W, 'w:p'));
  const runs = Array.from(p.getElementsByTagNameNS(W, 'r'));
  runs.forEach((r) => r.parentNode?.removeChild(r));
  const r = doc.createElementNS(W, 'w:r');
  const t = doc.createElementNS(W, 'w:t');
  if (/^\s|\s$/.test(text)) t.setAttribute('xml:space', 'preserve');
  t.textContent = text;
  r.appendChild(t);
  p.appendChild(r);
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

export async function buildGateCopyDocx(rows: RowContext[], meta: FieldMeta): Promise<Blob> {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const buf = await loadTemplate();
  const zip = new PizZip(buf);
  const roomIds = [...new Set(rows.map((r) => r.roomId).filter(Boolean))];
  const rooms = roomIds.length > 0 ? await getRoomsByIds(roomIds) : [];
  const seatsPerBenchByRoom: Record<string, number> = {};
  for (const room of rooms) seatsPerBenchByRoom[room.id] = room.seatsPerBench || 1;
  const xml = zip.file('word/document.xml')?.asText();
  if (!xml) throw new Error('Template document.xml not found.');

  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const body = doc.getElementsByTagNameNS(W, 'body')[0]!;
  const children = Array.from(body.childNodes).filter((n) => n.nodeType === 1) as Element[];

  const groups = groupRows(rows, meta);
  const settings = useSettingsStore.getState().settings;
  const ay = (meta.exam.academicYear || (settings as any)?.defaultAcademicYear || '2026-27');
  const yr = ay.match(/(20\d{2})/)?.[1] || '2026';
  const examName = `${(meta.exam.name || 'WINTER - 2026 EXAMINATION').toUpperCase()}`;
  const examNameWithYear = examName.includes('(') ? examName : `${examName} (${meta.exam.academicYear || ay})`;

  // Find a block pattern: paragraph starting with VIDYALANKAR through following table
  // We'll identify block starts by paragraph text "VIDYALANKAR POLYTECHNIC"
  const blockStarts: number[] = [];
  children.forEach((el, i) => {
    if (el.localName === 'p' && getText(el, W).trim() === 'VIDYALANKAR POLYTECHNIC') blockStarts.push(i);
  });

  // Build a template block (first block) as elements to clone
  // A block = from blockStarts[0] up to next blockStart or sectionPr
  function getBlock(endExclusive: number, start: number) {
    return children.slice(start, endExclusive);
  }

  // find end of first block
  const firstStart = blockStarts[0] ?? 0;
  const firstEnd = blockStarts[1] ?? children.findIndex((el) => el.localName === 'sectPr');
  const templateBlock = getBlock(firstEnd === -1 ? children.length : firstEnd, firstStart);

  // Remove all existing content except sectPr
  const sectPr = children.find((el) => el.localName === 'sectPr');
  Array.from(body.childNodes).forEach((n) => body.removeChild(n));

  // helper to create a filled block
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    const summary = summarizeRows(g.rows, seatsPerBenchByRoom);
    const clones = templateBlock.map((el) => el.cloneNode(true) as Element);
    // fill texts
    for (const el of clones) {
      if (el.localName === 'p') {
        const txt = getText(el, W).trim();
        if (txt === 'VIDYALANKAR POLYTECHNIC') { /* keep */ }
        else if (txt === '(0568)') { /* keep */ }
        else if (/WINTER|EXAMINATION/i.test(txt) && /EXAM/i.test(txt)) {
          setParagraphText(el, W, examNameWithYear.toUpperCase());
        }
        else if (txt === 'SEATING ARRANGEMENT') { /* keep */ }
        else if (/^Department\s*:/i.test(txt) && /DATE\s*:/i.test(txt)) {
          // combined line
          setParagraphText(el, W, `Department: - ${g.department}                    DATE:  ${g.date}                                    TIME: ${g.time}`);
        }
        else if (/^Department\s*:/i.test(txt)) {
          setParagraphText(el, W, `Department: - ${g.department}`);
        }
        else if (/^DATE\s*:/i.test(txt)) {
          setParagraphText(el, W, `DATE:  ${g.date}                                    TIME: ${g.time}`);
        }
        else if (/VP EXAM CELL/i.test(txt)) {
          setParagraphText(el, W, txt.replace(/W-\s*\d{4}/i, `W- ${yr}`));
        }
      } else if (el.localName === 'tbl') {
        const trs = Array.from(el.getElementsByTagNameNS(W, 'tr'));
        // detect header row
        let headerCount = 0;
        for (const tr of trs) {
          const t = getText(tr, W).toLowerCase();
          if (t.includes('sr.no') || t.includes('block')) { headerCount++; continue; }
          break;
        }
        const dataRows = trs.slice(headerCount);
        const needed = Math.max(summary.length, 1);
        // adjust rows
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
          const vals = src ? [String(i + 1), src.room, src.className, src.seatRange, String(src.total)] : ['', '', '', '', ''];
          for (let c = 0; c < cells.length; c++) setCellText(cells[c]!, vals[c] ?? '', W);
        }
      }
    }

    clones.forEach((n) => body.appendChild(n));
    // add spacing paragraph between groups
    if (gi < groups.length - 1) {
      body.appendChild(doc.createElementNS(W, 'w:p'));
    }
  }

  // add footer
  const footerP = doc.createElementNS(W, 'w:p');
  const footerR = doc.createElementNS(W, 'w:r');
  const footerT = doc.createElementNS(W, 'w:t');
  footerT.setAttribute('xml:space', 'preserve');
  footerT.textContent = `VP EXAM CELL CT-1-SA-W- ${yr}`;
  footerR.appendChild(footerT);
  footerP.appendChild(footerR);
  body.appendChild(footerP);

  if (sectPr) body.appendChild(sectPr);

  zip.file('word/document.xml', new XMLSerializer().serializeToString(doc));
  const out = zip.generate({ type: 'uint8array', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  return new Blob([new Uint8Array(out)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
