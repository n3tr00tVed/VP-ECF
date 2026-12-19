/**
 * Security helpers shared by the upload, export and rendering layers.
 *
 * These are deliberately small, dependency-free and unit-testable. They are a
 * defence-in-depth layer — never the only control.
 */

/** Prefixes that spreadsheet applications treat as the start of a formula. */
const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

/**
 * Neutralise CSV/Excel formula injection. Any cell whose text begins with a
 * formula trigger is prefixed with a single quote so spreadsheet software
 * treats it as literal text.
 */
export function sanitizeSpreadsheetValue(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  if (FORMULA_PREFIXES.some((prefix) => text.startsWith(prefix))) {
    return `'${text}`;
  }
  return text;
}

/** HTML-escape a value before it is embedded in a printable HTML document. */
export function escapeHtml(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Remove path components from an untrusted filename. */
export function safeBaseName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  return base.replace(/[^\w.\- ()]/g, '_').slice(0, 128) || 'file';
}

export interface FilePolicy {
  allowedExtensions: string[];
  allowedMimeTypes: string[];
  maxBytes: number;
}

const MB = 1024 * 1024;

export const FILE_POLICIES = {
  spreadsheet: {
    allowedExtensions: ['.xlsx'],
    allowedMimeTypes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ],
    maxBytes: 25 * MB,
  } satisfies FilePolicy,
  docx: {
    allowedExtensions: ['.docx'],
    allowedMimeTypes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream',
    ],
    maxBytes: 20 * MB,
  },
  xlsx: {
    allowedExtensions: ['.xlsx'],
    allowedMimeTypes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ],
    maxBytes: 20 * MB,
  },
  pdf: {
    allowedExtensions: ['.pdf'],
    allowedMimeTypes: ['application/pdf', 'application/octet-stream'],
    maxBytes: 20 * MB,
  },
  logo: {
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    maxBytes: 1 * MB,
  },
  template: {
    allowedExtensions: ['.docx', '.xlsx', '.pdf'],
    allowedMimeTypes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/pdf',
      'application/octet-stream',
    ],
    maxBytes: 20 * MB,
  },
} satisfies Record<string, FilePolicy>;

export interface FileValidationResult {
  ok: boolean;
  error?: string;
  extension?: string;
}

/**
 * Validate an uploaded file against a policy. Trusts the extension plus a magic
 * byte check rather than the browser-provided MIME type alone.
 */
export async function validateUpload(file: File, policy: FilePolicy): Promise<FileValidationResult> {
  const dot = file.name.lastIndexOf('.');
  const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';

  if (!policy.allowedExtensions.includes(extension)) {
    return { ok: false, error: `Unsupported file type "${extension || 'unknown'}".` };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'The selected file is empty.' };
  }
  if (file.size > policy.maxBytes) {
    return { ok: false, error: `File is larger than ${Math.round(policy.maxBytes / MB)} MB.` };
  }

  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const isZip = header[0] === 0x50 && header[1] === 0x4b; // .docx/.xlsx are ZIP containers
  const isPdf = header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46;
  const isOle = header[0] === 0xd0 && header[1] === 0xcf; // legacy .xls
  const isPng =
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a;
  const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  const isWebp =
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    header[8] === 0x57 &&
    header[9] === 0x45 &&
    header[10] === 0x42 &&
    header[11] === 0x50;

  if (policy.allowedExtensions.includes('.xlsx') && extension === '.xlsx' && !isZip) {
    return { ok: false, error: 'This file is not a valid .xlsx workbook.' };
  }
  if (policy.allowedExtensions.includes('.docx') && extension === '.docx' && !isZip) {
    return { ok: false, error: 'This file is not a valid .docx document.' };
  }
  if (extension === '.pdf' && !isPdf) {
    return { ok: false, error: 'This file is not a valid PDF document.' };
  }
  if (extension === '.xls' && !isOle) {
    return { ok: false, error: 'This file is not a valid .xls workbook.' };
  }
  if (policy.allowedExtensions.includes('.png')) {
    const imageLooksValid =
      (extension === '.png' && isPng) ||
      ((extension === '.jpg' || extension === '.jpeg') && isJpeg) ||
      (extension === '.webp' && isWebp);
    if (!imageLooksValid) {
      return { ok: false, error: 'This file is not a valid PNG, JPEG or WebP image.' };
    }
  }

  return { ok: true, extension };
}

