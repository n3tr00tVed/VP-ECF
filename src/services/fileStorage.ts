/**
 * File storage for generated documents and uploaded templates.
 *
 * Production (Supabase configured): uploads blobs to Supabase Storage bucket
 * `workspace-files` and returns a storage path. The DB record stores the path;
 * downloads resolve via a signed URL / public download.
 *
 * Fallback (no Supabase / local dev): callers keep using base64 `fileData`
 * stored in the DB record (existing behavior).
 */

import { getSupabase } from './supabase';
import { getWorkspaceKey } from './workspaceKey';
import { decryptBlobFromStorage, encryptBlobForStorage } from './security/crypto';

export const WORKSPACE_FILES_BUCKET = 'workspace-files';

export function isFileStorageConfigured(): boolean {
  return Boolean(getSupabase());
}

function sanitizePathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'file';
}

export function buildStoragePath(prefix: string, fileName: string): string {
  const safePrefix = prefix.split('/').map(sanitizePathSegment).join('/');
  const safeName = sanitizePathSegment(fileName);
  const stamp = Date.now();
  return `${safePrefix}/${stamp}-${safeName}`;
}

async function scopedStoragePath(path: string): Promise<string> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('File storage is not configured.');
  const { data } = await supabase.auth.getSession();
  const uid = data.session?.user?.id;
  if (!uid) return path;
  return path.startsWith(`${uid}/`) ? path : `${uid}/${path}`;
}

export async function uploadFileToStorage(path: string, blob: Blob): Promise<string> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('File storage is not configured.');
  const key = getWorkspaceKey();
  if (!key) throw new Error('Workspace is locked. Sign in before uploading files.');
  const scopedPath = await scopedStoragePath(path);
  const payload = await encryptBlobForStorage(blob, key);
  const { error } = await supabase.storage.from(WORKSPACE_FILES_BUCKET).upload(scopedPath, payload, {
    upsert: true,
    contentType: 'application/octet-stream',
    cacheControl: '3600',
  });
  if (error) throw new Error(`Could not upload file to storage: ${error.message}`);
  return scopedPath;
}

export async function downloadFileFromStorage(path: string): Promise<Blob> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('File storage is not configured.');
  const { data, error } = await supabase.storage.from(WORKSPACE_FILES_BUCKET).download(path);
  if (error || !data) throw new Error(`Could not download file from storage: ${error?.message ?? 'unknown error'}`);
  const key = getWorkspaceKey();
  if (!key) throw new Error('Workspace is locked. Sign in before downloading files.');
  return decryptBlobFromStorage(data, key);
}


export async function deleteFileFromStorage(path: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  const { error } = await supabase.storage.from(WORKSPACE_FILES_BUCKET).remove([path]);
  if (error) throw new Error(`Could not delete file from storage: ${error.message}`);
}
