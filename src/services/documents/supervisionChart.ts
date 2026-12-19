/**
 * Supervision chart exports.
 *
 * All three outputs reproduce the college workbook layout exactly:
 * two worksheets — "Sheet1" (the availability sheet the college makes changes
 * in, left blank for re-editing) and the filled supervision chart with ✓ marks
 * under each date, department blocks in workbook order and the totals row.
 */

import ExcelJS from 'exceljs';
import type { SupervisionAllocation, SupervisionDataset } from '@/types';
import type { ISectionOptions } from 'docx';
import { sanitizeSpreadsheetValue } from '@/utils/security';

/** Mutable element type for assembling a docx section. */
type DocxChild = NonNullable<ISectionOptions['children']>[number];

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Header spellings follow the college workbook verbatim (including "Deparment"). */
const CHART_HEADERS = (dates: string[]): string[] => [
  'Sr. No.',
  'Name of Faculty',
  'Deparment ',
  ...dates,
  'Total N.o of Supervisions',
];

interface ChartRow {
  srNo: number;
  name: string;
  department: string;
  marks: boolean[];
  total: number;
}

interface ChartBlock {
  department: string;
  rows: ChartRow[];
}

/** The latest allocation version for every exam session, sorted by date. */
function latestAllocations(allocations: SupervisionAllocation[]): SupervisionAllocation[] {
  const latest = new Map<string, SupervisionAllocation>();
  for (const allocation of allocations) {
    const current = latest.get(allocation.examSessionId);
    if (!current || allocation.version > current.version) latest.set(allocation.examSessionId, allocation);
  }
  return [...latest.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Compute one row per faculty member: a ✓ under every date label where an
 * allocation has them assigned (room or relief), plus the per-faculty total.
 */
export function buildSupervisionRows(
  dataset: SupervisionDataset,
  allocations: SupervisionAllocation[]
): { title: string; dates: string[]; blocks: ChartBlock[] } {
  const latest = latestAllocations(allocations);
  // dateLabel -> Set of facultyIds who supervise on it (any assignment kind).
  const assigned = new Map<string, Set<string>>();
  for (const allocation of latest) {
    let bucket = assigned.get(allocation.dateLabel);
    if (!bucket) {
      bucket = new Set();
      assigned.set(allocation.dateLabel, bucket);
    }
    for (const entry of allocation.assignments) bucket.add(entry.facultyId);
  }

  const dates = dataset.dates.filter(Boolean);
  const blocks: ChartBlock[] = dataset.departments.map((group) => ({
    department: group.department,
    rows: group.faculties.map((faculty) => {
      const marks = dates.map((label) => assigned.get(label)?.has(faculty.id) ?? false);
      return {
        srNo: faculty.srNo,
        name: faculty.name,
        department: faculty.department,
        marks,
        total: marks.filter(Boolean).length,
      };
    }),
  }));

  return { title: dataset.title.replace(/\s*\n\s*/g, ' ').trim(), dates, blocks };
}

// ---------------------------------------------------------------------------
// Excel — the workbook in the exact college layout
// ---------------------------------------------------------------------------

const CHECK = '✓';
const COLUMN_WIDTH_RATIO = [49, 200, 115];

export async function buildSupervisionChartWorkbook(
  dataset: SupervisionDataset,
  allocations: SupervisionAllocation[]
): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  const rows = buildSupervisionRows(dataset, allocations);

  // Sheet1: the availability sheet (kept blank so the college can re-edit it).
  buildAvailabilitySheet(workbook, dataset);
  // Filled chart with ✓ marks and totals.
  buildChartSheet(workbook, rows);

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

function sheetStyle(sheet: ExcelJS.Worksheet, dates: string[]): number {
  const columnCount = 3 + dates.length + 1;
  COLUMN_WIDTH_RATIO.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });
  for (let index = 0; index < dates.length; index += 1) {
    sheet.getColumn(4 + index).width = 165;
  }
  sheet.getColumn(4 + dates.length).width = 174;
  return columnCount;
}

