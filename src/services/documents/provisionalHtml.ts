/**
 * Built-in provisional layouts.
 *
 * These are deliberately plain, clearly-labelled samples. They exist so that a
 * Seating Chart / Gate Copy / Door Copy / Attendance Sheet can be produced
 * before the college supplies its official template — they must never be
 * presented as the official format.
 *
 * Every interpolated value passes through `escapeHtml`; the returned string is
 * a complete, standalone HTML document that can be written into a print window
 * or saved as a file.
 */

import type { DocumentType } from '@/types';
import { escapeHtml } from '@/utils/security';
import { formatDate, truncate } from '@/utils/format';
import { institutionDocumentHeading } from '@/utils/institution';
import { DOCUMENT_TYPE_LABELS } from './fieldMap';
import { resolveField, type FieldMeta, type RowContext } from './context';

export const PROVISIONAL_BANNER = 'Sample layout — replace with the official college template';

/** Longest student name rendered inside a seating-chart seat. */
export const NAME_DISPLAY_LIMIT = 18;

export interface ProvisionalMeta extends FieldMeta {
  /** ISO timestamp injected into the footer for print traceability. */
  generatedAt?: string;
}

const STYLES = `
  @page { size: A4; margin: 15mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: Inter, system-ui, -apple-system, 'Segoe UI', sans-serif;
    color: #111827; font-size: 12px; line-height: 1.35; background: #fff;
  }
  .banner {
    border: 2px dashed #b45309; background: #fffbeb; color: #92400e;
    padding: 6px 10px; font-size: 11px; font-weight: 700; text-align: center;
    letter-spacing: 0.02em; margin-bottom: 10px;
  }
  .doc-head { border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 12px; }
  .college { font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
  .doc-head h1 { font-size: 16px; margin: 4px 0 2px; }
  .meta { font-size: 11px; color: #4b5563; }
  h2.section {
    font-size: 13px; margin: 14px 0 6px; padding-bottom: 3px;
    border-bottom: 1px solid #9ca3af; break-after: avoid; page-break-after: avoid;
  }
  h3.bench {
    font-size: 11px; font-weight: 600; margin: 8px 0 4px; color: #374151;
    break-after: avoid; page-break-after: avoid;
  }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th, td { border: 1px solid #6b7280; padding: 3px 5px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; letter-spacing: 0.03em; }
  td { font-size: 11px; }
  .center { text-align: center; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; }
  .group-row td { background: #f8fafc; font-weight: 600; font-size: 11px; }
  .sign-col { width: 34mm; }
  .seat-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; }
  .seat { border: 1px solid #6b7280; width: 30mm; min-height: 15mm; padding: 3px 4px; }
  .seat .no { font-size: 9px; color: #6b7280; text-transform: uppercase; letter-spacing: 0.03em; }
  .seat .nm { font-size: 11px; font-weight: 600; word-break: break-word; }
  .seat .roll { font-size: 10px; color: #374151; font-family: ui-monospace, monospace; }
  .empty-note { font-size: 10px; color: #6b7280; font-style: italic; }
  .legend {
    display: flex; flex-wrap: wrap; gap: 14px; align-items: center;
    font-size: 10px; color: #4b5563; margin: 6px 0 12px;
  }
  .legend span { display: inline-flex; align-items: center; gap: 4px; }
  .swatch { width: 10px; height: 10px; border: 1px solid #6b7280; display: inline-block; }
  .swatch.filled { background: #f1f5f9; }
  .swatch.sample { background: #fffbeb; border-style: dashed; border-color: #b45309; }
  .foot {
    margin-top: 14px; border-top: 1px solid #d1d5db; padding-top: 6px;
    font-size: 9px; color: #6b7280; display: flex; justify-content: space-between; gap: 8px;
  }
  .footnote { margin-top: 8px; font-size: 10px; color: #4b5563; }
  .totals { font-size: 11px; font-weight: 600; margin: 4px 0 10px; }
  @media print { .banner { break-inside: avoid; } }
`;

function escapeOrDash(value: string | undefined): string {
  return value ? escapeHtml(value) : '—';
}

