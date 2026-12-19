/**
 * Question paper generation — the college "QPaper Format.docx".
 *
 * Every output (Word / PDF / Excel) reproduces the official format:
 *
 *     Department Of COMPUTER ENGINEERING
 *     Class Test-2 (2026-27)
 *     Course: …                         Max. Marks: 30
 *     Subject: …                        Time: 1.5 Hour
 *     Q1) Attempt any Five of the following (2 mark each)        [10]
 *         a) <question text>                          2
 *         b) <question text>                          2
 *     Q2) Attempt any Five of the following (4 mark each)        [20]
 *         a) <question text>                          4
 *         …
 *
 * Question papers are composed from the master Q-Bank and are produced as
 * standalone downloads — they are not seating arrangements, so they never
 * enter the documents store.
 */

import ExcelJS from 'exceljs';
import type { ISectionOptions } from 'docx';
import type { QuestionPaperSectionSpec, QuestionPaperSpec } from '@/types';
import { sanitizeSpreadsheetValue } from '@/utils/security';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Mutable element type for assembling a docx section. */
type DocxChild = NonNullable<ISectionOptions['children']>[number];

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** One printable option row of a section (a / b / c …). */
export interface PaperOption {
  letter: string;
  text: string;
  marks: number;
}

export const DEFAULT_PAPER_SPEC: QuestionPaperSpec = {
  department: '',
  paperTitle: 'Class Test-1',
  course: '',
  subject: '',
  time: '1.5 Hour',
  sections: [
    { instruction: '', marksPerQuestion: 2, attemptCount: 5, options: [] },
    { instruction: '', marksPerQuestion: 4, attemptCount: 5, options: [] },
  ],
};

/** The exact instruction wording of the college format. */
export function sectionInstruction(section: QuestionPaperSectionSpec): string {
  return (
    section.instruction ||
    `Attempt any ${toWords(section.attemptCount)} of the following (${section.marksPerQuestion} mark each)`
  );
}

function toWords(value: number): string {
  const words = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
  return words[value] ?? String(value);
}

/** Total marks printed in the brackets: attemptCount × marks per question. */
export function sectionTotalMarks(section: QuestionPaperSectionSpec): number {
  return section.attemptCount * section.marksPerQuestion;
}

export function paperMaxMarks(sections: QuestionPaperSectionSpec[]): number {
  return sections.reduce((sum, section) => sum + sectionTotalMarks(section), 0);
}

function normaliseSections(spec: QuestionPaperSpec): {
  number: number;
  section: QuestionPaperSectionSpec;
  options: PaperOption[];
}[] {
  return spec.sections.map((section, index) => {
    const options = (section.options ?? []).map((input, optionIndex) => {
      const text = typeof input === 'string' ? input : String((input as { text?: string }).text ?? '');
      return {
        letter: LETTERS[optionIndex] ?? String(optionIndex + 1),
        text: sanitizeSpreadsheetValue(text ?? ''),
        marks: section.marksPerQuestion,
      };
    });
    return { number: index + 1, section, options };
  });
}

// ---------------------------------------------------------------------------
// Word — mirrors QPaper Format.docx cell for cell
// ---------------------------------------------------------------------------

