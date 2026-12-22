import type { FieldMeta, RowContext } from './context';
import { formatDate } from '@/utils/format';
import { institutionDocumentHeading } from '@/utils/institution';

function safeName(name: string): string {
  return name.replace(/[^a-z0-9-_]+/gi, '_').replace(/_+/g, '_').slice(0, 80) || 'gate-copy';
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

type Group = {
  department: string;
  date: string;
  time: string;
  rows: RowContext[];
};

function groupRows(rows: RowContext[], meta: FieldMeta): Group[] {
  const map = new Map<string, Group>();
  const date = formatDate(meta.exam.date);
  const time = meta.exam.session === 'morning' ? '09:30 AM TO 12:30 PM' : meta.exam.session === 'afternoon' ? '02:00 PM TO 05:00 PM' : (meta.exam.session || '');
  for (const row of rows) {
    const dept = (meta.exam as any).department || row.className?.replace(/\d.*/,'') || '—';
    const key = `${dept}__${date}__${time}`;
    let g = map.get(key);
    if (!g) { g = { department: dept, date, time, rows: [] }; map.set(key, g); }
    g.rows.push(row);
  }
  return [...map.values()];
}

function summarizeRows(rows: RowContext[]) {
  // group by room+class
  const map = new Map<string, { room: string; className: string; rolls: string[]; min: string; max: string }>();
  for (const r of rows) {
    const key = `${r.room}__${r.className}`;
    const roll = r.registerNumber || String(r.seat);
    let g = map.get(key);
    if (!g) { g = { room: r.room, className: r.className, rolls: [], min: roll, max: roll }; map.set(key, g); }
    g.rolls.push(roll);
    if (roll < g.min) g.min = roll;
    if (roll > g.max) g.max = roll;
  }
  return [...map.values()].map((g) => ({
    room: g.room,
    className: g.className,
    seatRange: g.min === g.max ? g.min : `${g.min} to ${g.max}`,
    total: g.rolls.length,
  }));
}

export async function buildGateCopyDocx(rows: RowContext[], meta: FieldMeta): Promise<Blob> {
  const docx = await import('docx');
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle } = docx as any;

  const borders = {
    top: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    left: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    right: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    insideVertical: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
  };
  const cell = (text: string, bold = false) => new TableCell({
    borders,
    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: text || '', bold, size: 22 })] })],
  });

  const groups = groupRows(rows, meta);
  const children: any[] = [];

  const heading = institutionDocumentHeading(meta.settings);
  const examName = `${(meta.exam.name || 'EXAMINATION').toUpperCase()} (${meta.exam.academicYear || ''})`;

  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    if (gi > 0) children.push(new Paragraph({ text: '' }));
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: heading, bold: true, size: 28 })] }));
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: '(0568)', size: 22 })] }));
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: examName, bold: true, size: 24 })] }));
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'SEATING ARRANGEMENT', bold: true, size: 24 })] }));
    children.push(new Paragraph({ indent: { left: -426 }, spacing: { after: 0 }, children: [new TextRun({ text: `Department: - ${g.department}`, size: 22 })] }));
    children.push(new Paragraph({ indent: { left: -426 }, spacing: { after: 120 }, children: [new TextRun({ text: `DATE:  ${g.date}                                    TIME: ${g.time}`, size: 22 })] }));

    const summary = summarizeRows(g.rows);
    const table = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ children: ['SR.NO.', 'Block No.', 'Course & Year', 'Seat No.', 'Total'].map((h) => cell(h, true)) }),
        ...summary.map((r, idx) => new TableRow({ children: [cell(String(idx + 1)), cell(r.room), cell(r.className), cell(r.seatRange), cell(String(r.total))] })),
      ],
    });
    children.push(table);
    children.push(new Paragraph({ text: '' }));
  }

  const doc = new Document({ sections: [{ properties: {}, children }] });
  return await Packer.toBlob(doc);
}

export async function downloadGateCopyDocx(rows: RowContext[], meta: FieldMeta): Promise<void> {
  const blob = await buildGateCopyDocx(rows, meta);
  downloadBlob(blob, `${safeName('gate-copy')}.docx`);
}