function headerHtml(type: DocumentType, meta: ProvisionalMeta): string {
  const scope: string[] = [
    formatDate(meta.exam.date),
    `Session ${meta.exam.session}`,
    meta.settings.defaultAcademicYear || meta.exam.academicYear || '',
    `Semester ${meta.exam.semester}`,
  ];
  if (meta.block) scope.push(`Block ${meta.block}`);
  if (meta.room) scope.push(`Room ${meta.room}`);

  return `
  <div class="banner">${escapeHtml(PROVISIONAL_BANNER)}</div>
  <header class="doc-head">
    <div class="college">${escapeHtml(institutionDocumentHeading(meta.settings))}</div>
    <h1>${escapeHtml(DOCUMENT_TYPE_LABELS[type])} — ${escapeHtml(meta.exam.name)}</h1>
    <div class="meta">${scope.map((part) => escapeHtml(part)).join(' · ')}</div>
  </header>`;
}

function footerHtml(meta: ProvisionalMeta): string {
  const generated = meta.generatedAt ? formatDate(meta.generatedAt) : formatDate(new Date().toISOString());
  return `
  <footer class="foot">
    <span>${escapeHtml(meta.exam.name)} · ${escapeHtml(institutionDocumentHeading(meta.settings))}</span>
    <span>Sample layout · ${escapeHtml(generated)}</span>
  </footer>`;
}

function legendHtml(): string {
  return `
  <div class="legend">
    <span><i class="swatch filled"></i> Allocated seat</span>
    <span><i class="swatch sample"></i> Sample layout (not official)</span>
    <span><i class="swatch"></i> Unallocated seats are not shown</span>
  </div>`;
}

interface RoomGroup {
  key: string;
  block: string;
  room: string;
  rows: RowContext[];
}

