import { z } from 'zod';

/** Employee code, phone number or similar. ASCII only, compared case-insensitively. */
export const identifierSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._@+-]{3,64}$/, 'must be 3-64 characters from A-Z, a-z, 0-9 and . _ @ + -');

export const nameSchema = z.string().trim().min(1).max(100);
export const roleSchema = z.enum(['admin', 'user']);

/** Every company: the value of `company_code` for a user who is not limited to one. */
export const ALL_COMPANIES = '*';

/** A company code as the plant master data writes it, or '*' for every company. */
export const companyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^(\*|[0-9A-Z]{1,10})$/, "must be a company code (letters and digits) or '*'");

export const passwordSchema = z
  .string()
  .refine(
    (value) => {
      const len = [...value.normalize('NFC')].length;
      return len >= 4 && len <= 128;
    },
    { message: 'must be 4-128 characters' },
  );

export const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
