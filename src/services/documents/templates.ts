/**
 * Template upload + placeholder detection.
 *
 * Uploaded college templates (DOCX / XLSX / PDF) are stored base64-encoded in
 * IndexedDB together with the placeholders detected inside them and a mapping
 * from those placeholders to the engine's semantic `TemplateFieldKey`s.
 *
 * Detection is best-effort: an unmapped placeholder is left unmapped rather
 * than being guessed onto the wrong field.
 */

import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import PizZip from 'pizzip';
import type {
  DocumentFormat,
  DocumentTemplate,
  DocumentType,
  TemplateField,
  TemplateFieldKey,
  TemplateMapping,
} from '@/types';
import { createTemplate, listTemplates, updateTemplate } from '@/services/repositories/templates';
import { arrayBufferToBase64 } from '@/utils/download';
import {
  FILE_POLICIES,
  inspectZipSafety,
  isMacroEnabledFormat,
  safeBaseName,
  validateUpload,
} from '@/utils/security';
import { TEMPLATE_FIELDS } from './fieldMap';

/** Matches `{{TOKEN}}` and `{TOKEN}` placeholders inside a template part. */
export const PLACEHOLDER_SOURCE = '\\{\\{?\\s*([A-Z_]+)\\s*\\}\\}?';

/** Collect the unique placeholder tokens contained in a piece of text. */
export function extractPlaceholders(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(new RegExp(PLACEHOLDER_SOURCE, 'g'))) {
    const token = match[1];
    if (token) found.add(token);
  }
  return [...found];
}

/**
 * DOCX parts that may carry placeholders. `word/document.xml` is the body;
 * headers/footers are included because college templates frequently print the
 * examination header there (docxtemplater fills them too).
 */
function docxPlaceholderParts(zip: PizZip): string[] {
  return Object.keys(zip.files).filter(
    (name) => name === 'word/document.xml' || /^word\/(header|footer)\d*\.xml$/.test(name)
  );
}

/** Read the placeholder tokens inside a .docx document. */
export async function detectDocxPlaceholders(arrayBuffer: ArrayBuffer): Promise<string[]> {
  try {
    const zip = new PizZip(arrayBuffer);
    const tokens = new Set<string>();
    for (const name of docxPlaceholderParts(zip)) {
      const xml = zip.file(name)?.asText() ?? '';
      for (const token of extractPlaceholders(xml)) tokens.add(token);
    }
    return [...tokens];
  } catch {
    return [];
  }
}

/** Scan every worksheet cell of a .xlsx workbook for placeholder tokens. */
export async function detectXlsxPlaceholders(arrayBuffer: ArrayBuffer): Promise<string[]> {
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(arrayBuffer as ArrayBuffer);
    const tokens = new Set<string>();
    for (const sheet of workbook.worksheets) {
      sheet.eachRow((row) => {
        row.eachCell({ includeEmpty: false }, (cell) => {
          try {
            const raw = cell.text ?? (cell.value == null ? '' : String(cell.value));
            for (const token of extractPlaceholders(String(raw))) tokens.add(token);
          } catch {
            // Skip unreadable cells; detection is best-effort.
          }
        });
      });
    }
    return [...tokens];
  } catch {
    return [];
  }
}

export interface PdfInspection {
  formFields: string[];
  pages: number;
  hasForm: boolean;
}

/**
 * Inspect a PDF template. Encrypted or malformed PDFs are reported as having no
 * form rather than throwing.
 */
export async function detectPdfFields(arrayBuffer: ArrayBuffer): Promise<PdfInspection> {
  try {
    const pdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: false });
    const formFields = pdf.getForm()
      .getFields()
      .map((field) => field.getName());
    return { formFields, pages: pdf.getPageCount(), hasForm: formFields.length > 0 };
  } catch {
    return { formFields: [], pages: 0, hasForm: false };
  }
}

