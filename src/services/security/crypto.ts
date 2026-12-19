/**
 * Cryptography helpers built exclusively on the Web Crypto API.
 *
 * - Passwords are stored as PBKDF2-HMAC-SHA512 verifiers (never plaintext).
 *   SHA-512 keeps a 256-bit security margin even under Grover's algorithm;
 *   legacy PBKDF2-SHA256 records still verify and are upgraded on login.
 * - Sensitive local fields can be encrypted at rest with AES-GCM.
 * - Comparisons are constant-time to avoid trivial timing oracles.
 *
 * Note: browser-local protection is not a substitute for server-enforced
 * authentication. Treat all derived material as sensitive.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_ITERATIONS = 210_000;

/** Password KDF identifiers persisted alongside each verifier. */
export type PasswordKdf = 'PBKDF2-SHA256' | 'PBKDF2-SHA512';

/** KDF used for every newly hashed password. */
export const CURRENT_PASSWORD_KDF: PasswordKdf = 'PBKDF2-SHA512';

const LEGACY_PASSWORD_KDF: PasswordKdf = 'PBKDF2-SHA256';

/**
 * Narrow a typed array to `BufferSource`. Required because TypeScript 5.7+
 * models `Uint8Array` as generic over `ArrayBufferLike`, while Web Crypto APIs
 * expect an `ArrayBuffer`-backed view.
 */
export function toBufferSource(bytes: Uint8Array): BufferSource {
  return bytes as unknown as BufferSource;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function randomToken(length = 32): string {
  return toBase64(randomBytes(length))
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, length);
}

export async function sha256Hex(text: string): Promise<string> {
  return sha256HexOfBuffer(encoder.encode(text).buffer as ArrayBuffer);
}

export async function sha512Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-512', encoder.encode(text).buffer as ArrayBuffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256HexOfBuffer(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function derivePasswordBits(
  password: string,
  salt: Uint8Array,
  iterations: number,
  kdf: PasswordKdf = LEGACY_PASSWORD_KDF
): Promise<ArrayBuffer> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  return crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toBufferSource(salt),
      iterations,
      hash: kdf === 'PBKDF2-SHA512' ? 'SHA-512' : 'SHA-256',
    },
    keyMaterial,
    kdf === 'PBKDF2-SHA512' ? 512 : 256
  );
}

export interface PasswordRecord {
  salt: string;
  hash: string;
  iterations: number;
  kdf: PasswordKdf;
}

export async function hashPassword(password: string): Promise<PasswordRecord> {
  const salt = randomBytes(16);
  const bits = await derivePasswordBits(password, salt, PBKDF2_ITERATIONS, CURRENT_PASSWORD_KDF);
  return {
    salt: toBase64(salt),
    hash: toBase64(new Uint8Array(bits)),
    iterations: PBKDF2_ITERATIONS,
    kdf: CURRENT_PASSWORD_KDF,
  };
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

export async function verifyPassword(
  password: string,
  record: Omit<PasswordRecord, 'kdf'> & { kdf?: PasswordKdf }
): Promise<boolean> {
  const bits = await derivePasswordBits(
    password,
    fromBase64(record.salt),
    record.iterations,
    record.kdf ?? LEGACY_PASSWORD_KDF
  );
  return constantTimeEqual(toBase64(new Uint8Array(bits)), record.hash);
}

// ---------------------------------------------------------------------------
// Symmetric encryption (AES-GCM) for sensitive local fields
// ---------------------------------------------------------------------------

async function importAesKey(rawKey: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', toBufferSource(rawKey), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function deriveEncryptionKey(
  passphrase: string,
  saltBase64: string
): Promise<Uint8Array> {
  const bits = await derivePasswordBits(passphrase, fromBase64(saltBase64), PBKDF2_ITERATIONS);
  return new Uint8Array(bits);
}

export interface EncryptedPayload {
  iv: string;
  ciphertext: string;
}

export async function encryptString(
  plaintext: string,
  rawKey: Uint8Array
): Promise<EncryptedPayload> {
  const key = await importAesKey(rawKey);
  const iv = randomBytes(12);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toBufferSource(iv) },
    key,
    encoder.encode(plaintext)
  );
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(cipher)) };
}

export async function decryptString(
  payload: EncryptedPayload,
  rawKey: Uint8Array
): Promise<string> {
  const key = await importAesKey(rawKey);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toBufferSource(fromBase64(payload.iv)) },
    key,
    toBufferSource(fromBase64(payload.ciphertext))
  );
  return decoder.decode(plain);
}

// ---------------------------------------------------------------------------
// Binary encryption (AES-GCM) for files/blobs
// ---------------------------------------------------------------------------

export interface EncryptedBlobPayload {
  iv: string; // base64
  ciphertext: ArrayBuffer;
}

export async function encryptBytes(
  data: ArrayBuffer,
  rawKey: Uint8Array
): Promise<EncryptedBlobPayload> {
  const key = await importAesKey(rawKey);
  const iv = randomBytes(12);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toBufferSource(iv) },
    key,
    data
  );
  return { iv: toBase64(iv), ciphertext: cipher };
}

export async function decryptBytes(
  payload: EncryptedBlobPayload,
  rawKey: Uint8Array
): Promise<ArrayBuffer> {
  const key = await importAesKey(rawKey);
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toBufferSource(fromBase64(payload.iv)) },
    key,
    payload.ciphertext
  );
}

/**
 * Pack encrypted bytes into a single blob: [ "ECF1" magic (4 bytes) ][ivLen(1)][iv][ciphertext]
 * This allows storage as a single file in Supabase Storage.
 */
export async function encryptBlobForStorage(blob: Blob, rawKey: Uint8Array): Promise<Blob> {
  const data = await blob.arrayBuffer();
  const { iv, ciphertext } = await encryptBytes(data, rawKey);
  const ivBytes = fromBase64(iv);
  const header = new Uint8Array(4 + 1 + ivBytes.length);
  header.set([0x45, 0x43, 0x46, 0x31], 0); // 'ECF1'
  header[4] = ivBytes.length;
  header.set(ivBytes, 5);
  return new Blob([header, ciphertext], { type: 'application/octet-stream' });
}

export async function decryptBlobFromStorage(blob: Blob, rawKey: Uint8Array): Promise<Blob> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const isEcf1 = bytes.length > 5 && bytes[0] === 0x45 && bytes[1] === 0x43 && bytes[2] === 0x46 && bytes[3] === 0x31;
  if (!isEcf1) {
    // Not encrypted (legacy/plain) - return as-is.
    return blob;
  }
  const ivLen = bytes[4];
  const iv = bytes.slice(5, 5 + ivLen);
  const ciphertext = buf.slice(5 + ivLen);
  const plain = await decryptBytes({ iv: toBase64(iv), ciphertext }, rawKey);
  return new Blob([plain]);
}
