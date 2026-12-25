/**
 * Document generation engine.
 *
 * Single rule: documents are always produced from a *saved* `SeatingArrangement`
 * and are only persisted once the bytes actually exist. Regenerating creates a
 * new document version and never overwrites history.
 *
 * Supported outputs:
 *   - no template / provisional template -> built-in sample layout as HTML,
 *     PDF (jsPDF) or DOCX
 *   - .docx template  -> docxtemplater fill (scalars + `students` loop)
 *   - .xlsx template  -> ExcelJS cell fill with optional repeating row
 *   - .pdf template   -> AcroForm fill and/or coordinate placements
 */

// The package's default entry is a UMD/CommonJS bundle without an `__esModule`
// marker, so its ESM entry point is used instead to keep the default import a
// callable function under Vite's interop.
import autoTable from 'jspdf-autotable/es';
import { jsPDF } from 'jspdf';
import type {
  AppSettings,
  DocumentFormat,
  DocumentTemplate,
  DocumentType,
  ExamSession,
  GeneratedDocument,
  SeatingArrangement,
  TemplateFieldKey,
} from '@/types';
import { getSettings } from '@/services/db';
import { getDocument, nextDocumentVersion, saveDocument } from '@/services/repositories/documents';
import { getExamSession } from '@/services/repositories/exams';
import { getArrangement, getLatestArrangement } from '@/services/repositories/seating';
import { getTemplate } from '@/services/repositories/templates';
import { logAudit } from '@/services/audit';
import { arrayBufferToBase64, blobToArrayBuffer, downloadBlob, sanitizeFileName } from '@/utils/download';
import { buildStoragePath, downloadFileFromStorage, isFileStorageConfigured, uploadFileToStorage } from '@/services/fileStorage';
import { formatDate } from '@/utils/format';
import { institutionDocumentHeading } from '@/utils/institution';
import { sanitizeSpreadsheetValue } from '@/utils/security';
import { buildRows, naturalCompare, resolveField, type FieldMeta, type RowContext, type RowFilterOptions } from './context';
import { DOCUMENT_TYPE_LABELS, EXTENSION_BY_FORMAT, MIME_BY_FORMAT, TEMPLATE_FIELDS } from './fieldMap';
import { buildDocxFromRows, fillDocxTemplate } from './docx';
import { fillPdfTemplate } from './pdf';
import { renderProvisionalHtml } from './provisionalHtml';
import { buildXlsxFromRows, fillXlsxTemplate } from './xlsx';
import { buildDoorCopyWorkbook } from './doorCopy';
import { buildAttendanceSheetWorkbook } from './attendanceSheet';
import { buildGateCopyDocx } from './gateCopyDocx';
import { COLLEGE_DOOR_COPY_FORMAT_ID } from './bundledFormats';

/** Formats offered in the workspace for downloads and provisional layouts. */
export type ProvisionalFormat = Extract<DocumentFormat, 'html' | 'pdf' | 'docx' | 'xlsx'>;

export interface GenerateDocumentInput {
  exam: ExamSession;
  settings: AppSettings;
  arrangement: SeatingArrangement;
  type: DocumentType;
  /** Uploaded college template. Omit (or pass a provisional one) for the sample layout. */
  template?: DocumentTemplate;
  filters?: RowFilterOptions;
  generatedBy: string;
  /** Output for provisional layouts only; real templates define their own format. */
  format?: ProvisionalFormat;
}

export interface GeneratedDocumentResult {
  document: GeneratedDocument;
  blob: Blob;
}

// ---------------------------------------------------------------------------
// Binary helpers
// ---------------------------------------------------------------------------

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bytes = base64ToUint8Array(base64);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}

// ---------------------------------------------------------------------------
// Provisional PDF (jsPDF)
// ---------------------------------------------------------------------------

interface ProvisionalTable {
  head: string[];
  body: (string | number)[][];
}