export async function buildQuestionPaperDocx(spec: QuestionPaperSpec): Promise<Blob> {
  const { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } =
    await import('docx');

  const sections = normaliseSections(spec);
  const centre = (text: string, bold = false, size = 22) =>
    new Paragraph({
      alignment: AlignmentType.CENTER,
      heading: bold ? HeadingLevel.HEADING_3 : undefined,
      spacing: { after: 120 },
      children: [new TextRun({ text, bold, size })],
    });

  const metaRow = (left: string, right: string) =>
    new Paragraph({
      spacing: { after: 120 },
      children: [
        new TextRun({ text: left, bold: true, size: 20 }),
        new TextRun({ text: `\t${right}`, bold: true, size: 20 }),
      ],
      tabStops: [{ type: 'left', position: 4500 }],
    });

  const headerCell = (text: string, width: number, bold = false) =>
    new TableCell({
      width: { size: width, type: WidthType.PERCENTAGE },
      children: [new Paragraph({ children: [new TextRun({ text, bold, size: 20 })] })],
    });

  const children: DocxChild[] = [
    centre(spec.department, true),
    centre(spec.paperTitle, true),
    metaRow(`Course: ${spec.course ?? ''}`, `Max. Marks: ${paperMaxMarks(spec.sections)}`),
    metaRow(`Subject: ${spec.subject ?? ''}`, `Time: ${spec.time ?? ''}`),
  ];

  for (const { number, section, options } of sections) {
    const rows = [
      new TableRow({
        tableHeader: true,
        children: [
          headerCell(`Q${number})`, 8, true),
          headerCell(sectionInstruction(section), 72, true),
          headerCell('', 6, true),
          headerCell(`[${sectionTotalMarks(section)}]`, 14, true),
        ],
      }),
      ...options.map(
        (option) =>
          new TableRow({
            children: [
              headerCell(`${option.letter})`, 8),
              headerCell(option.text, 72),
              headerCell(String(option.marks), 6),
              headerCell('', 14),
            ],
          })
      ),
      new TableRow({
        children: [headerCell('', 8), headerCell('', 72), headerCell('', 6), headerCell('', 14)],
      }),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
    children.push(new Paragraph({ children: [new TextRun('')] }));
  }

  const doc = new Document({ sections: [{ children }] });
  const blob = await Packer.toBlob(doc);
  return new Blob([await blob.arrayBuffer()], { type: DOCX_MIME });
}

// ---------------------------------------------------------------------------
// PDF — same layout via jsPDF
// ---------------------------------------------------------------------------

export async function buildQuestionPaperPdf(spec: QuestionPaperSpec): Promise<Blob> {
  const { default: JsPdf } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable/es');

  const sections = normaliseSections(spec);
  const doc = new JsPdf({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(spec.department.toUpperCase(), 105, 16, { align: 'center' });
  doc.text(spec.paperTitle, 105, 22, { align: 'center' });

  doc.setFontSize(10);
  doc.text(`Course: ${spec.course ?? ''}`, 20, 30);
  doc.text(`Max. Marks: ${paperMaxMarks(spec.sections)}`, 190, 30, { align: 'right' });
  doc.text(`Subject: ${spec.subject ?? ''}`, 20, 35);
  doc.text(`Time: ${spec.time ?? ''}`, 190, 35, { align: 'right' });

  let lastY = 42;
  for (const { number, section, options } of sections) {
    autoTable(doc, {
      head: [
        [
          { content: `Q${number}) ${sectionInstruction(section)}`, colSpan: 2, styles: { fontStyle: 'bold' } },
          { content: `[${sectionTotalMarks(section)}]`, styles: { fontStyle: 'bold', halign: 'center' } },
        ],
      ],
      body: [
        ...options.map((option) => [`${option.letter})`, option.text, String(option.marks)] as string[]),
        ['', '', ''],
      ],
      startY: lastY,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 2, overflow: 'linebreak', textColor: 30 },
      headStyles: { fillColor: [248, 250, 252], textColor: 20, fontStyle: 'bold', lineWidth: 0.2 },
      columnStyles: { 0: { cellWidth: 12, halign: 'center' }, 2: { cellWidth: 16, halign: 'center' } },
      margin: { left: 18, right: 18 },
    });
    lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? lastY + 20;
  }

  return doc.output('blob');
}

// ---------------------------------------------------------------------------
// Excel — same grid as the format
// ---------------------------------------------------------------------------

export async function buildQuestionPaperXlsx(spec: QuestionPaperSpec): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Question Paper');
  sheet.columns = [
    { width: 8 },
    { width: 90 },
    { width: 10 },
    { width: 16 },
  ];

  const bordered = (cell: ExcelJS.Cell): void => {
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  };

  let row = 1;
  const titleCell = sheet.getCell(row, 1);
  titleCell.value = `${spec.department} ${spec.paperTitle}`.trim();
  titleCell.font = { bold: true, size: 12 };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.mergeCells(row, 1, row, 4);
  row += 2;

  const metaRows: [string, string][] = [
    [`Course: ${spec.course ?? ''}`, `Max. Marks: ${paperMaxMarks(spec.sections)}`],
    [`Subject: ${spec.subject ?? ''}`, `Time: ${spec.time ?? ''}`],
  ];
  for (const [left, right] of metaRows) {
    sheet.getCell(row, 1).value = left;
    sheet.getCell(row, 4).value = right;
    sheet.getCell(row, 1).font = { bold: true };
    sheet.getCell(row, 4).font = { bold: true };
    row += 1;
  }
  row += 1;

  for (const { number, section, options } of normaliseSections(spec)) {
    const head = sheet.getRow(row);
    head.getCell(1).value = `Q${number})`;
    head.getCell(2).value = sectionInstruction(section);
    head.getCell(4).value = `[${sectionTotalMarks(section)}]`;
    for (let index = 1; index <= 4; index += 1) {
      const cell = head.getCell(index);
      cell.font = { bold: true };
      bordered(cell);
    }
    row += 1;

    for (const option of options) {
      const target = sheet.getRow(row);
      target.getCell(1).value = `${option.letter})`;
      target.getCell(2).value = option.text;
      target.getCell(3).value = option.marks;
      for (let index = 1; index <= 4; index += 1) bordered(target.getCell(index));
      target.getCell(1).alignment = { horizontal: 'center' };
      target.getCell(3).alignment = { horizontal: 'center' };
      row += 1;
    }
    for (let index = 1; index <= 4; index += 1) bordered(sheet.getRow(row).getCell(index));
    row += 2;
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

export type QuestionPaperFormat = 'docx' | 'pdf' | 'xlsx';

/** Build the paper in any of the three downloadable formats. */
export async function buildQuestionPaper(
  format: QuestionPaperFormat,
  spec: QuestionPaperSpec
): Promise<Blob> {
  if (!spec.department.trim()) throw new Error('Department is required.');
  if (!spec.paperTitle.trim()) throw new Error('Paper title is required.');
  if (spec.sections.length === 0) throw new Error('Add at least one section.');

  for (const section of spec.sections) {
    if ((section.options?.filter(Boolean)?.length ?? 0) < section.attemptCount) {
      throw new Error(
        `Section ${section.marksPerQuestion}-mark needs at least ${section.attemptCount} question(s) from the Q-Bank.`
      );
    }
  }

  if (format === 'pdf') return buildQuestionPaperPdf(spec);
  if (format === 'xlsx') return buildQuestionPaperXlsx(spec);
  return buildQuestionPaperDocx(spec);
}
