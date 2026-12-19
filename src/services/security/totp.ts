/**
 * Minimal, standards-based TOTP (RFC 6238) built on the Web Crypto API.
 *
 * Compatible with Google Authenticator, Authy and other RFC 6238 clients.
 * Secrets are base32-encoded; verification uses a small drift window.
 */

import { toBufferSource } from './crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Uint8Array {
  const clean = input.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function hmacSha1(keyBytes: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', toBufferSource(keyBytes), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, toBufferSource(message));
  return new Uint8Array(signature);
}

async function hotp(secret: string, counter: number): Promise<string> {
  const keyBytes = base32Decode(secret);
  const message = new Uint8Array(8);
  let temp = counter;
  for (let i = 7; i >= 0; i--) {
    message[i] = temp & 0xff;
    temp = Math.floor(temp / 256);
  }
  const digest = await hmacSha1(keyBytes, message);
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export async function generateTotp(secret: string, timestamp = Date.now(), step = 30): Promise<string> {
  return hotp(secret, Math.floor(timestamp / 1000 / step));
}

export interface VerifyTotpOptions {
  step?: number;
  /** Number of steps of clock drift accepted on either side. */
  window?: number;
}

export async function verifyTotp(secret: string, token: string, options: VerifyTotpOptions = {}): Promise<boolean> {
  return (await verifyTotpCounter(secret, token, options)) !== null;
}

/**
 * Verify a TOTP and return the matched RFC 6238 time-step counter.
 *
 * Callers use the counter to prevent replay: a code may be accepted at most
 * once, so the stored counter must strictly increase between logins.
 */
export async function verifyTotpCounter(
  secret: string,
  token: string,
  options: VerifyTotpOptions = {}
): Promise<number | null> {
  const step = options.step ?? 30;
  const window = options.window ?? 1;
  const normalized = token.replace(/\s/g, '');
  if (!/^\d{6}$/.test(normalized)) return null;
  const counter = Math.floor(Date.now() / 1000 / step);
  for (let drift = -window; drift <= window; drift++) {
    if ((await hotp(secret, counter + drift)) === normalized) return counter + drift;
  }
  return null;
}

export function otpauthUrl(params: { secret: string; accountName: string; issuer?: string }): string {
  const issuer = params.issuer ?? 'Exam Cell';
  const label = encodeURIComponent(`${issuer}:${params.accountName}`);
  const query = new URLSearchParams({ secret: params.secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${label}?${query.toString()}`;
}

const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateBackupCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((byte) => BACKUP_ALPHABET[byte % BACKUP_ALPHABET.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
}

export function generateBackupCodes(count = 8): string[] {
  return Array.from({ length: count }, () => generateBackupCode());
}
