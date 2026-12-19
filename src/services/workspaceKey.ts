/**
 * Workspace data-encryption key (DEK) session handling.
 *
 * When Supabase storage is configured, every record is encrypted client-side
 * with AES-GCM under a random workspace key. The key itself is never stored
 * in clear: it is wrapped (AES-KW) with a key derived from each user's
 * password and kept only in memory for the signed-in session. Supabase rows
 * therefore contain ciphertext only — no plaintext student or account data.
 */

import {
  decryptString,
  deriveEncryptionKey,
  encryptString,
  fromBase64,
  randomBytes,
  toBase64,
  toBufferSource,
} from './security/crypto';

let workspaceKey: Uint8Array | null = null;

export function setWorkspaceKey(key: Uint8Array): void {
  workspaceKey = key;
}

export function getWorkspaceKey(): Uint8Array | null {
  return workspaceKey;
}

export function hasWorkspaceKey(): boolean {
  return workspaceKey !== null;
}

export function clearWorkspaceKey(): void {
  workspaceKey = null;
}

/** Generate a fresh random workspace data-encryption key. */
export function generateWorkspaceKey(): Uint8Array {
  return randomBytes(32);
}

async function wrappingKey(
  password: string,
  saltBase64: string,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const bits = await deriveEncryptionKey(password, saltBase64);
  return crypto.subtle.importKey('raw', toBufferSource(bits), 'AES-KW', false, usages);
}

/** Wrap (encrypt) the workspace key under a key derived from `password`. Returns base64. */
export async function wrapWorkspaceKey(
  dek: Uint8Array,
  password: string,
  saltBase64: string
): Promise<string> {
  const dekCryptoKey = await crypto.subtle.importKey('raw', toBufferSource(dek), 'AES-KW', true, [
    'wrapKey',
    'unwrapKey',
  ]);
  const kek = await wrappingKey(password, saltBase64, ['wrapKey']);
  const wrapped = await crypto.subtle.wrapKey('raw', dekCryptoKey, kek, 'AES-KW');
  return toBase64(new Uint8Array(wrapped));
}

/** Unwrap the workspace key with a key derived from `password`. Returns raw DEK bytes. */
export async function unwrapWorkspaceKey(
  wrappedBase64: string,
  password: string,
  saltBase64: string
): Promise<Uint8Array> {
  const kek = await wrappingKey(password, saltBase64, ['unwrapKey']);
  const dekCryptoKey = await crypto.subtle.unwrapKey(
    'raw',
    toBufferSource(fromBase64(wrappedBase64)),
    kek,
    'AES-KW',
    'AES-KW',
    true,
    ['wrapKey', 'unwrapKey']
  );
  const raw = await crypto.subtle.exportKey('raw', dekCryptoKey);
  return new Uint8Array(raw);
}

/** Encrypt a UTF-8 string under the workspace key. Returns base64 ciphertext + iv. */
export async function encryptWithWorkspaceKey(
  plaintext: string
): Promise<{ iv: string; data: string }> {
  const key = workspaceKey;
  if (!key) throw new Error('Workspace is locked. Sign in to access stored data.');
  const { iv, ciphertext } = await encryptString(plaintext, key);
  return { iv, data: ciphertext };
}

/** Decrypt a value produced by `encryptWithWorkspaceKey` under the workspace key. */
export async function decryptWithWorkspaceKey(payload: {
  iv: string;
  data: string;
}): Promise<string> {
  const key = workspaceKey;
  if (!key) throw new Error('Workspace is locked. Sign in to access stored data.');
  return decryptString({ iv: payload.iv, ciphertext: payload.data }, key);
}
