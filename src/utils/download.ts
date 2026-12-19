/**
 * Browser download helpers.
 *
 * Every generated document is offered to the user through a real Blob URL so
 * that download buttons always produce an actual file. Object URLs are revoked
 * shortly after the click to avoid leaking memory.
 */

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeFileName(fileName);
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke on the next tick; some browsers need the URL alive during the click.
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadText(text: string, fileName: string, mime = 'text/plain'): void {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), fileName);
}

/** Strip characters that are unsafe or confusing inside download filenames. */
export function sanitizeFileName(name: string): string {
  const cleaned = [...name]
    // Control characters (0x00–0x1f) and Windows-reserved punctuation.
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code > 31 && !'\\/:*?"<>|'.includes(char);
    })
    .join('');
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, 180) || 'document';
}

export async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return blob.arrayBuffer();
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

export async function fileToArrayBuffer(file: File): Promise<ArrayBuffer> {
  return file.arrayBuffer();
}
