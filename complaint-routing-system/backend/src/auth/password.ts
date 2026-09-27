/**
 * Password hashing with Node's built-in crypto.scrypt (decision F1): no native
 * module, no new dependency.
 *
 *   scrypt$32768$8$1$<salt base64>$<hash base64>
 *
 * 16-byte random salt, N = 32768, r = 8, p = 1, 64-byte key, maxmem 64 MiB.
 * Verification reads the parameters from the stored string and compares with
 * timingSafeEqual; a malformed stored string verifies as false, never throws.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (
  password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

export const SCRYPT_N = 32768;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const SCRYPT_KEYLEN = 64;
export const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(plain, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(plain: string, stored: string | null | undefined): Promise<boolean> {
  try {
    if (typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, nText, rText, pText, saltText, hashText] = parts;
    const N = Number(nText), r = Number(rText), p = Number(pText);
    if (![N, r, p].every((v) => Number.isInteger(v) && v > 0)) return false;
    const salt = Buffer.from(saltText, 'base64');
    const expected = Buffer.from(hashText, 'base64');
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = await scryptAsync(plain, salt, expected.length, { N, r, p, maxmem: SCRYPT_MAXMEM });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