const CHART_COLUMNS = ['Block', 'Room', 'Bench', 'Roll No', 'Student Name', 'Class'];
const LIST_COLUMNS = ['S.No', 'Roll No', 'Student Name', 'Class', 'Block', 'Room', 'Bench'];
const ATTENDANCE_COLUMNS = ['Sr No', 'Bench No', 'Roll No', 'Student Name', 'Class', 'Signature'];

/** The S.No list used by gate copy / door copy (and the question-paper record gap). */
function listTable(rows: RowContext[]): ProvisionalTable {
  return {
    head: LIST_COLUMNS,
    body: rows.map((row, index) => [
      index + 1,
      row.registerNumber,
      row.studentName,
      row.className,
      row.block,
      row.room,
      row.bench,
    ]),
  };
}

const PROVISIONAL_TABLES: Record<DocumentType, (rows: RowContext[]) => ProvisionalTable> = {
  seating_chart: (rows) => ({
    head: CHART_COLUMNS,
    body: rows.map((row) => [
      row.block,
      row.room,
      row.bench,
      row.registerNumber,
      row.studentName,
      row.className,
    ]),
  }),
  gate_copy: listTable,
  door_copy: listTable,
  attendance_sheet: (rows) => ({
    head: ATTENDANCE_COLUMNS,
    body: rows.map((row, index) => [
      index + 1,
      row.bench,
      row.registerNumber,
      row.studentName,
      row.className,
      '',
    ]),
  }),
  // Question papers are generated by the dedicated questionPaper service and
  // never pass through the seating-arrangement engine; this table only keeps
  // the Record type exhaustive.
  question_paper: listTable,
  // Supervision charts are generated by the dedicated supervision module;
  // this keeps the Record type exhaustive.
  supervision_chart: (rows) => ({
    head: CHART_COLUMNS,
    body: rows.map((row) => [
      row.block,
      row.room,
      row.bench,
      row.registerNumber,
      row.studentName,
      row.className,
    ]),
  }),
  student_dataset: listTable,
  source_file: listTable,
};

