import type { Timetable } from '@/types';
import { useSettingsStore } from '@/stores/useSettingsStore';

function safeName(name: string): string {
  return name.replace(/[^a-z0-9-_]+/gi, '_').replace(/_+/g, '_').slice(0, 80) || 'timetable';
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}


async function loadTemplateDocx(department: string): Promise<ArrayBuffer> {
  const dept = (department || 'IF').toUpperCase();
  const name = dept === 'CO' ? 'CO' : dept === 'TE' || dept === 'EJ' ? 'TE' : 'IF';
  const base = (import.meta as any).env?.BASE_URL || '/';
  const res = await fetch(`${base}timetable-templates/${name}.docx`);
  if (!res.ok) throw new Error(`Timetable format template not found for ${name}.`);
  return await res.arrayBuffer();
}

function setCellText(cell: Element, text: string, W: string): void {
  const doc = cell.ownerDocument!;
  const p = cell.getElementsByTagNameNS(W, 'p')[0] ?? cell.appendChild(doc.createElementNS(W, 'w:p'));
  // remove existing runs
  const runs = Array.from(p.getElementsByTagNameNS(W, 'r'));
  runs.forEach((r) => r.parentNode?.removeChild(r));
  const r = doc.createElementNS(W, 'w:r');
  const t = doc.createElementNS(W, 'w:t');
  if (/^\s|\s$/.test(text)) t.setAttribute('xml:space', 'preserve');
  t.textContent = text;
  r.appendChild(t);
  p.appendChild(r);
}