function normaliseToken(token: string): string {
  return token.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Only unambiguous aliases are listed. A token that is not found here stays
 * unmapped so the user maps it explicitly instead of the engine guessing.
 */
const KEY_ALIASES: Record<string, TemplateFieldKey> = {
  COLLEGE: 'COLLEGE_NAME',
  COLLEGENAME: 'COLLEGE_NAME',
  INSTITUTION: 'COLLEGE_NAME',
  INSTITUTIONNAME: 'COLLEGE_NAME',
  UNIVERSITY: 'COLLEGE_NAME',
  COLLEGECODE: 'COLLEGE_CODE',
  INSTITUTECODE: 'COLLEGE_CODE',
  INSTITUTIONCODE: 'COLLEGE_CODE',
  EXAM: 'EXAMINATION_NAME',
  EXAMNAME: 'EXAMINATION_NAME',
  EXAMINATION: 'EXAMINATION_NAME',
  EXAMINATIONNAME: 'EXAMINATION_NAME',
  EXAMDATE: 'EXAM_DATE',
  DATE: 'EXAM_DATE',
  SESSION: 'SESSION',
  ACADEMICYEAR: 'ACADEMIC_YEAR',
  YEAR: 'ACADEMIC_YEAR',
  SEMESTER: 'SEMESTER',
  SEM: 'SEMESTER',
  CLASS: 'CLASS',
  CLASSNAME: 'CLASS',
  DIVISION: 'DIVISION',
  DIV: 'DIVISION',
  ROLL: 'ROLL_NO',
  ROLLNO: 'ROLL_NO',
  ROLLNUMBER: 'ROLL_NO',
  REGISTER: 'ROLL_NO',
  REGISTERNO: 'ROLL_NO',
  REGISTER_NUMBER: 'ROLL_NO',
  REGNO: 'ROLL_NO',
  HALLTICKETNO: 'ROLL_NO',
  NAME: 'STUDENT_NAME',
  STUDENT: 'STUDENT_NAME',
  STUDENTNAME: 'STUDENT_NAME',
  MINROLL: 'MIN_ROLL_NO',
  MINROLLNO: 'MIN_ROLL_NO',
  MAXROLL: 'MAX_ROLL_NO',
  MAXROLLNO: 'MAX_ROLL_NO',
  BLOCK: 'BLOCK_NO',
  BLOCKNO: 'BLOCK_NO',
  ROOM: 'ROOM_NO',
  ROOMNO: 'ROOM_NO',
  ROOMNUMBER: 'ROOM_NO',
  BENCH: 'BENCH_NO',
  BENCHNO: 'BENCH_NO',
  TOTAL: 'TOTAL_STUDENTS',
  TOTALSTUDENTS: 'TOTAL_STUDENTS',
  PAGE: 'PAGE_NUMBER',
  PAGENO: 'PAGE_NUMBER',
  PAGENUMBER: 'PAGE_NUMBER',
  LABEL: 'TEMPLATE_LABEL',
  TEMPLATELABEL: 'TEMPLATE_LABEL',
  SNO: 'S_NO',
  SRNO: 'S_NO',
  SNO_: 'S_NO',
  SERIAL: 'S_NO',
  SERIALNO: 'S_NO',
  SRLNO: 'S_NO',
};

/**
 * Best-effort mapping of a placeholder token onto a semantic field. Returns
 * `undefined` when the token is unfamiliar — never guesses a repeating field.
 */
export function guessKey(token: string): TemplateFieldKey | undefined {
  return KEY_ALIASES[normaliseToken(token)];
}

export interface TemplateInspection {
  sourceFileName: string;
  sourceFileData: string;
  sourceFormat: DocumentFormat;
  detectedPlaceholders: string[];
  fields: TemplateField[];
  mapping: TemplateMapping;
}

function formatForExtension(extension: string): DocumentFormat {
  if (extension === '.docx') return 'docx';
  if (extension === '.xlsx') return 'xlsx';
  if (extension === '.html' || extension === '.htm') return 'html';
  return 'pdf';
}

/**
 * Validate and read a template file, detecting its placeholders and building
 * the initial mapping. Throws a user-facing message when the file is rejected.
 */
export async function inspectTemplateFile(file: File): Promise<TemplateInspection> {
  if (isMacroEnabledFormat(file.name)) {
    throw new Error('Macro-enabled Office files (.docm, .xlsm) are not accepted as templates.');
  }

  const validation = await validateUpload(file, FILE_POLICIES.template);
  if (!validation.ok || !validation.extension) {
    throw new Error(validation.error ?? 'That file cannot be used as a template.');
  }

  const sourceFormat = formatForExtension(validation.extension);
  const arrayBuffer = await file.arrayBuffer();

  // Office templates are ZIP containers. Reject smuggled macros and archives
  // that would expand beyond safe bounds *before* any parser inflates them.
  if (sourceFormat === 'docx' || sourceFormat === 'xlsx') {
    const zip = inspectZipSafety(arrayBuffer);
    if (!zip.ok) throw new Error(zip.error);
  }

  let detectedPlaceholders: string[] = [];
  if (sourceFormat === 'docx') {
    detectedPlaceholders = await detectDocxPlaceholders(arrayBuffer);
  } else if (sourceFormat === 'xlsx') {
    detectedPlaceholders = await detectXlsxPlaceholders(arrayBuffer);
  } else if (sourceFormat === 'html') {
    const text = new TextDecoder().decode(arrayBuffer);
    detectedPlaceholders = extractPlaceholders(text);
  } else {
    detectedPlaceholders = (await detectPdfFields(arrayBuffer)).formFields;
  }

  const mappingFields: Record<string, TemplateFieldKey> = {};
  for (const token of detectedPlaceholders) {
    const key = guessKey(token);
    if (key) mappingFields[token] = key;
  }

  const mappedKeys = new Set<TemplateFieldKey>(Object.values(mappingFields));
  const fields = TEMPLATE_FIELDS.filter((field) => field.required || mappedKeys.has(field.key));

  return {
    sourceFileName: safeBaseName(file.name),
    sourceFileData: arrayBufferToBase64(arrayBuffer),
    sourceFormat,
    detectedPlaceholders,
    fields,
    mapping: { fields: mappingFields },
  };
}

export interface UploadTemplateInput {
  file: File;
  type: DocumentType;
  name: string;
}

/** Validate, inspect and persist a new template version. */
export async function uploadTemplate(input: UploadTemplateInput): Promise<DocumentTemplate> {
  const inspection = await inspectTemplateFile(input.file);
  const name = input.name.trim() || safeBaseName(input.file.name);

  const allOfType = await listTemplates(input.type);
  const existing = allOfType.filter(
    (t) => t.isActive !== false && !t.isProvisional && t.name.trim().toLowerCase() === name.toLowerCase()
  );
  // Exact same file already uploaded — reuse it instead of creating a duplicate.
  const identical = existing.find((t) => t.sourceFileData === inspection.sourceFileData);
  if (identical) return identical;
  const maxVersion = Math.max(0, ...allOfType.map((t) => t.version ?? 1));
  // Same name with a different file: retire older active versions.
  for (const old of existing) await updateTemplate(old.id, { isActive: false, isDefault: false });
  return createTemplate({
    name,
    type: input.type,
    sourceFormat: inspection.sourceFormat,
    sourceFileName: inspection.sourceFileName,
    sourceFileData: inspection.sourceFileData,
    fields: inspection.fields,
    mapping: inspection.mapping,
    detectedPlaceholders: inspection.detectedPlaceholders,
    isDefault: false,
    isActive: true,
    isProvisional: false,
    version: maxVersion + 1,
  });
}