function titleRow(sheet: ExcelJS.Worksheet, row: number, title: string, columnCount: number): void {
  const cell = sheet.getRow(row).getCell(1);
  cell.value = title;
  sheet.getRow(row).height = 40;
  if (columnCount > 1) {
    sheet.mergeCells(row, 1, row, columnCount);
  }
  cell.font = { bold: true, size: 11, name: 'Calibri' };
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
}

function headerRow(sheet: ExcelJS.Worksheet, row: number, headers: string[]): void {
  const target = sheet.getRow(row);
  headers.forEach((header, index) => {
    const cell = target.getCell(index + 1);
    cell.value = sanitizeSpreadsheetValue(header);
    cell.font = { bold: true, size: 10 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  });
}

function dataRow(sheet: ExcelJS.Worksheet, row: number, chart: ChartRow, dates: string[]): void {
  const target = sheet.getRow(row);
  const values: (string | number)[] = [chart.srNo];
  values.push(sanitizeSpreadsheetValue(chart.name));
  values.push(sanitizeSpreadsheetValue(chart.department));
  chart.marks.forEach((marked) => values.push(marked ? CHECK : ''));
  values.push(chart.total);
  values.forEach((value, index) => {
    const cell = target.getCell(index + 1);
    cell.value = value;
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
    const isMarkColumn = index >= 3 && index < 3 + dates.length;
    const isSerial = index === 0 || index === values.length - 1;
    cell.alignment = {
      horizontal: isMarkColumn || isSerial ? 'center' : 'left',
      vertical: 'middle',
      wrapText: index === 1,
    };
    cell.font = { size: 10, bold: false };
  });
}

function totalRow(sheet: ExcelJS.Worksheet, row: number, block: ChartBlock, dates: string[]): void {
  const target = sheet.getRow(row);
  target.getCell(1).value = 'Total';
  sheet.mergeCells(row, 1, row, 3);
  const counts = dates.map((_, index) => block.rows.filter((entry) => entry.marks[index]).length);
  counts.forEach((count, index) => {
    const cell = target.getCell(4 + index);
    cell.value = count;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  const totalCell = target.getCell(4 + dates.length);
  totalCell.value = block.rows.reduce((sum, entry) => sum + entry.total, 0);
  totalCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let index = 1; index <= 4 + dates.length; index += 1) {
    const cell = target.getCell(index);
    cell.font = { bold: true, size: 10 };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
    cell.alignment = { horizontal: index > 3 ? 'center' : 'left', vertical: 'middle' };
  }
}

function buildAvailabilitySheet(workbook: ExcelJS.Workbook, dataset: SupervisionDataset): void {
  const sheet = workbook.addWorksheet('Sheet1');
  const columnCount = sheetStyle(sheet, dataset.dates);
  titleRow(sheet, 1, dataset.title.replace(/\s*\n\s*/g, ' '), columnCount);
  // The availability template has no total column — blank marks the college fills in.
  headerRow(sheet, 2, ['Sr. No.', 'Name of Faculty', 'Deparment ', ...dataset.dates]);
  let row = 3;
  for (const group of dataset.departments) {
    for (const faculty of group.faculties) {
      const target = sheet.getRow(row);
      [faculty.srNo, sanitizeSpreadsheetValue(faculty.name), sanitizeSpreadsheetValue(faculty.department)].forEach(
        (value, index) => {
          const cell = target.getCell(index + 1);
          cell.value = value;
          cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' },
          };
          cell.font = { size: 10 };
          cell.alignment = { horizontal: index === 0 ? 'center' : 'left', vertical: 'middle', wrapText: index === 1 };
        }
      );
      row += 1;
    }
    row += 1; // spacer between department blocks
  }
}

function buildChartSheet(
  workbook: ExcelJS.Workbook,
  chart: ReturnType<typeof buildSupervisionRows>
): void {
  const sheet = workbook.addWorksheet('Supervision Chart');
  const columnCount = sheetStyle(sheet, chart.dates);
  const headers = CHART_HEADERS(chart.dates);

  let row = 1;
  for (const block of chart.blocks) {
    titleRow(sheet, row, chart.title, columnCount);
    row += 1;
    headerRow(sheet, row, headers);
    row += 1;
    for (const entry of block.rows) {
      dataRow(sheet, row, entry, chart.dates);
      row += 1;
    }
    totalRow(sheet, row, block, chart.dates);
    row += 2;
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export async function buildSupervisionChartPdf(
  dataset: SupervisionDataset,
  allocations: SupervisionAllocation[]
): Promise<Blob> {
  const { default: JsPdf } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable/es');

  const chart = buildSupervisionRows(dataset, allocations);
  const doc = new JsPdf({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Supervision Chart', 14, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(chart.title, 14, 20);

  const head = ['Sr.', 'Name of Faculty', 'Dep.', ...chart.dates, 'Total'];
  const bodyFor = (block: ChartBlock): unknown[][] => [
    ...block.rows.map((entry) => {
      const row: unknown[] = [entry.srNo, entry.name, entry.department, ...entry.marks.map((m) => (m ? '✓' : '')), entry.total];
      return row;
    }),
    [
      { content: 'Total', colSpan: 3, styles: { fontStyle: 'bold' } },
      ...chart.dates.map((_, index) => block.rows.filter((entry) => entry.marks[index]).length),
      block.rows.reduce((sum, entry) => sum + entry.total, 0),
    ],
  ];

  for (const block of chart.blocks) {
    autoTable(doc, {
      head: [head],
      body: bodyFor(block) as never,
      startY: 26,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.5, halign: 'center', overflow: 'linebreak' },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'left', cellWidth: 60 }, 2: { halign: 'left', cellWidth: 20 } },
    });
    doc.addPage();
  }
  doc.deletePage(doc.getNumberOfPages());
  // The trailing blank page keeps every department block on its own page.

  return doc.output('blob');
}

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

export async function buildSupervisionChartDocx(
  dataset: SupervisionDataset,
  allocations: SupervisionAllocation[]
): Promise<Blob> {
  const { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } =
    await import('docx');

  const chart = buildSupervisionRows(dataset, allocations);

  const cell = (text: string, bold = false, alignCenter = true) =>
    new TableCell({
      children: [
        new Paragraph({
          alignment: alignCenter ? AlignmentType.CENTER : AlignmentType.LEFT,
          children: [new TextRun({ text, bold, size: 18 })],
        }),
      ],
    });

  const makeHeaderRow = () =>
    new TableRow({
      tableHeader: true,
      children: ['Sr. No.', 'Name of Faculty', 'Deparment', ...chart.dates, 'Total'].map((header) =>
        cell(header, true)
      ),
    });

  const part: DocxChild[] = [];
  for (const block of chart.blocks) {
    const rows = [makeHeaderRow()];
    rows.push(
      ...block.rows.map(
        (entry) =>
          new TableRow({
            children: [
              cell(String(entry.srNo)),
              cell(entry.name, false, false),
              cell(entry.department),
              ...entry.marks.map((marked) => cell(marked ? CHECK : '')),
              cell(String(entry.total)),
            ],
          })
      )
    );
    const totals = chart.dates.map((_, index) =>
      cell(String(block.rows.filter((entry) => entry.marks[index]).length))
    );
    rows.push(
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 3,
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: 'Total', bold: true, size: 18 })],
              }),
            ],
          }),
          ...totals,
          cell(String(block.rows.reduce((sum, entry) => sum + entry.total, 0)), true),
        ],
      })
    );
    part.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows,
      })
    );
    part.push(new Paragraph({ children: [new TextRun('')] }));
  }

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: 'Supervision Chart', bold: true })],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: chart.title, size: 20 })],
          }),
          new Paragraph({ children: [new TextRun('')] }),
          ...part,
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return new Blob([await blob.arrayBuffer()], { type: DOCX_MIME });
}
