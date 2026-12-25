/** Load student datasets (imported batches or uploaded files) for document generation. */

import ExcelJS from 'exceljs';
import type { RowContext } from './context';
import { listDatasets, listStudents } from '@/services/repositories/students';
import { listActiveTemplates } from '@/services/repositories/templates';
import type { StudentDataset, DocumentTemplate } from '@/types';

export interface DatasetOption {
  key: string;
  label: string;
  students: Array<{ name: string; className: string; rollNo: string }>;
}

const HEADER_ALIASES = {
  name: ['name', 'studentname', 'fullname', 'candidatename'],
  className: ['class', 'yearcoursemaster', 'course', 'division', 'classname', 'section'],
  rollNo: ['rollno', 'examseatno', 'seatno', 'enrollmentno', 'register', 'rollnumber'],
};

function normalizeHeader(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/[\s._-]/g, '');
}

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    if ('richText' in value) return (value as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('').trim();
    if ('result' in value) return String((value as ExcelJS.CellFormulaValue).result ?? '').trim();
    if ('text' in value) return String((value as ExcelJS.CellHyperlinkValue).text ?? '').trim();
  }
  return String(value).trim();
}

async function parseDatasetTemplate(template: DocumentTemplate): Promise<Array<{ name: string; className: string; rollNo: string }>> {
  const data = template.sourceFileData || '';
  if (!data) return [];
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  // Map header names to column indices using the first non-empty row.
  let headerRowNumber = 1;
  const headerCells: Array<{ col: number; key: string; priority: number }> = [];
  for (let r = 1; r <= Math.min(sheet.rowCount, 10); r++) {
    const row = sheet.getRow(r);
    for (let c = 1; c <= Math.max(row.cellCount, sheet.columnCount); c++) {
      const norm = normalizeHeader(row.getCell(c).value);
      if (!norm) continue;
      for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
        const priority = (aliases as string[]).indexOf(norm);
        if (priority >= 0) headerCells.push({ col: c, key, priority });
      }
    }
    if (headerCells.length > 0) { headerRowNumber = r; break; }
  }
  if (headerCells.length === 0) return [];

  // Keep the best-matching column per field (e.g. "Roll No" over "Enrollment No").
  const bestColumns = new Map<string, { col: number; priority: number }>();
  for (const h of headerCells) {
    const current = bestColumns.get(h.key);
    if (!current || h.priority < current.priority) bestColumns.set(h.key, { col: h.col, priority: h.priority });
  }

  const students: Array<{ name: string; className: string; rollNo: string }> = [];
  for (let r = headerRowNumber + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const fields: Record<string, string> = {};
    for (const [key, best] of bestColumns.entries()) fields[key] = cellText(row.getCell(best.col).value);
    const name = fields.name || '';
    const className = fields.className || '-';
    const rollNo = fields.rollNo || '';
    if (!name && !rollNo) continue;
    students.push({ name: name || rollNo, className, rollNo });
  }
  return students;
}

/** All available student datasets: imported batches + uploaded student database files.
 *  Deduplicated by name so repeated uploads of the same file appear only once
 *  (the active/newest uploaded version wins). */
export async function listDatasetOptions(): Promise<DatasetOption[]> {
  const byName = new Map<string, DatasetOption>();
  const keyFor = (name: string) => name.trim().toLowerCase().replace(/\.(xlsx|xls|csv)$/i, '');

  try {
    const datasets: StudentDataset[] = await listDatasets();
    for (const ds of [...datasets].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))) {
      const { rows } = await listStudents({ datasetId: ds.id }, { pageSize: 10000 });
      const opt: DatasetOption = {
        key: `dataset:${ds.id}`,
        label: `${ds.name} (${ds.totalStudents} students)`,
        students: rows.map((s: any) => ({
          name: s.displayName || s.name || '',
          className: s.className || s.class || s.department + (s.semester ?? '') + 'K' || '-',
          rollNo: s.rollNumber || s.rollNo || s.registerNumber || '',
        })),
      };
      byName.set(keyFor(ds.name), opt);
    }
  } catch { /* ignore */ }

  try {
    const templates = await listActiveTemplates('student_dataset');
    const active = templates
      .filter((t) => t.isActive !== false)
      .sort((a, b) => (b.version ?? 1) - (a.version ?? 1) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    for (const t of active) {
      try {
        const students = await parseDatasetTemplate(t);
        if (students.length === 0) continue;
        const name = t.name || t.sourceFileName || 'Student Database';
        byName.set(keyFor(name), {
          key: `template:${t.id}`,
          label: `${name} (${students.length} students)`,
          students,
        });
      } catch { /* ignore this file */ }
    }
  } catch { /* ignore */ }

  return [...byName.values()];
}

/** Convert dataset students into printable seat rows for selected rooms. */
export function buildDatasetRows(
  students: Array<{ name: string; className: string; rollNo: string }>,
  rooms: Array<{ name: string; id: string; block: string; capacity: number }>,
  seatsPerBench = 2,
  classFilter = ''
): Map<string, RowContext[]> {
  const result = new Map<string, RowContext[]>();
  let cursor = 0;
  const eligible = classFilter
    ? students.filter((s) => s.className.toUpperCase().startsWith(classFilter.toUpperCase()))
    : students;
  for (const room of rooms) {
    const list: RowContext[] = [];
    const capacity = Math.max(1, room.capacity || 40);
    while (cursor < eligible.length && list.length < capacity) {
      const s = eligible[cursor];
      const bench = Math.floor(list.length / seatsPerBench) + 1;
      const seat = (list.length % seatsPerBench) + 1;
      list.push({
        registerNumber: s.rollNo,
        studentName: s.name,
        className: s.className,
        block: room.block,
        room: room.name,
        roomId: room.id,
        bench,
        seat,
        seatNumber: `B${bench}-S${seat}`,
      });
      cursor++;
    }
    result.set(room.name, list);
  }
  return result;
}

/** Every class name found across all uploaded/imported student databases. */
export async function listAllDatasetClassNames(): Promise<string[]> {
  const options = await listDatasetOptions();
  return [...new Set(options.flatMap((o) => o.students.map((s) => s.className).filter(Boolean)))].sort();
}
