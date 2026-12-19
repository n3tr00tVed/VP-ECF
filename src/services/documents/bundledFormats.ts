/**
 * Bundled college formats.
 *
 * Official document formats supplied by the college are prepared (placeholder
 * injection) by `scripts/prepare-formats.mjs` into `src/assets/formats/`, then
 * declared here and seeded into the templates repository on bootstrap —
 * usually even before anyone uploads anything.
 *
 * Module rules:
 *   - adding a format = derive the artefact + append one registry entry; the
 *     engine needs no changes because fields/mappings are declarative;
 *   - seeding is idempotent: entries are fingerprinted by `sourceFileName`
 *     id, and replaced (new version, never overwritten in place) only when
 *     the artefact's SHA-256 actually changes;
 *   - a bundled template never hijacks the default slot if the user already
 *     picked one, and copies of formats the engine cannot auto-fill ship as
 *     downloadable blanks under `public/formats/`.
 */

/**
 * Bundled college-format artefacts are generated locally by
 * `scripts/prepare-formats.mjs` from the institution's source files and are
 * git-ignored — they are never committed. When present on disk they are
 * picked up here; when absent (fresh clone), the registry below simply
 * contains no bundled entries and the document engine falls back to its
 * provisional builders and user-uploaded templates.
 */
const bundledArtifacts = import.meta.glob<string>('/src/assets/formats/*', {
  eager: true,
  query: '?url',
  import: 'default',
});

const artifactUrlFor = (fileName: string): string | undefined =>
  Object.entries(bundledArtifacts).find(([path]) => path.endsWith(`/${fileName}`))?.[1];

const gateCopyUrl = artifactUrlFor('college-gate-copy.docx');
const attendanceForm17Url = artifactUrlFor('college-attendance-form17.xlsx');
const doorCopyUrl = artifactUrlFor('college-door-copy.xlsx');
const supervisionChartUrl = artifactUrlFor('college-supervision-chart.xlsx');
const seatingArrangementUrl = artifactUrlFor('college-seating-arrangement.xlsx');
import { arrayBufferToBase64 } from '@/utils/download';
import type { DocumentTemplate, TemplateField, TemplateFieldKey, TemplateMapping } from '@/types';
import {
  createTemplate,
  listTemplates,
  replaceTemplate,
  setDefaultTemplate,
  updateTemplate,
} from '@/services/repositories/templates';
import { TEMPLATE_FIELDS } from './fieldMap';
import { detectDocxPlaceholders, detectXlsxPlaceholders } from './templates';

/** A college-provided format bundled with the application. */
export interface BundledCollegeFormat {
  /** Stable seed identity — doubles as the template's `sourceFileName`. */
  id: string;
  type: DocumentTemplate['type'];
  name: string;
  description: string;
  sourceFormat: 'docx' | 'xlsx';
  /** URL of the prepared artefact (Vite `?url` asset import). */
  artifactUrl: string;
  /** Curated placeholder → semantic-field mapping for the artefact. */
  mapping: TemplateMapping;
  /** Curated field list, independent of detection heuristics. */
  fields: TemplateField[];
  /** Official college format when unset; treats the artefact as a sample layout when true. */
  provisional?: boolean;
}

const fieldsFor = (...keys: TemplateFieldKey[]): TemplateField[] =>
  TEMPLATE_FIELDS.filter(field => keys.includes(field.key));

/**
 * The bundled Door Copy is generated through `buildDoorCopyWorkbook`
 * (see engine.ts): the college bench/COURSE/ROLL NO ladder does not fit the
 * single-repeating-row template filler, so the engine routes generation to the
 * dedicated college-format builder whenever this template is selected.
 */
export const COLLEGE_DOOR_COPY_FORMAT_ID = 'college-door-copy';