/** Build a real PDF from the sample layout when no template is available. */
function buildProvisionalPdf(type: DocumentType, rows: RowContext[], meta: FieldMeta): Blob {
  const landscape = type === 'seating_chart';
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const scope = [
    institutionDocumentHeading(meta.settings),
    formatDate(meta.exam.date),
    `Session ${meta.exam.session}`,
    meta.settings.defaultAcademicYear || meta.exam.academicYear || '',
  ];
  if (meta.block) scope.push(`Block ${meta.block}`);
  if (meta.room) scope.push(`Room ${meta.room}`);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`${DOCUMENT_TYPE_LABELS[type]} — ${meta.exam.name}`, 12, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(90);
  doc.text(scope.join('  ·  '), 12, 19.5);

  doc.setTextColor(180, 30, 30);
  doc.setFontSize(7.5);
  doc.text('Sample layout — replace with the official college template', 12, 24);
  doc.setTextColor(20);

  const table = PROVISIONAL_TABLES[type](rows);

  autoTable(doc, {
    startY: 28,
    head: [table.head],
    body: table.body,
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 1.2, overflow: 'linebreak', textColor: 30 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
    margin: { top: 28, left: 10, right: 10, bottom: 14 },
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(`Sample layout · ${rows.length} student(s)`, 12, pageHeight - 7);
    doc.text(`Page ${page} of ${pages}`, pageWidth - 12, pageHeight - 7, { align: 'right' });
  }
  doc.setTextColor(0);

  return doc.output('blob');
}

// ---------------------------------------------------------------------------
// Template data
// ---------------------------------------------------------------------------

/**
 * One printable room summary for room-grid documents (e.g. college gate-copy
 * tables that list one row per room). Carries ready-resolved values so a
 * template `{{#rooms}} … {{/rooms}}` loop can print them directly.
 */
export interface RoomSummary {
  S_NO: number;
  ROOM_NO: string;
  BLOCK_NO: string;
  CLASS: string;
  MIN_ROLL_NO: string;
  MAX_ROLL_NO: string;
  TOTAL_STUDENTS: number;
  BENCHES: number;
}

/**
 * Group printable rows into per-room summaries, ordered room → as sorted.
 * Roll ranges use natural ordering so "2" < "10" < "A100".
 */
export function buildRoomSummaries(rows: RowContext[]): RoomSummary[] {
  const byRoom = new Map<string, {
    room: string;
    block: string;
    classes: Set<string>;
    benches: Set<number>;
    min: string;
    max: string;
    count: number;
  }>();

  for (const row of rows) {
    let entry = byRoom.get(row.roomId);
    if (!entry) {
      entry = {
        room: row.room,
        block: row.block,
        classes: new Set(),
        benches: new Set(),
        min: '',
        max: '',
        count: 0,
      };
      byRoom.set(row.roomId, entry);
    }
    entry.classes.add(row.className);
    entry.benches.add(row.bench);
    entry.count += 1;
    if (!entry.min || naturalCompare(row.registerNumber, entry.min) < 0) entry.min = row.registerNumber;
    if (!entry.max || naturalCompare(row.registerNumber, entry.max) > 0) entry.max = row.registerNumber;
  }

  return [...byRoom.entries()]
    .sort(([, a], [, b]) => naturalCompare(a.room, b.room))
    .map(([, entry], index) => ({
      S_NO: index + 1,
      ROOM_NO: entry.room,
      BLOCK_NO: entry.block,
      CLASS: [...entry.classes].sort((a, b) => a.localeCompare(b)).join('/'),
      MIN_ROLL_NO: entry.min,
      MAX_ROLL_NO: entry.max,
      TOTAL_STUDENTS: entry.count,
      BENCHES: entry.benches.size,
    }));
}

/**
 * Assemble the substitution map handed to DOCX/PDF templates: scalar values,
 * the template's own placeholder tokens, the repeating `students` array
 * (each entry carrying both row properties and resolved field keys) and the
 * `rooms` array for room-grid templates.
 */
export function buildTemplateData(
  rows: RowContext[],
  meta: FieldMeta,
  template: DocumentTemplate
): Record<string, unknown> {
  const tokens = new Set<string>([
    ...template.detectedPlaceholders,
    ...Object.keys(template.mapping.fields),
  ]);

  const rowValues = (row: RowContext | undefined): Record<string, unknown> => {
    const record: Record<string, unknown> = row ? { ...row } : {};
    for (const field of TEMPLATE_FIELDS) {
      record[field.key] = resolveField(field.key, row, meta);
    }
    for (const token of tokens) {
      const key: TemplateFieldKey | undefined = template.mapping.fields[token];
      if (key) record[token] = resolveField(key, row, meta);
    }
    return record;
  };

  const students = rows.map((row) => rowValues(row));
  const roomSummaries = buildRoomSummaries(rows);
  const rooms = roomSummaries.map((room, index) => ({
    ...room,
    S_NO: index + 1,
    // Room-scoped resolution of every token the template may use inside the
    // loop: `{{ROOM_NO}}`, `{{CLASS}}`, `{{TOTAL_STUDENTS}}` … prefer the room
    // value over the document scope while inside `{{#rooms}}`.
    EXAMINATION_NAME: resolveField('EXAMINATION_NAME', undefined, meta),
    EXAM_DATE: resolveField('EXAM_DATE', undefined, meta),
    SESSION: resolveField('SESSION', undefined, meta),
    COLLEGE_NAME: resolveField('COLLEGE_NAME', undefined, meta),
    COLLEGE_CODE: resolveField('COLLEGE_CODE', undefined, meta),
    TEMPLATE_LABEL: meta.templateLabel ?? '',
  }));
  return {
    ...rowValues(undefined),
    students,
    rows: students,
    students_count: students.length,
    rooms,
    rooms_count: rooms.length,
  };
}

// ---------------------------------------------------------------------------
// File production
// ---------------------------------------------------------------------------

interface ProduceInput {
  type: DocumentType;
  template?: DocumentTemplate;
  rows: RowContext[];
  meta: FieldMeta;
  format?: ProvisionalFormat;
}

async function produceFile(input: ProduceInput): Promise<{ blob: Blob; format: DocumentFormat }> {
  const { type, template, rows, meta } = input;

  // The bundled college Door Copy is generated through the dedicated
  // college-format builder: its bench/COURSE/ROLL NO ladder does not fit the
  // single-repeating-row template filler, and the layout must stay exact.
  if (type === 'door_copy' && template && !template.isProvisional && template.sourceFileName === COLLEGE_DOOR_COPY_FORMAT_ID) {
    return { blob: await buildDoorCopyWorkbook(rows, meta), format: 'xlsx' };
  }

  if (template && !template.isProvisional) {
    if (!template.sourceFileData) {
      throw new Error('Format not uploaded. Please upload the required format/template and try again.');
    }
    const hasMapping = Boolean(
      template.mapping && (
        (template.mapping.fields && Object.keys(template.mapping.fields).length > 0) ||
        (template.mapping.pdfFields && Object.keys(template.mapping.pdfFields).length > 0)
      )
    );
    const source = base64ToArrayBuffer(template.sourceFileData);

    // Known college formats (unmapped): reproduce using format-specific builders.
    // Uploaded templates with a field mapping are filled as-is to preserve their format.
    if (type === 'door_copy' && template.sourceFormat === 'xlsx' && !hasMapping) {
      return { blob: await buildDoorCopyWorkbook(rows, meta), format: 'xlsx' };
    }
    if (type === 'attendance_sheet' && template.sourceFormat === 'xlsx' && !hasMapping) {
      return { blob: await buildAttendanceSheetWorkbook(rows, meta), format: 'xlsx' };
    }
    if (type === 'gate_copy') {
      return { blob: await buildGateCopyDocx(rows, meta), format: 'docx' };
    }

    if (template.sourceFormat === 'docx') {
      if (hasMapping) return { blob: await fillDocxTemplate(source, buildTemplateData(rows, meta, template)), format: 'docx' };
      // No mapping: generate a docx using the provided data (format-specific fallback not available).
      throw new Error('Format uploaded but mapping is missing for this DOCX template. Please map template fields.');
    }
    if (template.sourceFormat === 'xlsx') {
      if (hasMapping) return { blob: await fillXlsxTemplate(source, rows, template.mapping, meta), format: 'xlsx' };
      throw new Error('Format uploaded but mapping is missing for this XLSX template. Please map template fields.');
    }
    if (template.sourceFormat === 'pdf') {
      if (hasMapping) return { blob: await fillPdfTemplate(source, buildTemplateData(rows, meta, template), template.mapping.pdfFields), format: 'pdf' };
      throw new Error('Format uploaded but mapping is missing for this PDF template. Please map template fields.');
    }
    throw new Error('Unsupported uploaded format. Please upload a valid .xlsx, .docx, or .pdf template.');
  }

  // No template selected/provided
  if (!template || template.isProvisional) {
    // Allow format-specific generation for known document types.
    if (type === 'door_copy') return { blob: await buildDoorCopyWorkbook(rows, meta), format: 'xlsx' };
    if (type === 'attendance_sheet') return { blob: await buildAttendanceSheetWorkbook(rows, meta), format: 'xlsx' };
    if (type === 'gate_copy') return { blob: await buildGateCopyDocx(rows, meta), format: 'docx' };
    if (type === 'seating_chart') return { blob: await buildGateCopyDocx(rows, meta), format: 'docx' };
    throw new Error('Format not uploaded/selected. Please upload and select the required format template.');
  }

  const desired = input.format ?? 'html';
  if (desired === 'pdf') {
    return { blob: buildProvisionalPdf(type, rows, meta), format: 'pdf' };
  }
  if (desired === 'docx') {
    const blob = await buildDocxFromRows(type, rows, { exam: meta.exam, settings: meta.settings });
    return { blob, format: 'docx' };
  }
  if (desired === 'xlsx') {
    const blob = await buildXlsxFromRows(type, rows, meta);
    return { blob, format: 'xlsx' };
  }
  const html = renderProvisionalHtml(type, meta);
  return { blob: new Blob([html], { type: MIME_BY_FORMAT.html }), format: 'html' };
}

function buildFileName(input: {
  exam: ExamSession;
  type: DocumentType;
  filters: RowFilterOptions;
  version: number;
  format: DocumentFormat;
}): string {
  const parts = [input.exam.name, DOCUMENT_TYPE_LABELS[input.type]];
  if (input.filters.block) parts.push(`Block ${input.filters.block}`);
if (input.filters.rooms && input.filters.rooms.length > 0) parts.push(input.filters.rooms.length === 1 ? `Room ${input.filters.rooms[0]}` : `Rooms ${input.filters.rooms.join(' ')}`);
  else if (input.filters.room) parts.push(`Room ${input.filters.room}`);
  if (input.filters.className) parts.push(input.filters.className);
  parts.push(`v${input.version}`);
  return sanitizeFileName(`${parts.join(' ')}.${EXTENSION_BY_FORMAT[input.format]}`);
}

function cleanFilter(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Produce, persist and return a document built from the given arrangement. */
export async function generateDocument(input: GenerateDocumentInput): Promise<GeneratedDocumentResult> {
  const { exam, settings, arrangement, type, template, generatedBy } = input;
  const cleanRooms = (input.filters?.rooms || []).map((r) => (r ?? '').trim()).filter(Boolean);
  const filters: RowFilterOptions = {
    block: cleanFilter(input.filters?.block),
    blocks: (input.filters?.blocks || []).map((b) => (b ?? '').trim()).filter(Boolean),
    room: cleanFilter(input.filters?.room),
    rooms: cleanRooms.length > 0 ? cleanRooms : undefined,
    className: cleanFilter(input.filters?.className),
    minRollNo: cleanFilter(input.filters?.minRollNo),
    maxRollNo: cleanFilter(input.filters?.maxRollNo),
  };

  const rows = buildRows(arrangement, filters);
  if (rows.length === 0) {
    throw new Error('No students match the selected filters.');
  }

  const meta: FieldMeta = {
    exam,
    settings,
    rows,
    block: filters.block,
    blocks: filters.blocks,
    room: filters.rooms?.length ? filters.rooms[0] : filters.room,
    rooms: filters.rooms,
    templateLabel: template?.name,
  };

  const produced = await produceFile({ type, template, rows, meta, format: input.format });

  const documentVersion = await nextDocumentVersion(exam.id, type, {
    block: filters.block,
    room: filters.rooms?.length ? filters.rooms.join(',') : filters.room,
    className: filters.className,
  });

  const fileName = buildFileName({ exam, type, filters, version: documentVersion, format: produced.format });
  const fileData = arrayBufferToBase64(await blobToArrayBuffer(produced.blob));
  let storagePath: string | undefined;
  if (isFileStorageConfigured()) {
    try {
      storagePath = await uploadFileToStorage(
        buildStoragePath(`documents/${exam.id}/${type}`, fileName),
        produced.blob
      );
    } catch (e) {
      // Storage upload failed; keep base64 payload as the source of truth.
      console.warn('[documents] Storage upload failed, keeping inline payload:', e);
    }
  }

  const document = await saveDocument({
    templateId: template?.id ?? `provisional-${type}`,
    templateName: template?.name ?? 'Sample layout',
    templateVersion: template?.version ?? 1,
    examSessionId: exam.id,
    arrangementId: arrangement.id,
    sourceSeatingVersion: arrangement.version,
    type,
    format: produced.format,
    fileName,
    fileSize: produced.blob.size,
    fileData,
    storagePath,
    block: filters.block,
    room: filters.room,
    className: filters.className,
    minRollNo: filters.minRollNo,
    maxRollNo: filters.maxRollNo,
    status: 'current',
    generatedBy,
  });

  await logAudit({
    userId: generatedBy,
    action: 'generate',
    entityType: 'document',
    entityId: document.id,
    metadata: {
      type,
      format: produced.format,
      documentVersion,
      sourceSeatingVersion: arrangement.version,
      studentCount: rows.length,
    },
  });

  return { document, blob: produced.blob };
}

/**
 * Regenerate a document as a *new* version. The newest seating arrangement is
 * preferred so the regeneration clears an "outdated" flag; if none exists the
 * arrangement the document was originally built from is used.
 */
export async function regenerateDocument(id: string): Promise<GeneratedDocumentResult> {
  const existing = await getDocument(id);
  if (!existing) throw new Error('That document no longer exists.');

  const exam = await getExamSession(existing.examSessionId);
  if (!exam) throw new Error('The examination for this document no longer exists.');

  const settings = await getSettings();
  const arrangement = await resolveArrangement(existing);
  const template = existing.templateId.startsWith('provisional-')
    ? undefined
    : await getTemplate(existing.templateId);

  // A sample-layout document remembers the output the user originally asked for.
  const provisionalFormat: ProvisionalFormat | undefined =
    existing.format === 'pdf' || existing.format === 'docx' || existing.format === 'xlsx' || existing.format === 'html'
      ? existing.format
      : undefined;

  return generateDocument({
    exam,
    settings,
    arrangement,
    type: existing.type,
    template,
    format: provisionalFormat,
    filters: {
      block: existing.block,
      room: existing.room,
      className: existing.className,
      minRollNo: existing.minRollNo,
      maxRollNo: existing.maxRollNo,
    },
    generatedBy: existing.generatedBy,
  });
}

async function resolveArrangement(document: GeneratedDocument): Promise<SeatingArrangement> {
  const latest = await getLatestArrangement(document.examSessionId);
  if (latest) return latest;
  const source = await getArrangement(document.arrangementId);
  if (source) return source;
  throw new Error('No seating arrangement is available for this examination.');
}

/** Turn a stored document back into a Blob (used by download and preview). */
export function documentBlob(document: GeneratedDocument): Blob {
  return new Blob([base64ToArrayBuffer(document.fileData)], { type: MIME_BY_FORMAT[document.format] });
}

/** The printable HTML of an HTML document, or `undefined` for binary formats. */
export function documentHtml(document: GeneratedDocument): string | undefined {
  if (document.format !== 'html') return undefined;
  try {
    return new TextDecoder().decode(base64ToUint8Array(document.fileData));
  } catch {
    return undefined;
  }
}

/** Download a previously generated document from its stored payload. */
export async function downloadDocument(document: GeneratedDocument): Promise<void> {
  if (document.fileData) {
    downloadBlob(documentBlob(document), document.fileName);
    return;
  }
  if (document.storagePath) {
    const blob = await downloadFileFromStorage(document.storagePath);
    downloadBlob(blob, document.fileName);
    return;
  }
  throw new Error('Document file is not available.');
}

/**
 * Download an existing generated document in a *different* office format.
 *
 * The stored payload is in the document's original format; for any other format
 * the bytes are rebuilt read-only from the document's source arrangement
 * (its original seating version is preferred — no new version is created and no
 * audit entry is emitted, so the arrangement's immutability is preserved).
 * Provisional builders are used, so the provisional-labelling invariant holds.
 */
export async function downloadDocumentAs(
  document: GeneratedDocument,
  format: DocumentFormat
): Promise<void> {
  // Fast path: the requested format is exactly what was stored.
  if (format === document.format) {
    downloadDocument(document);
    return;
  }

  const exam = await getExamSession(document.examSessionId);
  if (!exam) throw new Error('The examination for this document no longer exists.');

  const settings = await getSettings();
  let arrangement: SeatingArrangement | undefined;
  try {
    arrangement = await getArrangement(document.arrangementId);
  } catch {
    arrangement = undefined;
  }
  if (!arrangement) {
    try {
      arrangement = await resolveArrangement(document);
    } catch {
      throw new Error('No seating arrangement is available for this examination.');
    }
  }

  const filters: RowFilterOptions = {
    block: document.block,
    room: document.room,
    className: document.className,
    minRollNo: document.minRollNo,
    maxRollNo: document.maxRollNo,
  };
  const rows = buildRows(arrangement, filters);
  if (rows.length === 0) throw new Error('No students match the selected filters.');

  // Rebuild in the requested format via the provisional path (template bypassed
  // deliberately so conversion never locks us to one source format).
  const meta: FieldMeta = {
    exam,
    settings,
    rows,
    block: document.block,
    room: document.room,
    templateLabel: 'Sample layout',
  };

  const produced = await produceFile({
    type: document.type,
    template: undefined,
    rows,
    meta,
    format: format as ProvisionalFormat,
  });

  const fileName = buildFileName({
    exam,
    type: document.type,
    filters,
    version: document.documentVersion,
    format: produced.format,
  });
  downloadBlob(produced.blob, fileName);
}

/** Uploaded template payload as a Blob, for "download original". */
export function templateFileBlob(template: DocumentTemplate): Blob | undefined {
  if (!template.sourceFileData) return undefined;
  return new Blob([base64ToArrayBuffer(template.sourceFileData)], { type: MIME_BY_FORMAT[template.sourceFormat] });
}

/** Original filename of an uploaded template, falling back to its name. */
export function templateFileName(template: DocumentTemplate): string {
  return (
    template.sourceFileName ??
    sanitizeFileName(`${template.name}.${EXTENSION_BY_FORMAT[template.sourceFormat]}`)
  );
}

function sanitizePrintableHtml(html: string): string {
  // Defense-in-depth: strip executable content before writing to a new window.
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    doc.querySelectorAll('script, iframe, object, embed, link[rel="import"], meta[http-equiv="refresh"]').forEach((n) => n.remove());
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        const value = (attr.value || '').toLowerCase().trim();
        if (name.startsWith('on') || value.startsWith('javascript:') || value.startsWith('vbscript:') || value.startsWith('data:text/html')) {
          el.removeAttribute(attr.name);
        }
      }
    });
    const meta = doc.createElement('meta');
    meta.setAttribute('http-equiv', 'Content-Security-Policy');
    meta.setAttribute('content', "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;");
    doc.head?.prepend(meta);
    return '<!doctype html>\n' + doc.documentElement.outerHTML;
  } catch {
    return `<!doctype html><html><head><meta charset="utf-8"></head><body><pre>${html.replace(/[&<>]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c] as string))}</pre></body></html>`;
  }
}