function fillTemplateXml(xml: string, timetables: Timetable[]): string {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');

  const first = timetables[0];
  const term = first?.termType === 'even' ? 'Even' : 'Odd';
  const settings = useSettingsStore.getState().settings;
  const year = settings?.defaultAcademicYear || first?.academicYear || '2026-27';
  const desiredTitle = `Timetable for Class Test-1 (${term} Semester ${year})`;

  // Update title text wherever it appears
  const allTextNodes = Array.from(doc.getElementsByTagNameNS(W, 't'));
  for (const t of allTextNodes) {
    const val = t.textContent || '';
    if (/Timetable for Class Test/i.test(val) && /Semester/i.test(val)) {
      t.textContent = desiredTitle;
    }
    if (/VP-Exam Cell-TT-CT-W-/i.test(val)) {
      t.textContent = val.replace(/VP-Exam Cell-TT-CT-W-\d{2}-\d{2}/i, `VP-Exam Cell-TT-CT-W-${shortAcademicYear(year)}`);
    }
  }

  // Update class label paragraphs
  const paragraphs = Array.from(doc.getElementsByTagNameNS(W, 'p'));
  const classParas = paragraphs.filter((p) => {
    const txt = Array.from(p.getElementsByTagNameNS(W, 't')).map((n) => n.textContent || '').join('');
    return /^Class\s*:/i.test(txt.trim());
  });

  // determine the 3 class slots for this term
  const dept = (first?.department || 'IF').toUpperCase();
  const sems = term === 'Even' ? [2, 4, 6] : [1, 3, 5];
  const bySem = new Map<number, Timetable>();
  for (const t of timetables) bySem.set(Number(t.semester), t);

  for (let i = 0; i < classParas.length; i++) {
    const p = classParas[i]!;
    const sem = sems[i] ?? sems[sems.length - 1] ?? 1;
    const tt = bySem.get(sem);
    const label = tt?.classLabel || defaultClassLabelForDept(dept, sem);
    const existing = Array.from(p.getElementsByTagNameNS(W, 't')).map((n) => n.textContent || '').join('');
    const hasTimings = /timings\s*:/i.test(existing);
    const timingValues = [...new Set((tt?.rows || []).map((r) => (r.time || '').trim()).filter(Boolean))];
    const timingText = timingValues.length === 1 ? timingValues[0] : timingValues.length > 1 ? timingValues[0] : '';

    const runs = Array.from(p.getElementsByTagNameNS(W, 'r'));
    if (runs.length === 0) continue;
    const firstRun = runs[0]!;
    // remove other runs
    for (let r = 1; r < runs.length; r++) runs[r]!.parentNode?.removeChild(runs[r]!);
    // clear first run content
    Array.from(firstRun.childNodes).forEach((n) => { if ((n as Element).localName === 't' || (n as Element).localName === 'tab') firstRun.removeChild(n); });
    // also remove any w:t remnants
    Array.from(firstRun.getElementsByTagNameNS(W, 't')).forEach((n) => n.parentNode?.removeChild(n));
    Array.from(firstRun.getElementsByTagNameNS(W, 'tab')).forEach((n) => n.parentNode?.removeChild(n));

    const tLabel = doc.createElementNS(W, 'w:t');
    tLabel.setAttribute('xml:space', 'preserve');
    tLabel.textContent = label;
    firstRun.appendChild(tLabel);

    if (hasTimings) {
      // add right-tab stop in paragraph properties
      let pPr = p.getElementsByTagNameNS(W, 'pPr')[0];
      if (!pPr) { pPr = doc.createElementNS(W, 'w:pPr'); p.insertBefore(pPr, p.firstChild); }
      // remove existing tabs
      Array.from(pPr.getElementsByTagNameNS(W, 'tabs')).forEach((n) => n.parentNode?.removeChild(n));
      const tabs = doc.createElementNS(W, 'w:tabs');
      const tab = doc.createElementNS(W, 'w:tab');
      tab.setAttribute('w:val', 'right');
      tab.setAttribute('w:leader', 'none');
      tab.setAttribute('w:pos', '9000'); // approx right margin for A4 portrait
      tabs.appendChild(tab);
      pPr.appendChild(tabs);

      const tabRun = doc.createElementNS(W, 'w:r');
      // copy rPr for consistent font
      const rPr = firstRun.getElementsByTagNameNS(W, 'rPr')[0];
      if (rPr) tabRun.appendChild(rPr.cloneNode(true));
      const tabEl = doc.createElementNS(W, 'w:tab');
      tabRun.appendChild(tabEl);
      const tTime = doc.createElementNS(W, 'w:t');
      tTime.setAttribute('xml:space', 'preserve');
      tTime.textContent = `Timings: ${timingText}`;
      tabRun.appendChild(tTime);
      p.appendChild(tabRun);
    }
  }

  // Fill timetable tables
  const tables = Array.from(doc.getElementsByTagNameNS(W, 'tbl'));
  const timetableTables = tables.filter((tbl) => {
    const rows = Array.from(tbl.getElementsByTagNameNS(W, 'tr'));
    return rows.some((row) => {
      const cells = Array.from(row.getElementsByTagNameNS(W, 'tc'));
      const texts = cells.map((c) => Array.from(c.getElementsByTagNameNS(W, 't')).map((n) => n.textContent || '').join('').trim().toLowerCase());
      return texts.includes('date') && texts.some((x) => x.includes('course'));
    });
  });

  for (let i = 0; i < timetableTables.length; i++) {
    const tbl = timetableTables[i]!;
    const sem = sems[i] ?? sems[sems.length - 1] ?? 1;
    const tt = bySem.get(sem) || null;
    const dataRows = tt?.rows?.length ? tt.rows : [];

    const trs = Array.from(tbl.getElementsByTagNameNS(W, 'tr'));
    // identify header row(s) and data rows
    let headerCount = 0;
    for (const row of trs) {
      const txt = Array.from(row.getElementsByTagNameNS(W, 't')).map((n) => n.textContent || '').join(' ').toLowerCase();
      if (txt.includes('date') && txt.includes('course')) headerCount++;
      else break;
    }
    const templateDataRows = trs.slice(headerCount);
    const needed = Math.max(dataRows.length, templateDataRows.length, 1);

    // adjust row count
    if (templateDataRows.length < needed) {
      const last = templateDataRows[templateDataRows.length - 1] || trs[trs.length - 1];
      for (let k = templateDataRows.length; k < needed; k++) {
        const clone = last!.cloneNode(true) as Element;
        // clear clone texts
        Array.from(clone.getElementsByTagNameNS(W, 'tc')).forEach((cell) => setCellText(cell, '', W));
        tbl.appendChild(clone);
        templateDataRows.push(clone);
      }
    } else if (templateDataRows.length > needed) {
      for (let k = needed; k < templateDataRows.length; k++) {
        templateDataRows[k]!.parentNode?.removeChild(templateDataRows[k]!);
      }
    }

    const finalRows = Array.from(tbl.getElementsByTagNameNS(W, 'tr')).slice(headerCount);
    for (let r = 0; r < finalRows.length; r++) {
      const row = finalRows[r]!;
      const cells = Array.from(row.getElementsByTagNameNS(W, 'tc'));
      const src = dataRows[r];
      const values = [src?.date ?? '', src?.time ?? '', src?.courseCode ?? '', src?.courseName ?? ''];
      for (let c = 0; c < cells.length; c++) {
        setCellText(cells[c]!, values[c] ?? '', W);
      }
    }
  }

  // Remove background fills/shading behind timetable (keep borders/text)
  const shadings = Array.from(doc.getElementsByTagNameNS(W, 'shd'));
  for (const shd of shadings) {
    shd.setAttribute('w:val', 'clear');
    shd.setAttribute('w:color', 'auto');
    shd.setAttribute('w:fill', 'FFFFFF');
    shd.removeAttribute('w:themeFill');
    shd.removeAttribute('w:themeFillTint');
    shd.removeAttribute('w:themeFillShade');
  }

  return new XMLSerializer().serializeToString(doc);
}

