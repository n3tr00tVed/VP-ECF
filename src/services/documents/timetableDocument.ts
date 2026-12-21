import type { Timetable } from '@/types';

function safeName(name: string): string {
  return name.replace(/[^a-z0-9-_]+/gi, '_').replace(/_+/g, '_').slice(0, 80) || 'timetable';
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

export async function downloadTimetableXlsx(timetable: Timetable): Promise<void> {
  const XLSX = await import('xlsx');
  const header = ['Date', 'Time', 'Course Code', 'Course Name'];
  const rows = timetable.rows.map((r) => [r.date, r.time, r.courseCode, r.courseName]);
  const aoa = [
    [timetable.title || 'TIME TABLE'],
    [`Department: ${timetable.department || '-'}   Semester: ${timetable.semester || '-'}   Division: ${timetable.division || '-'}`],
    [timetable.classLabel || ''],
    [`Term: ${timetable.termType?.toUpperCase() || ''}`],
    [],
    header,
    ...rows,
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 40 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Timetable');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${safeName(timetable.title || 'timetable')}.xlsx`);
}

function buildTimetableBlocks(timetable: Timetable, docx: any) {
  const { Paragraph, Table, TableRow, TableCell, TextRun, WidthType, AlignmentType } = docx;
  const headerCell = (text: string) =>
    new TableCell({
      shading: { fill: 'D9EAD3' },
      children: [new Paragraph({ children: [new TextRun({ text, bold: true, size: 22 })] })],
    });
  const cell = (text: string) =>
    new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: text || '', size: 22 })] })] });

  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: ['Date', 'Time', 'Course Code', 'Course Name'].map(headerCell) }),
      ...(timetable.rows.length ? timetable.rows : [{ id: '', date: '', time: '', courseCode: '', courseName: '' }]).map((r) =>
        new TableRow({ children: [cell(r.date), cell(r.time), cell(r.courseCode), cell(r.courseName)] })
      ),
    ],
  });

  return [
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: timetable.title || 'TIME TABLE', bold: true, size: 32 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `Department: ${timetable.department || '-'}   Semester: ${timetable.semester || '-'}   Division: ${timetable.division || '-'}`, size: 22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: timetable.classLabel || '', bold: true, size: 24 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `(${(timetable.termType || '').toUpperCase()} SEMESTER)`, size: 20 })] }),
    new Paragraph({ text: '' }),
    table,
  ];
}

export async function downloadTimetableDocx(timetable: Timetable): Promise<void> {
  const docx = await import('docx');
  const { Document, Packer } = docx as any;
  const doc = new Document({
    sections: [{ properties: {}, children: buildTimetableBlocks(timetable, docx) }],
  });
  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `${safeName(timetable.title || 'timetable')}.docx`);
}

export async function downloadCombinedTimetablesDocx(timetables: Timetable[], filename = 'timetables.docx'): Promise<void> {
  const docx = await import('docx');
  const { Document, Packer, Paragraph, PageBreak } = docx as any;
  const children: any[] = [];
  timetables.forEach((t, idx) => {
    children.push(...buildTimetableBlocks(t, docx));
    if (idx < timetables.length - 1) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
  });
  const doc = new Document({ sections: [{ properties: {}, children }] });
  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, safeName(filename.endsWith('.docx') ? filename : `${filename}.docx`));
}
