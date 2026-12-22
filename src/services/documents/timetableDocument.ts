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


function footerLinesForDepartment(dept: string) {
  const d = (dept || '').toUpperCase();
  if (d === 'CO') {
    return [
      '(Exam Cell)Prof. Vijay Patil',
      '(H.O.D CO)',
      '',
      '',
      'Dr. Ashish Ukidve',
      '(Principal)',
      'VP-Exam Cell-TT-CT-W-26-27',
    ];
  }
  if (d === 'TE' || d === 'EJ') {
    return [
      '(Exam Cell)Prof. Anjum MujawarProf. Vijay Patil',
      '(H.O.D TE)     (H.O.D CO)',
      '',
      '',
      'Dr. Ashish Ukidve',
      '(Principal)',
      'VP-Exam Cell-TT-CT-W-26-27',
    ];
  }
  // IF default
  return [
    '(Exam Cell)Prof.  Yogita KhandagaleProf. Vijay Patil',
    '(H.O.D IT)     (H.O.D CO)',
    '',
    '',
    'Dr. Ashish Ukidve',
    '(Principal)',
    'VP-Exam Cell-TT-CT-W-26-27',
  ];
}

function buildTimetableBlocks(timetable: Timetable, docx: any) {
  const { Paragraph, Table, TableRow, TableCell, TextRun, WidthType, AlignmentType, BorderStyle } = docx;
  const borders = {
    top: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    left: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    right: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
    insideVertical: { style: BorderStyle.SINGLE, size: 1, color: '000000' },
  };
  const headerCell = (text: string) =>
    new TableCell({
      borders,
      shading: { fill: 'D9D9D9' },
      children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text, bold: true, size: 22 })] })],
    });
  const cell = (text: string) =>
    new TableCell({
      borders,
      children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: text || '', size: 22 })] })],
    });

  const rows = timetable.rows.length > 0 ? timetable.rows : [{ id: '', date: '', time: '', courseCode: '', courseName: '' }, { id: '2', date: '', time: '', courseCode: '', courseName: '' }, { id: '3', date: '', time: '', courseCode: '', courseName: '' }];

  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: ['Date', 'Time', 'Course Code', 'Course Name'].map(headerCell) }),
      ...rows.map((r) => new TableRow({ children: [cell(r.date), cell(r.time), cell(r.courseCode), cell(r.courseName)] })),
    ],
  });

  return [
    new Paragraph({ spacing: { before: 120, after: 120 }, children: [new TextRun({ text: timetable.classLabel || `Class: ${timetable.department}${timetable.semester}K - A/B/C/D`, bold: true, size: 24 })] }),
    table,
    new Paragraph({ text: '' }),
  ];
}

async function loadLogoData(): Promise<ArrayBuffer | null> {
  try {
    const base = (import.meta as any).env?.BASE_URL || '/';
    const res = await fetch(`${base}timetable-logo.png`);
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

function buildTitleBlock(title: string, docx: any, logoData: ArrayBuffer | null) {
  const { Table, TableRow, TableCell, Paragraph, TextRun, AlignmentType, WidthType, BorderStyle, ImageRun } = docx;
  const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder, insideHorizontal: noBorder, insideVertical: noBorder };
  const logoChildren = logoData
    ? [new Paragraph({ children: [new ImageRun({ data: logoData, transformation: { width: 90, height: 90 } })] })]
    : [new Paragraph({ text: '' })];
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          new TableCell({ borders: noBorders, width: { size: 15, type: WidthType.PERCENTAGE }, children: logoChildren }),
          new TableCell({
            borders: noBorders,
            shading: { fill: 'F2F2F2' },
            width: { size: 85, type: WidthType.PERCENTAGE },
            children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: title, size: 32, bold: true })] })],
          }),
        ],
      }),
    ],
  });
}

function buildFooterBlocks(dept: string, docx: any) {
  const { Paragraph, TextRun } = docx;
  return footerLinesForDepartment(dept).map((line) => new Paragraph({ children: [new TextRun({ text: line, size: 22 })] }));
}