/** Formats the engine fills automatically (see scripts/prepare-formats.mjs). */
export const BUNDLED_COLLEGE_FORMATS: BundledCollegeFormat[] = [
  {
    id: 'college-gate-copy',
    type: 'gate_copy',
    name: 'College format — Gate Copy',
    description:
      'Gate-copy page in the supplied college format: header block from the exam/session and one grid row per room. The institute name and code come from Settings.',
    sourceFormat: 'docx',
    artifactUrl: gateCopyUrl ?? '',
    mapping: {
      fields: {
        COLLEGE_NAME: 'COLLEGE_NAME',
        COLLEGE_CODE: 'COLLEGE_CODE',
        EXAMINATION_NAME: 'EXAMINATION_NAME',
        EXAM_DATE: 'EXAM_DATE',
        SESSION: 'SESSION',
        CLASS: 'CLASS',
        S_NO: 'S_NO',
        ROOM_NO: 'ROOM_NO',
        MIN_ROLL_NO: 'MIN_ROLL_NO',
        MAX_ROLL_NO: 'MAX_ROLL_NO',
        TOTAL_STUDENTS: 'TOTAL_STUDENTS',
      },
    },
    fields: fieldsFor(
      'COLLEGE_NAME',
      'COLLEGE_CODE',
      'EXAMINATION_NAME',
      'EXAM_DATE',
      'SESSION',
      'CLASS',
      'S_NO',
      'ROOM_NO',
      'MIN_ROLL_NO',
      'MAX_ROLL_NO',
      'TOTAL_STUDENTS'
    ),
  },
  {
    id: 'college-attendance-form17',
    type: 'attendance_sheet',
    name: 'College format — Attendance Report (Form 17)',
    description:
      'Official Form 17 attendance report (one examination block per generation): roll numbers pre-filled, answer-book counts kept for manual entry.',
    sourceFormat: 'xlsx',
    artifactUrl: attendanceForm17Url ?? '',
    mapping: {
      fields: {
        COLLEGE_NAME: 'COLLEGE_NAME',
        COLLEGE_CODE: 'COLLEGE_CODE',
        S_NO: 'S_NO',
        ROLL_NO: 'ROLL_NO',
        EXAMINATION_NAME: 'EXAMINATION_NAME',
        CLASS: 'CLASS',
        ROOM_NO: 'ROOM_NO',
        EXAM_DATE: 'EXAM_DATE',
        SESSION: 'SESSION',
      },
      repeatingRow: 10,
    },
    fields: fieldsFor(
      'COLLEGE_NAME',
      'COLLEGE_CODE',
      'S_NO',
      'ROLL_NO',
      'EXAMINATION_NAME',
      'CLASS',
      'ROOM_NO',
      'EXAM_DATE',
      'SESSION'
    ),
  },
];

BUNDLED_COLLEGE_FORMATS.push({
  id: COLLEGE_DOOR_COPY_FORMAT_ID,
  type: 'door_copy',
  name: 'College format — Door Copy',
  description:
    'Official door-copy workbook (bench / COURSE / ROLL NO ladder, one room sheet per generation). Generation reproduces this layout dynamically; the artefact is also downloadable as a blank.',
  sourceFormat: 'xlsx',
  artifactUrl: doorCopyUrl ?? '',
  // The engine does not template-fill this format (see COLLEGE_DOOR_COPY_FORMAT_ID),
  // so the blank needs no placeholder mapping.
  mapping: { fields: {} },
  fields: [],
});

BUNDLED_COLLEGE_FORMATS.push({
  id: 'college-supervision-chart',
  type: 'supervision_chart',
  name: 'College format — Supervision Chart',
  description:
    'Official supervision chart workbook (two worksheets: the master Sheet1 and the department blocks). Generation reproduces it dynamically from the supervision module; the artefact is also downloadable as a blank.',
  sourceFormat: 'xlsx',
  artifactUrl: supervisionChartUrl ?? '',
  // Reproduced by src/services/documents/supervisionChart.ts — not a fillable template.
  mapping: { fields: {} },
  fields: [],
});

BUNDLED_COLLEGE_FORMATS.push({
  id: 'college-seating-arrangement',
  type: 'seating_chart',
  name: 'Sample layout — Seating Arrangement (built in)',
  description:
    'Sample layout for the seating chart (Block / Room / Bench / Roll No / Name / Class). Replace with the official college template to adopt it for generation; the layout is provisional and clearly labelled.',
  sourceFormat: 'xlsx',
  artifactUrl: seatingArrangementUrl ?? '',
  mapping: { fields: {} },
  fields: [],
  provisional: true,
});