function defaultClassLabelForDept(dept: string, semester: number) {
  const cls = `${dept}${semester}K`;
  if (semester === 3 || semester === 4) return `Class: ${cls} -D2Y- A/B/C/D`;
  return `Class: ${cls} - A/B/C`;
}

async function buildDocxFromTemplate(timetables: Timetable[]): Promise<Blob> {
  if (timetables.length === 0) throw new Error('No timetable to export.');
  const PizZip = (await import('pizzip')).default;
  const dept = timetables[0]!.department || 'IF';
  const buf = await loadTemplateDocx(dept);
  const zip = new PizZip(buf);
  const docXml = zip.file('word/document.xml')?.asText();
  if (!docXml) throw new Error('Template document.xml not found.');

  const filled = fillTemplateXml(docXml, timetables);
  zip.file('word/document.xml', filled);
  const out = zip.generate({ type: 'uint8array', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const bytes = new Uint8Array(out);
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

export async function downloadTimetableDocx(timetable: Timetable): Promise<void> {
  const blob = await buildDocxFromTemplate([timetable]);
  downloadBlob(blob, `${safeName(timetable.title || 'timetable')}.docx`);
}

export async function downloadCombinedTimetablesDocx(timetables: Timetable[], filename = 'timetables.docx'): Promise<void> {
  if (timetables.length === 0) return;
  // if multiple departments, generate per-department docs would be better; for now group by dept and use first dept template
  const depts = [...new Set(timetables.map((t) => (t.department || '').toUpperCase()))];
  if (depts.length === 1) {
    const blob = await buildDocxFromTemplate(timetables);
    downloadBlob(blob, safeName(filename.endsWith('.docx') ? filename : `${filename}.docx`));
    return;
  }
  // mixed departments: export one combined doc per department bundled sequentially as separate downloads
  for (const dept of depts) {
    const list = timetables.filter((t) => (t.department || '').toUpperCase() === dept);
    const blob = await buildDocxFromTemplate(list);
    downloadBlob(blob, safeName(`${dept}-timetable.docx`));
  }
}

export async function downloadTimetablePdf(timetable: Timetable): Promise<void> {
  await downloadCombinedTimetablesPdf([timetable], `${safeName(timetable.title || 'timetable')}.pdf`);
}

function shortAcademicYear(year: string): string {
  const m = (year || '').match(/(20\d{2})\s*-\s*(\d{2,4})/);
  if (!m) return '26-27';
  const start = m[1]!.slice(-2);
  const endRaw = m[2]!;
  const end = endRaw.length === 4 ? endRaw.slice(-2) : endRaw;
  return `${start}-${end}`;
}

async function loadLogoDataUrl(): Promise<string | null> {
  try {
    const base = (import.meta as any).env?.BASE_URL || '/';
    const res = await fetch(`${base}timetable-logo.png`);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function downloadCombinedTimetablesPdf(timetables: Timetable[], filename = 'timetables.pdf'): Promise<void> {
  if (timetables.length === 0) return;
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default as any;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const first = timetables[0]!;
  const term = first.termType === 'even' ? 'Even' : 'Odd';
  const settings = useSettingsStore.getState().settings;
  const year = settings?.defaultAcademicYear || first.academicYear || '2026-27';
  const title = `Timetable for Class Test-1 (${term} Semester ${year})`;
  const pageWidth = doc.internal.pageSize.getWidth();
  const left = 40;
  const right = 40;
  const tableWidth = pageWidth - left - right;
  let y = 40;

  const logo = await loadLogoDataUrl();
  // Title table (like template): logo left cell + title right cell
  const titleRowH = 70;
  const logoColW = 90;
  doc.setDrawColor(0);
  doc.setLineWidth(0.5);
  doc.rect(left, y, logoColW, titleRowH);
  doc.rect(left + logoColW, y, tableWidth - logoColW, titleRowH);
  if (logo) {
    try { doc.addImage(logo, 'PNG', left + 8, y + 8, 54, 54); } catch { /* ignore */ }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(title, left + logoColW + (tableWidth - logoColW) / 2, y + titleRowH / 2 + 5, { align: 'center' });
  y += titleRowH + 18;

  for (const t of timetables) {
    if (y > 680) { doc.addPage(); y = 50; }
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    const timingValues = [...new Set((t.rows || []).map((r) => (r.time || '').trim()).filter(Boolean))];
    const timingText = timingValues.length === 1 ? timingValues[0] : timingValues.length > 1 ? timingValues[0] : '';
    const label = t.classLabel || `Class: ${t.department}${t.semester}K - A/B/C/D`;
    doc.text(label, left, y);
    if (timingText) {
      doc.text(`Timings: ${timingText}`, pageWidth - right, y, { align: 'right' });
    }
    y += 8;
    const body = (t.rows.length ? t.rows : [{ date: '', time: '', courseCode: '', courseName: '' }]).map((r) => [r.date, r.time, r.courseCode, r.courseName]);
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Time', 'Course Code', 'Course Name']],
      body,
      theme: 'grid',
      styles: { fontSize: 10, halign: 'center', cellPadding: 6, lineColor: [0, 0, 0], lineWidth: 0.5 },
      headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold' },
      margin: { left: 40, right: 40 },
    });
    y = (doc as any).lastAutoTable.finalY + 28;
  }

  const depts = [...new Set(timetables.map((t) => (t.department || '').toUpperCase()))];
  const dept = (depts.length === 1 ? (depts[0] || first.department) : first.department).toUpperCase();
  if (y > 680) { doc.addPage(); y = 50; }
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');

  const leftX = 40;

  const footerCode = `VP-Exam Cell-TT-CT-W-${shortAcademicYear(year)}`;
  if (dept === 'CO') {
    doc.text('(Exam Cell)Prof. Vijay Patil', leftX, y);
    y += 16;
    doc.text('(H.O.D CO)', leftX, y);
    y += 32;
    doc.text('Dr. Ashish Ukidve', leftX, y);
    y += 16;
    doc.text('(Principal)', leftX, y);
    y += 16;
    doc.text(footerCode, leftX, y);
  } else if (dept === 'TE' || dept === 'EJ') {
    doc.text('(Exam Cell)Prof. Anjum Mujawar', leftX, y);
    doc.text('Prof. Vijay Patil', leftX + 220, y);
    y += 16;
    doc.text('(H.O.D TE)', leftX, y);
    doc.text('(H.O.D CO)', leftX + 220, y);
    y += 32;
    doc.text('Dr. Ashish Ukidve', leftX, y);
    y += 16;
    doc.text('(Principal)', leftX, y);
    y += 16;
    doc.text(footerCode, leftX, y);
  } else {
    // IF
    doc.text('(Exam Cell)Prof.  Yogita Khandagale', leftX, y);
    doc.text('Prof. Vijay Patil', leftX + 240, y);
    y += 16;
    doc.text('(H.O.D IT)', leftX, y);
    doc.text('(H.O.D CO)', leftX + 240, y);
    y += 32;
    doc.text('Dr. Ashish Ukidve', leftX, y);
    y += 16;
    doc.text('(Principal)', leftX, y);
    y += 16;
    doc.text(footerCode, leftX, y);
  }

  doc.save(safeName(filename.endsWith('.pdf') ? filename : `${filename}.pdf`));
}