import crypto from 'node:crypto';

const KEY_LEN = 32;
const SALT_BYTES = 16;
const SCRYPT_OPTS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };

/** Hash a password with Node's built-in scrypt (NFC-normalized). */
export function hashPassword(password: string): string {
  const normalized = password.normalize('NFC');
  const salt = crypto.randomBytes(SALT_BYTES);
  const derived = crypto.scryptSync(normalized, salt, KEY_LEN, SCRYPT_OPTS);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

/** Verify a password against a stored `scrypt$<saltHex>$<hashHex>` string. */
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length !== KEY_LEN) return false;
    const derived = crypto.scryptSync(password.normalize('NFC'), salt, KEY_LEN, SCRYPT_OPTS);
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function randomToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function safeEqualStrings(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function sha256Hex(input: string | Uint8Array): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}