/**
 * The bundled Door Copy is generated through `buildDoorCopyWorkbook`
 * (see engine.ts): the college bench/COURSE/ROLL NO ladder does not fit the
 * single-repeating-row template filler, so the engine routes generation to the
 * dedicated college-format builder whenever this template is selected.
 */

// Drop registry entries whose artefact is not present. The generated formats
// folder is git-ignored, so on a fresh clone typically no bundled entries
// remain and the engine uses provisional builders / uploaded templates.
for (let i = BUNDLED_COLLEGE_FORMATS.length - 1; i >= 0; i -= 1) {
  if (!BUNDLED_COLLEGE_FORMATS[i].artifactUrl) {
    BUNDLED_COLLEGE_FORMATS.splice(i, 1);
  }
}

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

/** Fetches an artefact's bytes. Overridable in tests. */
export type BundledAssetLoader = (url: string) => Promise<ArrayBuffer>;

const defaultLoader: BundledAssetLoader = async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Bundled format asset ${url} could not be loaded.`);
  return response.arrayBuffer();
};

async function sha256HexOfBytes(data: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function templatePayloadHash(template: DocumentTemplate): Promise<string | undefined> {
  return template.sourceFileData
    ? sha256HexOfBytes(base64ToBytes(template.sourceFileData))
    : undefined;
}

/**
 * Seed / refresh the bundled college templates. Idempotent:
 *   - a missing entry is created (as default only when no default exists),
 *   - an unchanged entry is left alone,
 *   - a changed artefact becomes a NEW template version (never overwritten).
 *
 * Returns how many templates were created or versioned.
 */
export async function ensureBundledTemplates(
  load: BundledAssetLoader = defaultLoader
): Promise<number> {
  let touched = 0;

  for (const entry of BUNDLED_COLLEGE_FORMATS) {
    const bytes = await load(entry.artifactUrl);
    const detectedPlaceholders =
      entry.sourceFormat === 'docx'
        ? await detectDocxPlaceholders(bytes)
        : await detectXlsxPlaceholders(bytes);
    const sourceFileData = arrayBufferToBase64(bytes);
    const artifactHash = await sha256HexOfBytes(bytes);

    const existing = (await listTemplates(entry.type)).find(
      template =>
        template.sourceFileName === entry.id &&
        template.isProvisional === (entry.provisional ?? false)
    );
    if (!existing) {
      const templates = await listTemplates(entry.type);
      // Only an uploaded official default blocks the bundled one; a
      // provisional "sample layout" default is exactly what a bundled college
      // format is meant to replace.
      const hasOfficialDefault = templates.some(
        template => template.isDefault && template.isActive && !template.isProvisional
      );
      await createTemplate({
        name: entry.name,
        type: entry.type,
        sourceFormat: entry.sourceFormat,
        sourceFileName: entry.id,
        sourceFileData,
        fields: entry.fields,
        mapping: entry.mapping,
        detectedPlaceholders,
        isDefault: !hasOfficialDefault,
        isActive: true,
        isProvisional: entry.provisional ?? false,
      });
      touched += 1;
      continue;
    }

    const existingHash = await templatePayloadHash(existing);
    // Keep the display name in sync when product branding changes (for example
    // removing a college-specific name from a bundled format). Metadata only —
    // the file bytes still get a new version when the artefact changes.
    if (existing.name !== entry.name) {
      await updateTemplate(existing.id, { name: entry.name });
    }
    if (existingHash !== artifactHash) {
      const replaced = await replaceTemplate(existing.id, {
        sourceFileName: entry.id,
        sourceFileData,
        sourceFormat: entry.sourceFormat,
        fields: entry.fields,
        mapping: entry.mapping,
        detectedPlaceholders,
      });
      if (replaced && replaced.previous.isDefault) {
        await setDefaultTemplate(entry.type, replaced.replacement.id);
      }
      touched += 1;
    }
  }

  return touched;
}
