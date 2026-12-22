import type { RelayUser } from './client';
import type { AccountInput } from './inputs';
import type { UserCipher } from './user-crypto';

export type StoredCredential = Pick<RelayUser,
  'id' | 'passwordEnc' | 'codeEnc' | 'codeExpiresAt' | 'codeAttempts' | 'credentialVersion' | 'credentialPending'>;

/**
 * What the PC's account list changes in one stored row, or null for nothing.
 * The PC is the only authority, except for a password chosen on a phone that it
 * has not collected yet (same version, pending).
 */
export function credentialChange(row: StoredCredential, account: AccountInput, cipher: UserCipher) {
  const version = account.credentialVersion!;
  const sameVersion = row.credentialVersion === version;
  const password = cipher.decrypt(row.passwordEnc, row.id, 'password');
  // A waiting password the current key cannot read is lost: the PC's values apply.
  if (sameVersion && row.credentialPending && password !== null) return null;
  const hash = account.passwordHash ?? null;
  const code = account.codeHash ?? null;
  const expires = code && account.codeExpiresAt ? new Date(account.codeExpiresAt) : null;
  const unchanged = sameVersion && !row.credentialPending
    && password === hash && cipher.decrypt(row.codeEnc, row.id, 'code') === code
    && row.codeExpiresAt?.getTime() === expires?.getTime()
    // A value left under an old key counts as changed when nothing should be stored.
    && (hash !== null || row.passwordEnc === null) && (code !== null || row.codeEnc === null);
  if (unchanged) return null;
  return {
    passwordEnc: hash === null ? null : cipher.encrypt(hash, row.id, 'password'),
    codeEnc: code === null ? null : cipher.encrypt(code, row.id, 'code'),
    codeExpiresAt: expires,
    codeAttempts: sameVersion ? row.codeAttempts : 0,
    credentialVersion: version,
    credentialPending: false,
    updatedAt: new Date(),
  };
}
