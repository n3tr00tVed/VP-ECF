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

/** Active templates only, deduplicated by type + name (newest version wins). */
export async function listActiveTemplates(type?: DocumentType): Promise<DocumentTemplate[]> {
  const all = await listTemplates(type);
  const byKey = new Map<string, DocumentTemplate>();
  for (const t of all) {
    if (t.isActive === false || t.isProvisional) continue;
    const key = `${t.type}::${t.name.trim().toLowerCase()}`;
    const prev = byKey.get(key);
    if (!prev || (t.version ?? 1) > (prev.version ?? 1) || (t.updatedAt ?? '').localeCompare(prev.updatedAt ?? '') > 0) {
      byKey.set(key, t);
    }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function getTemplate(id: string): Promise<DocumentTemplate | undefined> {
  return getById(STORES.TEMPLATES, id);
}

/**
 * The template used for generation: the active default if one exists, otherwise
 * the built-in provisional layout for the type.
 */
export async function resolveTemplate(type: DocumentType): Promise<DocumentTemplate | undefined> {
  const templates = await listActiveTemplates(type);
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

/** Clean legacy duplicate active templates (keeps newest version per type+name). */
export async function deduplicateTemplates(): Promise<number> {
  const all = await getAll(STORES.TEMPLATES);
  const groups = new Map<string, DocumentTemplate[]>();
  for (const t of all) {
    if (t.isProvisional) continue;
    const key = `${t.type}::${t.name.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  let cleaned = 0;
  for (const list of groups.values()) {
    const active = list.filter((t) => t.isActive !== false);
    if (active.length <= 1) continue;
    const winner = [...active].sort(
      (a, b) => (b.version ?? 1) - (a.version ?? 1) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
    )[0]!;
    for (const t of active) {
      if (t.id === winner.id) continue;
      // Exact duplicate (same file & version): remove; otherwise retire as history.
      if (t.sourceFileData === winner.sourceFileData && (t.version ?? 1) === (winner.version ?? 1)) {
        await deleteRecord(STORES.TEMPLATES, t.id);
      } else {
        await putRecord(STORES.TEMPLATES, { ...t, isActive: false, isDefault: false, updatedAt: nowIso() });
      }
      cleaned++;
    }
  }
  return cleaned;
}
