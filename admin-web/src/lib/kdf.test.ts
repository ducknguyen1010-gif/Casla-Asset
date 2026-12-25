import { describe, expect, it } from 'vitest';
import { MIN_PASSWORD_LENGTH, generateTempPassword, passwordLength, samePassword } from './kdf';

describe('simplified local password helpers', () => {
  it('uses min password length 4', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(4);
  });

  it('treats NFC and NFD Vietnamese spellings as equal', () => {
    const composed = 'Mật khẩu'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);
    expect(samePassword(composed, decomposed)).toBe(true);
    expect(samePassword(composed, 'Mat khau')).toBe(false);
  });

  it('counts NFC code points', () => {
    const short = 'Việt'.normalize('NFD');
    expect(passwordLength(short)).toBe(4);
  });

  it('generates readable temporary passwords', () => {
    const passwords = new Set(Array.from({ length: 100 }, () => generateTempPassword()));
    expect(passwords.size).toBe(100);
    for (const p of passwords) expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]{8}$/);
  });
});
