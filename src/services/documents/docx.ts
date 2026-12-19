/**
 * DOCX filling.
 *
 * The uploaded .docx is treated as a plain docxtemplater template: scalar tags
 * (`{{EXAMINATION_NAME}}`) are resolved from the document scope and repeating
 * student tags live inside a `{{#students}} … {{/students}}` loop.
 *
 * `data` therefore contains:
 *   - scalar values keyed by `TemplateFieldKey`
 *   - the detected placeholder tokens, so a template written with its own tag
 *     names keeps working
 *   - `students`: one object per student row, carrying both the row properties
 *     (`registerNumber`, `studentName`, …) and every resolved field key
 */

import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import type { AppSettings, DocumentType, ExamSession } from '@/types';
import { institutionDocumentHeading } from '@/utils/institution';
import { DOCUMENT_TYPE_LABELS } from './fieldMap';
import type { RowContext } from './context';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Fill a .docx template with scalar values and an optional `students` array. */
export async function fillDocxTemplate(
  arrayBuffer: ArrayBuffer,
  data: Record<string, unknown>
): Promise<Blob> {
  const zip = new PizZip(arrayBuffer);
  const document = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
    delimiters: { start: '{{', end: '}}' },
  });

  document.render(data);

  const output = document.toArrayBuffer();
  return new Blob([output], { type: DOCX_MIME });
}

export interface BuildDocxMeta {
  exam: ExamSession;
  settings: AppSettings;
  /** Overrides the heading derived from the document type. */
  title?: string;
}

interface DocxColumn {
  header: string;
  value: (row: RowContext, index: number) => string;
}

const DOCX_COLUMNS: DocxColumn[] = [
  { header: 'S.No', value: (_row, index) => String(index + 1) },
  { header: 'Roll No', value: (row) => row.registerNumber },
  { header: 'Student Name', value: (row) => row.studentName },
  { header: 'Class', value: (row) => row.className },
  { header: 'Block', value: (row) => row.block },
  { header: 'Room', value: (row) => row.room },
  { header: 'Bench', value: (row) => String(row.bench) },
];

/**
 * Build a minimal Word document from the printable rows. Used when the user
 * asks for a .docx output but no college template has been uploaded yet — the
 * result is clearly a sample, not the official format.
 */
export async function buildDocxFromRows(
  type: DocumentType,
  rows: RowContext[],
  meta: BuildDocxMeta
): Promise<Blob> {
  const {
    AlignmentType,
    Document: DocxDocument,
    HeadingLevel,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun,
  } = await import('docx');

  const cell = (text: string, bold = false) =>
    new TableCell({
      children: [new Paragraph({ children: [new TextRun({ text, bold, size: 18 })] })],
    });

  const header = new TableRow({
    tableHeader: true,
    children: DOCX_COLUMNS.map((column) => cell(column.header, true)),
  });

  const body = rows.map(
    (row, index) => new TableRow({ children: DOCX_COLUMNS.map((column) => cell(column.value(row, index))) })
  );

  const document = new DocxDocument({
    sections: [
      {
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: institutionDocumentHeading(meta.settings), bold: true })],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({ text: `${meta.title ?? DOCUMENT_TYPE_LABELS[type]} — ${meta.exam.name}`, bold: true }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({
                text: `Sample layout — replace with the official college template · ${rows.length} student(s)`,
                italics: true,
                size: 16,
              }),
            ],
          }),
          new Paragraph({ children: [new TextRun('')] }),
          new Table({ rows: [header, ...body] }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(document);
  return new Blob([await blob.arrayBuffer()], { type: DOCX_MIME });
}
