import type { FieldMeta, RowContext } from './context';
import { formatDate } from '@/utils/format';
import { institutionDocumentHeading } from '@/utils/institution';
import { useSettingsStore } from '@/stores/useSettingsStore';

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

function summarizeRows(rows: RowContext[]) {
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
  // Use template file as-is structure by generating a docx that mirrors it.
  // (Template-based XML fill is complex for repeating sections; generate matching format.)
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

  let logoData: ArrayBuffer | null = null;
  try {
    const base = (import.meta as any).env?.BASE_URL || '/';
    const res = await fetch(`${base}timetable-logo.png`);
    if (res.ok) logoData = await res.arrayBuffer();
  } catch {}

  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    if (gi > 0) children.push(new Paragraph({ text: '' }));
    // Logo + heading block
    const { ImageRun } = docx as any;
    const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder };
    const logoCellChildren = logoData
      ? [new Paragraph({ children: [new ImageRun({ data: logoData, transformation: { width: 70, height: 70 } })] })]
      : [new Paragraph({ text: '' })];
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [new TableRow({ children: [
        new TableCell({ borders: noBorders, width: { size: 15, type: WidthType.PERCENTAGE }, children: logoCellChildren }),
        new TableCell({ borders: noBorders, width: { size: 85, type: WidthType.PERCENTAGE }, children: [
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: heading, bold: true, size: 28 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: '(0568)', size: 22 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: examName, bold: true, size: 24 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: 'SEATING ARRANGEMENT', bold: true, size: 24 })] }),
        ] }),
      ] })],
    }));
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

  const settings = useSettingsStore.getState().settings;
  const ay = (meta.exam.academicYear || (settings as any)?.defaultAcademicYear || '2026-27');
  const yr = ay.match(/(20\d{2})/)?.[1] || '2026';
  children.push(new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text: `VP EXAM CELL CT-1-SA-W- ${yr}`, size: 20 })] }));

  const doc = new Document({ sections: [{ properties: {}, children }] });
  return await Packer.toBlob(doc);
}
