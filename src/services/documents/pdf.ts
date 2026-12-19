/**
 * PDF template filling.
 *
 * Two kinds of PDF template are supported:
 *
 *   - **fillable** — the PDF has an AcroForm; matching text fields are written
 *     from `data` (by field name) and the form is left un-flattened so the
 *     values stay reviewable.
 *   - **static** — a scanned/printed sheet with no form fields. Values are
 *     drawn at absolute coordinates supplied through `PdfFieldPlacement`
 *     (`mapping.pdfFields`). Without placements the engine cannot know where a
 *     value belongs, so it fails loudly instead of producing an empty document.
 */

import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import type { PdfFieldPlacement } from '@/types';

export const PDF_MIME = 'application/pdf';

export type PdfCapability = 'fillable' | 'static' | 'unsupported';

/** Copy a byte view into a standalone ArrayBuffer (safe for Blob construction). */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}

/**
 * The standard PDF fonts use WinAnsi encoding. Characters outside it cannot be
 * drawn — they are replaced so one unusual glyph cannot abort the whole page.
 */
function safeWinAnsi(value: string): string {
  let output = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    output += code >= 32 && code <= 255 && code !== 127 ? character : '?';
  }
  return output;
}

/** Classify a PDF template so the UI can explain what to expect. */
export async function describePdfCapability(arrayBuffer: ArrayBuffer): Promise<PdfCapability> {
  try {
    const pdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: false });
    return pdf.getForm().getFields().length > 0 ? 'fillable' : 'static';
  } catch {
    return 'unsupported';
  }
}

/**
 * Fill a PDF template from `data`. Throws when the PDF has neither form fields
 * nor coordinate placements — coordinate mapping is then required.
 */
export async function fillPdfTemplate(
  arrayBuffer: ArrayBuffer,
  data: Record<string, unknown>,
  placements?: PdfFieldPlacement[]
): Promise<Blob> {
  const pdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: false });
  const form = pdf.getForm();
  const fields = form.getFields();

  for (const field of fields) {
    const value = data[field.getName()];
    if (value === undefined || value === null) continue;
    const text = String(value);
    try {
      if (field instanceof PDFTextField) {
        field.setText(text);
      } else if (field instanceof PDFCheckBox) {
        if (/^(true|yes|1|x|on)$/i.test(text)) field.check();
      } else if (field instanceof PDFDropdown || field instanceof PDFOptionList || field instanceof PDFRadioGroup) {
        if (text) field.select(text);
      }
    } catch {
      // A field that rejects the value is skipped rather than failing the run.
    }
  }

  const mappedPlacements = (placements ?? []).filter((placement) => {
    const value = data[placement.key];
    return value !== undefined && value !== null && String(value) !== '';
  });

  if (mappedPlacements.length > 0) {
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const pageCount = pdf.getPageCount();

    for (const placement of mappedPlacements) {
      const index = Math.min(Math.max(placement.page - 1, 0), Math.max(pageCount - 1, 0));
      const page = pdf.getPage(index);
      const text = safeWinAnsi(String(data[placement.key]));
      try {
        page.drawText(text, {
          x: placement.x,
          y: placement.y,
          size: placement.size > 0 ? placement.size : 10,
          font,
          color: rgb(0, 0, 0),
        });
      } catch {
        // Unsupported glyph for the standard font — skip this placement.
      }
    }
  }

  if (fields.length === 0 && mappedPlacements.length === 0) {
    throw new Error(
      'This PDF has no fillable form fields. Add coordinate placements for its fields before generating a document from it.'
    );
  }

  const bytes = await pdf.save();
  return new Blob([toArrayBuffer(bytes)], { type: PDF_MIME });
}
