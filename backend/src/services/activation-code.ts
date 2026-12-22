import bcrypt from 'bcrypt';
import { randomInt } from 'node:crypto';

/** No look-alikes (0/O, 1/I/L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
export const CODE_MAX_TRIES = 5;
export const CODE_VALID_MS = 7 * 24 * 60 * 60 * 1000;

/** Ignores case, spaces and the dash. */
export const normalizeCode = (input: string) => input.replace(/[\s-]/g, '').toUpperCase();

/** A new code: `code` is shown once, `fields` are what the database keeps. */
export async function issueCode() {
  const raw = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return {
    code: `${raw.slice(0, 4)}-${raw.slice(4)}`,
    fields: {
      activationCodeHash: await bcrypt.hash(raw, 12),
      activationExpiresAt: new Date(Date.now() + CODE_VALID_MS),
      activationAttempts: 0,
    },
  };
}

export const NO_CODE = { activationCodeHash: null, activationExpiresAt: null, activationAttempts: 0 };
