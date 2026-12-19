/**
 * Import validation.
 *
 * `validateImportRows` is a pure preview: it never touches the database. It
 * converts raw sheet rows into `StudentDraft`s while collecting every problem it
 * finds, so the wizard can show actionable, grouped results.
 *
 * Guarantee: a rejected row is never silently dropped — it always appears in
 * `errors` or `warnings` (or as a duplicate entry).
 */

import type { DuplicateRecord, ImportError, ImportWarning, Student } from '@/types';
import type { StudentDraft } from '@/services/repositories/students';
import { applyMapping, type TargetField } from './mapping';

export interface ImportValidationOptions {
  /**
   * Exclude rows whose roll number duplicates an earlier row (or an existing
   * record). Defaults to `true`, matching the safe "keep first" behaviour.
   */
  skipDuplicates?: boolean;
}

export interface ImportValidationResult {
  /** Data rows considered (blank rows are ignored). */
  totalRows: number;
  /** Rows that will be imported. */
  validRows: number;
  /** Rows that were rejected (missing data or skipped duplicates). */
  invalidRows: number;
  errors: ImportError[];
  warnings: ImportWarning[];
  duplicates: DuplicateRecord[];
  students: StudentDraft[];
}

const REQUIRED_FIELDS: { field: TargetField; label: string }[] = [
  { field: 'registerNumber', label: 'Roll No' },
  { field: 'name', label: 'Student Name' },
  { field: 'className', label: 'Class' },
];

const REGISTER_PATTERN = /^[A-Za-z0-9\-/]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[0-9+\-() ]+$/;

export function validateImportRows(
  rows: Record<string, string>[],
  mapping: Record<string, TargetField | ''>,
  existing: Student[] = [],
  options: ImportValidationOptions = {}
): ImportValidationResult {
  const skipDuplicates = options.skipDuplicates ?? true;

  const errors: ImportError[] = [];
  const warnings: ImportWarning[] = [];
  const duplicates: DuplicateRecord[] = [];
  const students: StudentDraft[] = [];

  const existingByRegister = new Map<string, Student>();
  for (const student of existing) {
    const key = normalizeRegister(student.registerNumber);
    if (key && !existingByRegister.has(key)) existingByRegister.set(key, student);
  }

  const seenLines = new Map<string, number>();
  let totalRows = 0;

  rows.forEach((row, index) => {
    if (isBlankRow(row)) return;

    const line = index + 2; // header occupies spreadsheet line 1
    totalRows += 1;

    const draft = applyMapping(row, mapping, {});
    let importable = true;

    for (const required of REQUIRED_FIELDS) {
      const value = draft[required.field];
      if (typeof value !== 'string' || value.trim() === '') {
        errors.push({
          row: line,
          column: required.label,
          value: '',
          message: `${required.label} is required but was empty.`,
          severity: 'error',
        });
        importable = false;
      }
    }

    const register = draft.registerNumber.trim();

    if (register && !REGISTER_PATTERN.test(register)) {
      warnings.push({
        row: line,
        column: 'Roll No',
        value: register,
        message: 'Roll No contains unusual characters; expected letters, digits, hyphen or slash.',
      });
    }

    if (register) {
      const key = normalizeRegister(register);
      const firstLine = seenLines.get(key);

      if (firstLine !== undefined) {
        duplicates.push({ registerNumber: register, existingId: '', newRowData: row, action: 'skip' });
        warnings.push({
          row: line,
          column: 'Roll No',
          value: register,
          message: `Duplicate Roll No "${register}" (first seen on spreadsheet row ${firstLine}).`,
        });
        if (skipDuplicates) importable = false;
      } else {
        seenLines.set(key, line);
      }

      const match = existingByRegister.get(key);
      if (match) {
        duplicates.push({ registerNumber: register, existingId: match.id, newRowData: row, action: 'skip' });
        warnings.push({
          row: line,
          column: 'Roll No',
          value: register,
          message: `Roll No "${register}" already exists in the database.`,
        });
        if (skipDuplicates) importable = false;
      }
    }

    const email = draft.email;
    if (email && !EMAIL_PATTERN.test(email)) {
      warnings.push({
        row: line,
        column: 'Email',
        value: email,
        message: 'Email does not look valid and was imported as-is.',
      });
    }

    const phone = draft.phone;
    if (phone && (!PHONE_PATTERN.test(phone) || phone.replace(/[^0-9]/g, '').length < 7)) {
      warnings.push({
        row: line,
        column: 'Phone',
        value: phone,
        message: 'Phone number does not look valid and was imported as-is.',
      });
    }

    if (importable) students.push(draft);
  });

  return {
    totalRows,
    validRows: students.length,
    invalidRows: totalRows - students.length,
    errors,
    warnings,
    duplicates,
    students,
  };
}

/** Percentage of rows that will be imported, rounded to a whole number. */
export function dataQualityScore(validRows: number, totalRows: number): number {
  if (totalRows <= 0) return 0;
  return Math.round((validRows / totalRows) * 100);
}

function isBlankRow(row: Record<string, string>): boolean {
  return Object.values(row).every((value) => String(value ?? '').trim() === '');
}

function normalizeRegister(value: string): string {
  return value.trim().toLowerCase();
}
