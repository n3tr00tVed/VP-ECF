/** Document template repository (uploadable / configurable templates). */

import { deleteRecord, getAll, getById, getByIndex, putRecord, STORES } from '@/services/db';
import type { DocumentTemplate, DocumentType } from '@/types';
import { newId, nowIso } from '@/utils/id';

export async function listTemplates(type?: DocumentType): Promise<DocumentTemplate[]> {
  const templates = type
    ? await getByIndex(STORES.TEMPLATES, 'type', type)
    : await getAll(STORES.TEMPLATES);
  return templates.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getTemplate(id: string): Promise<DocumentTemplate | undefined> {
  return getById(STORES.TEMPLATES, id);
}

/**
 * The template used for generation: the active default if one exists, otherwise
 * the built-in provisional layout for the type.
 */
export async function resolveTemplate(type: DocumentType): Promise<DocumentTemplate | undefined> {
  const templates = await listTemplates(type);
  return templates.find((template) => template.isDefault && template.isActive) ?? templates.find((template) => template.isActive) ?? templates[0];
}

export type TemplateDraft = Omit<DocumentTemplate, 'id' | 'createdAt' | 'updatedAt' | 'version'> & { version?: number };

export async function createTemplate(draft: TemplateDraft): Promise<DocumentTemplate> {
  const timestamp = nowIso();
  const template: DocumentTemplate = {
    ...draft,
    id: newId(),
    version: draft.version ?? 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await putRecord(STORES.TEMPLATES, template);
  return template;
}

export async function updateTemplate(id: string, patch: Partial<TemplateDraft>): Promise<DocumentTemplate | undefined> {
  const existing = await getById(STORES.TEMPLATES, id);
  if (!existing) return undefined;
  const updated: DocumentTemplate = { ...existing, ...patch, updatedAt: nowIso() };
  await putRecord(STORES.TEMPLATES, updated);
  return updated;
}

/** Replace a template's source file without losing the previous version. */
export async function replaceTemplate(
  id: string,
  patch: Partial<Pick<DocumentTemplate, 'sourceFileName' | 'sourceFileData' | 'sourceFormat' | 'mapping' | 'detectedPlaceholders' | 'fields'>>
): Promise<{ previous: DocumentTemplate; replacement: DocumentTemplate } | undefined> {
  const existing = await getById(STORES.TEMPLATES, id);
  if (!existing) return undefined;
  // Deactivate the old version but keep it as history.
  const previous = await updateTemplate(id, { isActive: false, isDefault: false });
  const replacement = await createTemplate({
    ...existing,
    ...patch,
    name: existing.name,
    version: existing.version + 1,
    isDefault: false,
    isActive: true,
  });
  return { previous: previous ?? existing, replacement };
}

/** Make one template the active default for its type, deactivating others. */
export async function setDefaultTemplate(type: DocumentType, id: string): Promise<void> {
  const templates = await listTemplates(type);
  for (const template of templates) {
    const shouldBeDefault = template.id === id;
    if (template.isDefault !== shouldBeDefault || (shouldBeDefault && !template.isActive)) {
      await putRecord(STORES.TEMPLATES, {
        ...template,
        isDefault: shouldBeDefault,
        isActive: shouldBeDefault ? true : template.isActive,
        updatedAt: nowIso(),
      });
    }
  }
}

export async function deactivateTemplate(id: string): Promise<void> {
  await updateTemplate(id, { isActive: false, isDefault: false });
}

export async function deleteTemplate(id: string): Promise<void> {
  await deleteRecord(STORES.TEMPLATES, id);
}
