/** Load student datasets (imported batches or uploaded files) for document generation. */

import ExcelJS from 'exceljs';
import type { RowContext } from './context';
import { listDatasets, listStudents } from '@/services/repositories/students';
import { listTemplates } from '@/services/repositories/templates';
import type { StudentDataset, DocumentTemplate } from '@/types';

export interface DatasetOption {
  key: string;
  label: string;
  students: Array<{ name: string; className: string; rollNo: string }>;
}

function pick(row: ExcelJS.Row, ...names: string[]): string {
  for (const name of names) {
    for (let c = 1; c <= row.cellCount; c++) {
      const header = String(row.getCell(c).value ?? '').trim().toLowerCase().replace(/[\s._-]/g, '');
      if (header === name.toLowerCase().replace(/[\s._-]/g, '')) {
        const val = row.getCell(c).value;
        if (val == null) return '';
        if (typeof val === 'object') {
          if ('richText' in val) return (val as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('').trim();
          if ('result' in val) return String((val as ExcelJS.CellFormulaValue).result ?? '').trim();
          if ('text' in val) return String((val as ExcelJS.CellHyperlinkValue).text ?? '').trim();
        }
        return String(val).trim();
      }
    }
  }
  return '';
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
  const students: Array<{ name: string; className: string; rollNo: string }> = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const name = pick(row, 'Name', 'Student Name', 'StudentName', 'Full Name');
    const className = pick(row, 'Class', 'Year-Course-Master', 'Course', 'Division', 'ClassName');
    const rollNo = pick(row, 'Roll No', 'Exam Seat No', 'Seat No', 'RollNo', 'Enrollment No', 'EnrollmentNo');
    if (!name && !rollNo) continue;
    students.push({ name: name || rollNo, className: className || '-', rollNo: rollNo || '' });
  }
  return students;
}

/** All available student datasets: imported student batches + uploaded student database files. */
export async function listDatasetOptions(): Promise<DatasetOption[]> {
  const options: DatasetOption[] = [];
  try {
    const datasets: StudentDataset[] = await listDatasets();
    for (const ds of datasets) {
      const { rows } = await listStudents({ datasetId: ds.id }, { pageSize: 10000 });
      options.push({
        key: `dataset:${ds.id}`,
        label: `${ds.name} (${ds.totalStudents} students)`,
        students: rows.map((s: any) => ({
          name: s.displayName || s.name || '',
          className: s.className || s.class || s.department + (s.semester ?? '') + 'K' || '-',
          rollNo: s.rollNumber || s.rollNo || s.registerNumber || '',
        })),
      });
    }
  } catch { /* ignore */ }
  try {
    const templates = await listTemplates('student_dataset');
    for (const t of templates) {
      const students = await parseDatasetTemplate(t);
      if (students.length === 0) continue;
      options.push({
        key: `template:${t.id}`,
        label: `${t.name || t.sourceFileName || 'Student Database'} (${students.length} students)`,
        students,
      });
    }
  } catch { /* ignore */ }
  return options;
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