/** Open the printable HTML in a new window and trigger the print dialog. */
export function openPrintView(html: string): void {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    throw new Error('The print view was blocked. Allow pop-ups for this site and try again.');
  }
  // The generated document never needs to reach back into the app window.
  printWindow.opener = null;
  const safe = sanitizePrintableHtml(html);
  printWindow.document.open();
  printWindow.document.write(safe);
  printWindow.document.close();
  printWindow.focus();
  window.setTimeout(() => printWindow.print(), 300);
}

const CSV_HEADERS = [
  'S.No',
  'Roll No',
  'Student Name',
  'Class',
  'Division',
  'Block',
  'Room',
  'Bench',
];

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Export the printable rows as a spreadsheet-safe CSV file. */
export function exportCsv(rows: RowContext[], fileName: string): void {
  const lines = [
    CSV_HEADERS,
    ...rows.map((row, index) => [
      String(index + 1),
      row.registerNumber,
      row.studentName,
      row.className,
      row.division ?? '',
      row.block,
      row.room,
      String(row.bench),
    ]),
  ];

  const csv = lines
    .map((cells) => cells.map((cell) => csvCell(sanitizeSpreadsheetValue(cell))).join(','))
    .join('\r\n');

  downloadBlob(
    new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }),
    sanitizeFileName(fileName)
  );
}
