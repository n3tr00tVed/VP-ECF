/**
 * Institution-agnostic branding helpers.
 *
 * The application is deployed by different institutes, so no screen or
 * document should hard-code a college name, code or logo. Everything derives
 * from `AppSettings` through these helpers.
 */

import type { AppSettings } from '@/types';

const GENERIC_NAME = 'Vidyalankar Polytechnic';
const STOP_WORDS = new Set(['of', 'the', 'and', 'for', 'a', 'an', 'at', 'in', 'on']);

/** A safe display name with a clear first-run placeholder. */
export function institutionDisplayName(name?: string | null): string {
  const trimmed = name?.trim();
  return trimmed || GENERIC_NAME;
}

/** Two-letter monogram used when no logo has been uploaded. */
export function institutionInitials(name?: string | null): string {
  const allWords = institutionDisplayName(name)
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9]/g, ''))
    .filter(Boolean);
  const meaningfulWords = allWords.filter(
    (word) => !STOP_WORDS.has(word.toLowerCase())
  );
  // A one-letter name such as "A" is itself a stop word; keep it rather than
  // falling through to the generic monogram.
  const words = meaningfulWords.length > 0 ? meaningfulWords : allWords;

  const initials = words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

  return initials || 'EC';
}

/** Heading used in generated documents: `Name (Code)` when a code is set. */
export function institutionDocumentHeading(
  settings: Pick<AppSettings, 'institutionName' | 'institutionCode'>
): string {
  const name = institutionDisplayName(settings.institutionName);
  const code = settings.institutionCode?.trim();
  return code ? `${name} (${code})` : name;
}