export async function downloadTimetableDocx(timetable: Timetable): Promise<void> {
  const docx = await import('docx');
  const { Document, Packer } = docx as any;
  const term = timetable.termType === 'even' ? 'Even' : 'Odd';
  const year = timetable.academicYear || '2026-27';
  const baseTitle = timetable.title?.includes('Timetable for Class Test')
    ? timetable.title
    : `Timetable for Class Test-1 (${term} Semester ${year})`;
  const title = baseTitle.replace(/\((Odd|Even) Semester/i, `(${term} Semester`);
  const logoData = await loadLogoData();
  const doc = new Document({
    sections: [{
      properties: {},
      children: [
        buildTitleBlock(title, docx, logoData),
        ...buildTimetableBlocks(timetable, docx),
        ...buildFooterBlocks(timetable.department, docx),
      ],
    }],
  });
  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `${safeName(timetable.title || 'timetable')}.docx`);
}

export async function downloadCombinedTimetablesDocx(timetables: Timetable[], filename = 'timetables.docx'): Promise<void> {
  const docx = await import('docx');
  const { Document, Packer, Paragraph } = docx as any;
  if (timetables.length === 0) return;
  const first = timetables[0]!;
  const term = first.termType === 'even' ? 'Even' : 'Odd';
  const year = first.academicYear || '2026-27';
  const title = `Timetable for Class Test-1 (${term} Semester ${year})`;
  const logoData = await loadLogoData();
  const children: any[] = [
    buildTitleBlock(title, docx, logoData),
  ];
  timetables.forEach((t, idx) => {
    children.push(...buildTimetableBlocks(t, docx));
    // no page break between classes in same document (matches sample), just spacing
    if (idx < timetables.length - 1) {
      children.push(new Paragraph({ text: '' }));
    }
  });
  const depts = [...new Set(timetables.map((t) => (t.department || '').toUpperCase()))];
  children.push(...buildFooterBlocks(depts.length === 1 ? (depts[0] || first.department) : first.department, docx));
  const doc = new Document({ sections: [{ properties: {}, children }] });
  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, safeName(filename.endsWith('.docx') ? filename : `${filename}.docx`));
}

export async function downloadTimetablePdf(timetable: Timetable): Promise<void> {
  await downloadCombinedTimetablesPdf([timetable], `${safeName(timetable.title || 'timetable')}.pdf`);
}

export async function downloadCombinedTimetablesPdf(timetables: Timetable[], filename = 'timetables.pdf'): Promise<void> {
  if (timetables.length === 0) return;
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default as any;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const first = timetables[0]!;
  const term = first.termType === 'even' ? 'Even' : 'Odd';
  const year = first.academicYear || '2026-27';
  const title = `Timetable for Class Test-1 (${term} Semester ${year})`;
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 50;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(16);
  doc.text(title, pageWidth / 2, y, { align: 'center' });
  y += 28;

  for (const t of timetables) {
    if (y > 680) { doc.addPage(); y = 50; }
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    doc.text(t.classLabel || `Class: ${t.department}${t.semester}K - A/B/C/D`, 40, y);
    y += 8;
    const body = (t.rows.length ? t.rows : [{ date: '', time: '', courseCode: '', courseName: '' }]).map((r) => [r.date, r.time, r.courseCode, r.courseName]);
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Time', 'Course Code', 'Course Name']],
      body,
      theme: 'grid',
      styles: { fontSize: 10, halign: 'center', cellPadding: 6, lineColor: [0, 0, 0], lineWidth: 0.5 },
      headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold' },
      margin: { left: 40, right: 40 },
    });
    y = (doc as any).lastAutoTable.finalY + 28;
  }

  const depts = [...new Set(timetables.map((t) => (t.department || '').toUpperCase()))];
  const footer = footerLinesForDepartment(depts.length === 1 ? (depts[0] || first.department) : first.department);
  if (y > 700) { doc.addPage(); y = 50; }
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  for (const line of footer) {
    if (y > 780) { doc.addPage(); y = 50; }
    doc.text(line, 40, y);
    y += 16;
  }

  doc.save(safeName(filename.endsWith('.pdf') ? filename : `${filename}.pdf`));
}