function groupByRoom(rows: RowContext[]): RoomGroup[] {
  const groups = new Map<string, RoomGroup>();
  for (const row of rows) {
    const key = `${row.block}|${row.roomId}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, block: row.block, room: row.room, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()];
}

function groupByBench(rows: RowContext[]): { bench: number; rows: RowContext[] }[] {
  const groups = new Map<number, RowContext[]>();
  for (const row of rows) {
    const existing = groups.get(row.bench);
    if (existing) existing.push(row);
    else groups.set(row.bench, [row]);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bench, benchRows]) => ({ bench, rows: benchRows }));
}

function groupByClass(rows: RowContext[]): { className: string; rows: RowContext[] }[] {
  const groups = new Map<string, RowContext[]>();
  for (const row of rows) {
    const existing = groups.get(row.className);
    if (existing) existing.push(row);
    else groups.set(row.className, [row]);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([className, classRows]) => ({ className, rows: classRows }));
}

// ---------------------------------------------------------------------------
// Seating chart
// ---------------------------------------------------------------------------

function seatingChartBody(meta: ProvisionalMeta): string {
  const rooms = groupByRoom(meta.rows);
  const sections = rooms
    .map((room) => {
      const benches = groupByBench(room.rows)
        .map((bench) => {
          const seats = bench.rows
            .map((row) => {
              const name = truncate(row.studentName, NAME_DISPLAY_LIMIT);
              return `
              <div class="seat">
                <div class="no">Bench ${escapeHtml(String(bench.bench))}</div>
                <div class="nm" title="${escapeHtml(row.studentName)}">${escapeHtml(name)}</div>
                <div class="roll">${escapeHtml(row.registerNumber)}</div>
              </div>`;
            })
            .join('');
          return `<h3 class="bench">Bench ${escapeHtml(String(bench.bench))}</h3><div class="seat-grid">${seats}</div>`;
        })
        .join('');
      return `<h2 class="section">Block ${escapeHtml(room.block)} · Room ${escapeHtml(room.room)}</h2>${benches}`;
    })
    .join('');

  return `${legendHtml()}<p class="totals">Total seats shown: ${escapeHtml(String(meta.rows.length))}</p>${sections}`;
}

// ---------------------------------------------------------------------------
// Gate copy
// ---------------------------------------------------------------------------

const GATE_HEADERS = ['S.No', 'Roll No', 'Student Name', 'Class', 'Block', 'Room', 'Bench'];

function gateCopyBody(meta: ProvisionalMeta): string {
  const body = meta.rows
    .map((row, index) => {
      const cells = [
        String(index + 1),
        row.registerNumber,
        row.studentName,
        row.className,
        row.block,
        row.room,
        String(row.bench),
      ];
      return `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`;
    })
    .join('');

  return `
  <p class="totals">Students expected: ${escapeHtml(String(meta.rows.length))} · Roll range: ${escapeOrDash(
    resolveField('MIN_ROLL_NO', undefined, meta)
  )} to ${escapeOrDash(resolveField('MAX_ROLL_NO', undefined, meta))}</p>
  <table>
    <thead><tr>${GATE_HEADERS.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

// ---------------------------------------------------------------------------
// Door copy
// ---------------------------------------------------------------------------

const DOOR_HEADERS = ['S.No', 'Roll No', 'Student Name', 'Class', 'Bench'];

function doorCopyBody(meta: ProvisionalMeta): string {
  const rooms = groupByRoom(meta.rows);
  const sections = rooms
    .map((room) => {
      let counter = 0;
      const groups = groupByClass(room.rows)
        .map((group) => {
          const classRow = `<tr class="group-row"><td colspan="${DOOR_HEADERS.length}">Class ${escapeHtml(
            group.className
          )} · ${escapeHtml(String(group.rows.length))} student(s)</td></tr>`;
          const rows = group.rows
            .map((row) => {
              counter += 1;
              const cells = [
                String(counter),
                row.registerNumber,
                row.studentName,
                row.className,
                String(row.bench),
              ];
              return `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`;
            })
            .join('');
          return `${classRow}${rows}`;
        })
        .join('');

      return `
      <h2 class="section">Block ${escapeHtml(room.block)} · Room ${escapeHtml(room.room)} · ${escapeHtml(
        String(room.rows.length)
      )} seat(s) · ${escapeHtml(String(groupByClass(room.rows).length))} class(es)</h2>
      <table>
        <thead><tr>${DOOR_HEADERS.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
        <tbody>${groups}</tbody>
      </table>`;
    })
    .join('');

  return sections;
}

// ---------------------------------------------------------------------------
// Attendance sheet
// ---------------------------------------------------------------------------

const ATTENDANCE_HEADERS = ['Sr No', 'Bench No', 'Roll No', 'Student Name', 'Class', 'Signature'];

function attendanceSheetBody(meta: ProvisionalMeta): string {
  const rooms = groupByRoom(meta.rows);
  const sections = rooms
    .map((room) => {
      const body = room.rows
        .map((row) => {
          const cells = [
            String(row.bench),
            String(row.bench),
            row.registerNumber,
            row.studentName,
            row.className,
          ];
          const tds = cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('');
          return `<tr>${tds}<td class="sign-col"></td></tr>`;
        })
        .join('');

      const benches = groupByBench(room.rows).length;
      return `
      <h2 class="section">Block ${escapeHtml(room.block)} · Room ${escapeHtml(room.room)} · ${escapeHtml(
        String(room.rows.length)
      )} student(s) · ${escapeHtml(String(benches))} bench(es)</h2>
      <table>
        <thead><tr>${ATTENDANCE_HEADERS.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
        <tbody>${body}</tbody>
      </table>`;
    })
    .join('');

  return `${sections}
  <p class="footnote"><strong>Rule:</strong> Sr No is the bench number — when a bench holds more than one student
  the same Sr No repeats. The Signature column is intentionally blank and is filled in on the day of the examination.</p>`;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function bodyFor(type: DocumentType, meta: ProvisionalMeta): string {
  switch (type) {
    case 'seating_chart':
      return seatingChartBody(meta);
    case 'gate_copy':
      return gateCopyBody(meta);
    case 'door_copy':
      return doorCopyBody(meta);
    case 'attendance_sheet':
      return attendanceSheetBody(meta);
    default:
      return '';
  }
}

/**
 * Render a complete standalone printable HTML document for a document type.
 * The output is safe to write into a new window and to print directly.
 */
export function renderProvisionalHtml(type: DocumentType, meta: ProvisionalMeta): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(DOCUMENT_TYPE_LABELS[type])} — ${escapeHtml(meta.exam.name)}</title>
<style>${STYLES}</style>
</head>
<body>
${headerHtml(type, meta)}
<main>
${bodyFor(type, meta)}
</main>
${footerHtml(meta)}
</body>
</html>`;
}
