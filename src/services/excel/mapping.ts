/**
 * Column mapping configuration.
 *
 * A mapping is stored as `sourceColumn -> targetField` (with `''` meaning
 * "not mapped") because the same source column can only feed one target field.
 * The reverse lookup (target -> source) is a presentation concern handled by the
 * import wizard.
 */

import type { ColumnTransform, StudentField } from '@/types';
import type { StudentDraft } from '@/services/repositories/students';

export type TargetField = StudentField;

export interface TargetFieldDefinition {
  value: TargetField;
  label: string;
  required: boolean;
}

/** Internal student fields that an import can populate, in display order. */
export const TARGET_FIELDS: TargetFieldDefinition[] = [
  { value: 'registerNumber', label: 'Roll No', required: true },
  { value: 'name', label: 'Student Name', required: true },
  { value: 'className', label: 'Class', required: true },
  { value: 'division', label: 'Division', required: false },
  { value: 'subject', label: 'Subject', required: false },
  { value: 'department', label: 'Department', required: false },
  { value: 'semester', label: 'Semester', required: false },
  { value: 'section', label: 'Section', required: false },
  { value: 'email', label: 'Email', required: false },
  { value: 'phone', label: 'Phone', required: false },
];

/**
 * Recognised header synonyms. Matching is done on the normalised header text
 * (lowercase, alphanumerics only). The longest matching synonym wins so that
 * "Class Name" resolves to `className` and not to `name`.
 */
const SYNONYMS: { field: TargetField; patterns: string[] }[] = [
  {
    field: 'registerNumber',
    patterns: [
      'registernumber',
      'registrationnumber',
      'registrationno',
      'registerno',
      'regno',
      'rollno',
      'rollnumber',
      'roll',
      'hallticketno',
      'hallticketnumber',
      'hallticket',
    ],
  },
  {
    field: 'name',
    patterns: ['studentname', 'student', 'candidatename', 'candidate', 'fullname', 'name'],
  },
  {
    field: 'className',
    patterns: ['classname', 'class', 'course', 'branch', 'programme', 'program', 'degree'],
  },
  { field: 'division', patterns: ['division', 'div', 'batch'] },
  { field: 'subject', patterns: ['subjectname', 'subject', 'paper'] },
  { field: 'department', patterns: ['department', 'dept'] },
  { field: 'semester', patterns: ['semester', 'sem'] },
  { field: 'section', patterns: ['section', 'sec'] },
  { field: 'email', patterns: ['emailid', 'email', 'mailid', 'mail'] },
  { field: 'phone', patterns: ['phoneno', 'phone', 'mobileno', 'mobile', 'contactno', 'contact'] },
];

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function matchField(header: string): TargetField | '' {
  const text = normalizeHeader(header);
  if (!text) return '';

  let bestField: TargetField | '' = '';
  let bestLength = 0;

  for (const entry of SYNONYMS) {
    for (const pattern of entry.patterns) {
      if ((text === pattern || text.includes(pattern)) && pattern.length > bestLength) {
        bestField = entry.field;
        bestLength = pattern.length;
      }
    }
  }

  return bestField;
}

/** Guess a source-column -> target-field mapping for the given headers. */
export function autoMapColumns(headers: string[]): Record<string, TargetField | ''> {
  const mapping: Record<string, TargetField | ''> = {};
  for (const header of headers) {
    mapping[header] = matchField(header);
  }
  return mapping;
}

/**
 * Apply a mapping (and optional per-field transforms) to one raw row, producing
 * a `StudentDraft`. Empty values are dropped to `undefined` so optional fields
 * are not persisted as blank strings. The first non-empty source wins when two
 * columns are mapped to the same target.
 */
export function applyMapping(
  row: Record<string, string>,
  mapping: Record<string, TargetField | ''>,
  transforms: Partial<Record<TargetField, ColumnTransform>>
): StudentDraft {
  const collected: Partial<Record<TargetField, string>> = {};

  for (const [sourceColumn, targetField] of Object.entries(mapping)) {
    if (!targetField) continue;
    if (collected[targetField] !== undefined) continue;

    const transformed = applyTransform(row[sourceColumn] ?? '', transforms[targetField]);
    if (transformed === '') continue;
    collected[targetField] = transformed;
  }

  return {
    registerNumber: collected.registerNumber ?? '',
    name: collected.name ?? '',
    className: collected.className ?? '',
    division: optional(collected.division),
    subject: optional(collected.subject),
    department: optional(collected.department),
    semester: parseSemester(collected.semester),
    section: optional(collected.section),
    email: optional(collected.email),
    phone: optional(collected.phone),
  };
}

function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function parseSemester(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const digits = value.replace(/[^0-9]/g, '');
  if (!digits) return undefined;
  const parsed = Number.parseInt(digits, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function applyTransform(value: string, transform: ColumnTransform | undefined): string {
  const trimmed = value.trim();
  if (!transform) return trimmed;

  switch (transform.type) {
    case 'uppercase':
      return trimmed.toUpperCase();
    case 'lowercase':
      return trimmed.toLowerCase();
    case 'capitalize':
      return capitalizeWords(trimmed);
    case 'regex_replace': {
      const pattern = transform.params?.pattern;
      if (!pattern) return trimmed;
      try {
        return trimmed.replace(new RegExp(pattern, 'g'), transform.params?.replacement ?? '');
      } catch {
        return trimmed;
      }
    }
    case 'trim':
    case 'custom':
    default:
      return trimmed;
  }
}

function capitalizeWords(value: string): string {
  return value.replace(/\b\w/g, (character) => character.toUpperCase());
}
