// Simplified local password helpers. Hashing is handled by the local Node.js backend (scrypt).

export const MIN_PASSWORD_LENGTH = 4;

/** Length as the user sees it: characters of the NFC form. */
export const passwordLength = (password: string): number => [...password.normalize('NFC')].length;

/** Whether two inputs are the same password (NFC-normalized). */
export const samePassword = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC');

// Look-alike characters (0/O, 1/l/I) are left out.
const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

/** Generate a readable temporary password. Works over plain HTTP in LAN as well. */
export function generateTempPassword(length = 8): string {
  const alphabet = TEMP_PASSWORD_ALPHABET;
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bound = 256 - (256 % alphabet.length);
    while (out.length < length) {
      for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
        if (byte < bound && out.length < length) out += alphabet[byte % alphabet.length];
      }
    }
    return out;
  }
  while (out.length < length) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}
