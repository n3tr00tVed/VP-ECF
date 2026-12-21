import * as XLSX from 'xlsx';
import type { Timetable, TimetableEntry } from '@/types';
import { newId } from '@/utils/id';

function termFromText(text: string): 'odd' | 'even' {
  return /even/i.test(text) ? 'even' : 'odd';
}

function semesterFromClassLabel(label: string): number {
  const m = label.match(/(\d)\s*K/i);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 6 ? n : 1;
}

function deptFromClassLabel(label: string): string {
  const m = label.match(/Class:\s*([A-Z]{2,3})/i);
  return (m?.[1] ?? 'IF').toUpperCase();
}

function clean(s: string): string {
  return (s || '').replace(/\s+/g, ' ').trim();
}

export async function parseTimetableDocx(file: File): Promise<Omit<Timetable, 'id' | 'createdAt' | 'updatedAt'>[]> {
  const buf = await file.arrayBuffer();
  const PizZip = (await import('pizzip')).default;
  const zip = new PizZip(buf);
  const docXml = zip.file('word/document.xml')?.asText();
  if (!docXml) throw new Error('Could not read Word document.');

  const parser = new DOMParser();
  const xml = parser.parseFromString(docXml, 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  const paragraphs = Array.from(xml.getElementsByTagNameNS(W, 'p')).map((p) => {
    const texts = Array.from(p.getElementsByTagNameNS(W, 't')).map((t) => t.textContent ?? '').join('');
    return clean(texts);
  }).filter(Boolean);

  const tables = Array.from(xml.getElementsByTagNameNS(W, 'tbl')).map((tbl) => {
    const rows = Array.from(tbl.getElementsByTagNameNS(W, 'tr')).map((tr) => {
      const cells = Array.from(tr.getElementsByTagNameNS(W, 'tc')).map((tc) =>
        clean(Array.from(tc.getElementsByTagNameNS(W, 't')).map((t) => t.textContent ?? '').join(''))
      );
      return cells;
    });
    return rows;
  });

  const titleLine = paragraphs.find((p) => /timetable/i.test(p)) ?? file.name.replace(/\.docx$/i, '');
  const termType = termFromText(titleLine);
  const yearMatch = titleLine.match(/(20\d{2}\s*-\s*\d{2,4})/);
  const academicYear = yearMatch?.[1]?.replace(/\s+/g, '') ?? undefined;

  // class labels appear as paragraphs starting with "Class:"
  const classLabels = paragraphs.filter((p) => /^Class\s*:/i.test(p));
  const results: Omit<Timetable, 'id' | 'createdAt' | 'updatedAt'>[] = [];

  // Pair each class label with the next table that looks like a timetable (has Date/Time/Course Code/Course Name)
  const timetableTables = tables.filter((rows) => rows.some((r) => r.some((c) => /date/i.test(c)) && r.some((c) => /course/i.test(c))));
  const count = Math.max(classLabels.length, timetableTables.length);

  for (let i = 0; i < count; i++) {
    const classLabel = classLabels[i] ?? classLabels[0] ?? 'Class: IF1K - A/B/C/D';
    const table = timetableTables[i] ?? [];
    const dept = deptFromClassLabel(classLabel);
    const semester = semesterFromClassLabel(classLabel);
    const rows: TimetableEntry[] = [];
    for (const row of table) {
      const joined = row.join(' ').toLowerCase();
      if (joined.includes('date') && joined.includes('course')) continue; // header
      const [date = '', time = '', courseCode = '', courseName = ''] = row;
      if (![date, time, courseCode, courseName].some((v) => clean(v))) continue;
      rows.push({ id: newId(), date: clean(date), time: clean(time), courseCode: clean(courseCode), courseName: clean(courseName) });
    }
    results.push({
      title: titleLine,
      department: dept,
      semester,
      division: 'A',
      classLabel,
      termType,
      academicYear,
      rows: rows.length ? rows : [{ id: newId(), date: '', time: '', courseCode: '', courseName: '' }],
      createdBy: undefined,
    });
  }

  if (results.length === 0) throw new Error('No timetable tables found in the document.');
  return results;
}

export async function parseTimetableFile(file: File): Promise<Omit<Timetable, 'id' | 'createdAt' | 'updatedAt'>[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) return parseTimetableDocx(file);
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]!];
    const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' }) as any[][];
    const title = clean(String(rows[0]?.[0] ?? file.name));
    const termType = termFromText(title);
    const entries: TimetableEntry[] = [];
    for (const r of rows) {
      const [date, time, courseCode, courseName] = r.map((v) => clean(String(v ?? '')));
      const joined = `${date} ${time} ${courseCode} ${courseName}`.toLowerCase();
      if (!date && !time && !courseCode && !courseName) continue;
      if (joined.includes('date') && joined.includes('course')) continue;
      entries.push({ id: newId(), date, time, courseCode, courseName });
    }
    return [{
      title,
      department: 'IF',
      semester: 1,
      division: 'A',
      classLabel: 'Class: IF1K - A/B/C/D',
      termType,
      academicYear: undefined,
      rows: entries.length ? entries : [{ id: newId(), date: '', time: '', courseCode: '', courseName: '' }],
    }];
  }
  throw new Error('Unsupported timetable file. Upload .docx or .xlsx.');
}
