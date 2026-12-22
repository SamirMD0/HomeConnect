import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export type CredentialField = 'password' | 'code';

/**
 * Encrypts password and code hashes with the key held only in the relay's
 * environment, so a copy of the database alone cannot be used to guess them.
 * The user id and field name are authenticated: a value cannot be moved.
 */
export function createUserCipher(encodedKey: string) {
  const key = Buffer.from(encodedKey, 'base64');
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(encodedKey) || key.length !== 32)
    throw new Error('RELAY_USER_KEY must be 32 bytes, base64 encoded');
  const context = (userId: string, field: CredentialField) => Buffer.from(`${userId}:${field}`);
  return {
    /** Changes with the key, so the PC knows to send accounts again. */
    keyId: createHmac('sha256', key).update('relay-user-key-id').digest('hex').slice(0, 16),
    encrypt(value: string, userId: string, field: CredentialField) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(context(userId, field));
      const sealed = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64');
    },
    /** Null for nothing stored, another key, or a moved or damaged value. */
    decrypt(stored: string | null, userId: string, field: CredentialField): string | null {
      if (!stored) return null;
      try {
        const bytes = Buffer.from(stored, 'base64');
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
        decipher.setAAD(context(userId, field));
        decipher.setAuthTag(bytes.subarray(12, 28));
        return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}
export type UserCipher = ReturnType<typeof createUserCipher>;
