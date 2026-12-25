/** Replace academic-year years in generated Excel files with Settings academic year. */

import ExcelJS from 'exceljs';

const YEAR_CONTEXT = /(EXAMINATION|EXAM|WINTER|SUMMER|VP\s*EXAM\s*CELL|W-|ACADEMIC|SESSION|20\d{2}\s*-\s*20\d{2}|20\d{2}-\d{2})/i;

export function replaceAcademicYearInText(text: string, academicYear: string): string {
  const ay = (academicYear || '').trim();
  if (!ay) return text;
  const yr = ay.match(/(20\d{2})/)?.[1] || ay.match(/(\d{4})/)?.[1] || '';
  let out = text.replace(/20\d{2}\s*-\s*20\d{2}/g, ay).replace(/20\d{2}\s*-\s*\d{2}/g, ay);
  if (yr) {
    out = out.replace(/\b20\d{2}\b/g, (match, offset, full) => {
      const ctx = full.slice(Math.max(0, offset - 30), offset + 30);
      return YEAR_CONTEXT.test(ctx) ? yr : match;
    });
  }
  return out;
}

function replaceCellValue(value: ExcelJS.CellValue, ay: string): ExcelJS.CellValue {
  if (typeof value === 'string') return replaceAcademicYearInText(value, ay);
  if (value && typeof value === 'object') {
    if ('richText' in value) {
      return {
        richText: (value as ExcelJS.CellRichTextValue).richText.map((run) => ({
          ...run,
          text: replaceAcademicYearInText(run.text, ay),
        })),
      };
    }
    if ('text' in value && typeof (value as ExcelJS.CellHyperlinkValue).text === 'string') {
      return { ...value, text: replaceAcademicYearInText((value as ExcelJS.CellHyperlinkValue).text, ay) };
    }
  }
  return value;
}

export function applyAcademicYearToWorkbook(workbook: ExcelJS.Workbook, academicYear?: string): void {
  const ay = (academicYear || '').trim();
  if (!ay) return;
  for (const sheet of workbook.worksheets) {
    sheet.eachRow((row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const next = replaceCellValue(cell.value, ay);
        if (next !== cell.value) cell.value = next;
      });
    });
  }
}

export async function replaceAcademicYearInXlsxBlob(blob: Blob, academicYear?: string): Promise<Blob> {
  const ay = (academicYear || '').trim();
  if (!ay) return blob;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await blob.arrayBuffer());
  applyAcademicYearToWorkbook(wb, ay);
  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
