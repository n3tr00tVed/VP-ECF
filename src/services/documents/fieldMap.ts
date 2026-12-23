/**
 * Semantic field catalogue for document templates.
 *
 * A template placeholder (`{{ROLL_NO}}`, `{{StudentName}}`, an XLSX cell or a
 * PDF form field) is mapped to one of these keys. The document engine then
 * resolves the key from the seating arrangement at generation time.
 */

import type { DocumentFormat, DocumentType, TemplateField, TemplateFieldKey } from '@/types';

/** Every field the engine can resolve, in the order they are offered in the UI. */
export const TEMPLATE_FIELDS: TemplateField[] = [
  { key: 'COLLEGE_NAME', label: 'Institution Name', description: 'Institution name from settings.', required: false },
  { key: 'COLLEGE_CODE', label: 'Institution Code', description: 'Institute code from settings (optional).', required: false },
  { key: 'EXAMINATION_NAME', label: 'Examination Name', description: 'Name of the examination.', required: true },
  { key: 'EXAM_DATE', label: 'Exam Date', description: 'Date of the examination.', required: true },
  { key: 'SESSION', label: 'Session', description: 'Forenoon / afternoon label.', required: false },
  { key: 'ACADEMIC_YEAR', label: 'Academic Year', required: false },
  { key: 'SEMESTER', label: 'Semester', required: false },
  { key: 'CLASS', label: 'Class', required: false },
  { key: 'DIVISION', label: 'Division', required: false },
  { key: 'ROLL_NO', label: 'Roll No', description: 'Student roll / register number.', required: true, repeating: true },
  { key: 'STUDENT_NAME', label: 'Student Name', required: true, repeating: true },
  { key: 'MIN_ROLL_NO', label: 'Minimum Roll No', required: false },
  { key: 'MAX_ROLL_NO', label: 'Maximum Roll No', required: false },
  { key: 'BLOCK_NO', label: 'Block', required: false },
  { key: 'ROOM_NO', label: 'Room', required: true, repeating: true },
  { key: 'BENCH_NO', label: 'Bench No', required: true, repeating: true },
  { key: 'TOTAL_STUDENTS', label: 'Total Students', required: false },
  { key: 'PAGE_NUMBER', label: 'Page Number', required: false },
  { key: 'TEMPLATE_LABEL', label: 'Template Label', required: false },
  { key: 'S_NO', label: 'Serial No', description: '1-based position of the printable row (student or room).', required: false, repeating: true },
];

/** Human label for a document type. */
export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  seating_chart: 'Seating Chart',
  gate_copy: 'Gate Copy',
  door_copy: 'Door Copy',
  attendance_sheet: 'Attendance Sheet',
  question_paper: 'Question Paper',
  supervision_chart: 'Supervision Chart',
  student_dataset: 'Student Database',
  source_file: 'Uploaded Source File',
};

/** Human label for a produced format. */
export const DOCUMENT_FORMAT_LABELS: Record<DocumentFormat, string> = {
  pdf: 'PDF',
  docx: 'Word (.docx)',
  xlsx: 'Excel (.xlsx)',
  html: 'HTML (print-ready)',
};

/** MIME type used when a stored payload is turned back into a Blob. */
export const MIME_BY_FORMAT: Record<DocumentFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html;charset=utf-8',
};

export const EXTENSION_BY_FORMAT: Record<DocumentFormat, string> = {
  pdf: 'pdf',
  docx: 'docx',
  xlsx: 'xlsx',
  html: 'html',
};

/** The canonical placeholder text for a field, e.g. `{{ROLL_NO}}`. */
export function defaultPlaceholderFor(key: TemplateFieldKey): string {
  return `{{${key}}}`;
}

/** Look up the catalogue entry for a key. */
export function fieldByKey(key: TemplateFieldKey): TemplateField | undefined {
  return TEMPLATE_FIELDS.find((field) => field.key === key);
}

/** `Select` options for mapping a placeholder to a semantic field. */
export function templateFieldOptions(): { value: string; label: string }[] {
  return TEMPLATE_FIELDS.map((field) => ({
    value: field.key,
    label: `${field.label} (${field.key})`,
  }));
}
