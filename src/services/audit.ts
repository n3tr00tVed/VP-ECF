/**
 * Audit logging.
 *
 * Audit metadata is sanitised: only identifiers, counts and non-PII context are
 * stored. Student names, roll numbers and file contents must never be written
 * to the audit log.
 */

import { getAll, getByIndex, putRecord, STORES } from '@/services/db';
import type { AuditLog } from '@/types';
import { newId, nowIso } from '@/utils/id';

const PII_KEYS = new Set([
  'name',
  'studentName',
  'email',
  'phone',
  'registerNumber',
  'rollNo',
  'fileData',
  'content',
  'fullName',
  'full_name',
  'student_name',
  'email_address',
  'mobile',
  'mobile_number',
  'id_number',
  'social_security',
]);

function sanitize(metadata?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!metadata) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (PII_KEYS.has(key)) continue;
    if (typeof value === 'string' && value.length > 200) {
      clean[key] = `${value.slice(0, 200)}…`;
    } else if (typeof value === 'object' && value !== null) {
      clean[key] = '[object]';
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export async function logAudit(entry: Omit<AuditLog, 'id' | 'timestamp'>): Promise<void> {
  try {
    await putRecord(STORES.AUDIT_LOGS, {
      ...entry,
      metadata: sanitize(entry.metadata),
      id: newId(),
      timestamp: nowIso(),
    });
  } catch (error) {
    // Auditing must never break the user-facing operation.
    console.warn('[audit] failed to persist entry', error);
  }
}

export interface AuditQuery {
  userId?: string;
  entityType?: string;
  limit?: number;
}

export async function listAuditLogs(query: AuditQuery = {}): Promise<AuditLog[]> {
  let logs = query.userId ? await getByIndex(STORES.AUDIT_LOGS, 'userId', query.userId) : await getAll(STORES.AUDIT_LOGS);
  if (query.entityType) logs = logs.filter((log) => log.entityType === query.entityType);
  logs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return query.limit ? logs.slice(0, query.limit) : logs;
}