/** True for Office formats that can carry VBA macros — always rejected. */
export function isMacroEnabledFormat(fileName: string): boolean {
  return /\.(xlsm|docm|xltm|dotm)$/i.test(fileName);
}

// ---------------------------------------------------------------------------
// ZIP container inspection (Office files are ZIP archives)
// ---------------------------------------------------------------------------

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;
const KIB = 1024;

export interface ZipLimits {
  maxEntries: number;
  maxEntryUncompressedBytes: number;
  maxTotalUncompressedBytes: number;
}

/**
 * Generous defaults for college workbooks/templates. Legitimate .xlsx/.docx
 * files stay far below these caps; a crafted archive that would expand beyond
 * them is rejected before any parser allocates its contents.
 */
export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 4096,
  maxEntryUncompressedBytes: 64 * 1024 * KIB,
  maxTotalUncompressedBytes: 256 * 1024 * KIB,
};

export interface ZipInspection {
  ok: boolean;
  error?: string;
}

/**
 * Inspect the ZIP central directory of an Office container **without inflating
 * any member**. Rejects:
 *  - macro payloads smuggled inside a `.xlsx`/`.docx` (e.g. a renamed `.xlsm`),
 *  - ZIP64 archives (unusual for office documents and awkward to bound),
 *  - entry counts and declared uncompressed sizes that indicate a ZIP bomb,
 *  - corrupt/truncated directories.
 *
 * Call this on the exact bytes that will be handed to a parser. Non-ZIP inputs
 * (legacy `.xls`, PDF) are not applicable.
 */
export function inspectZipSafety(buffer: ArrayBuffer, limits: Partial<ZipLimits> = {}): ZipInspection {
  const maxEntries = limits.maxEntries ?? DEFAULT_ZIP_LIMITS.maxEntries;
  const maxEntryBytes = limits.maxEntryUncompressedBytes ?? DEFAULT_ZIP_LIMITS.maxEntryUncompressedBytes;
  const maxTotalBytes = limits.maxTotalUncompressedBytes ?? DEFAULT_ZIP_LIMITS.maxTotalUncompressedBytes;

  const bytes = new Uint8Array(buffer);
  if (bytes.length < 22) {
    return { ok: false, error: 'The file is not a valid Office document (truncated ZIP container).' };
  }
  const view = new DataView(buffer);

  // End-of-central-directory record sits at the end, possibly followed by a
  // comment of up to 64 KiB.
  const searchStart = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= searchStart; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) {
    return { ok: false, error: 'The file is not a valid Office document (missing ZIP directory).' };
  }
  if (eocd + 22 > bytes.length) {
    return { ok: false, error: 'The file is not a valid Office document (truncated ZIP directory).' };
  }
  const eocdCommentLength = view.getUint16(eocd + 20, true);
  if (eocd + 22 + eocdCommentLength > bytes.length) {
    return { ok: false, error: 'The archive directory is corrupt or has been tampered with.' };
  }

  const entryCount = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    return { ok: false, error: 'ZIP64 archives are not accepted as uploads. Save the file as a standard .docx/.xlsx.' };
  }
  if (entryCount > maxEntries) {
    return { ok: false, error: `The archive contains too many files (${entryCount}); the limit is ${maxEntries}.` };
  }

  let cursor = directoryOffset;
  let totalUncompressed = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== ZIP_CENTRAL_SIGNATURE) {
      return { ok: false, error: 'The archive directory is corrupt or has been tampered with.' };
    }
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd + extraLength + commentLength > bytes.length) {
      return { ok: false, error: 'The archive directory is corrupt or has been tampered with.' };
    }

    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameEnd));
    if (/(^|\/)vbaProject\.bin$/i.test(name) || /\.(xlsm|docm|xltm|dotm)\b/i.test(name)) {
      return {
        ok: false,
        error: 'This Office file contains macros. Macro-enabled files are not accepted — save a macro-free copy.',
      };
    }
    if (uncompressedSize === 0xffffffff) {
      return { ok: false, error: 'ZIP64 archives are not accepted as uploads.' };
    }
    if (uncompressedSize > maxEntryBytes) {
      return { ok: false, error: 'The archive expands to an unsafe size (possible ZIP bomb).' };
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalBytes) {
      return { ok: false, error: 'The archive expands to an unsafe size (possible ZIP bomb).' };
    }

    cursor = nameEnd + extraLength + commentLength;
  }

  return { ok: true };
}
