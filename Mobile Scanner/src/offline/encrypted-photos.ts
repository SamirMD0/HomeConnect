import type { LocalDb } from './local-db';
const photoId = (path: string) => path.slice('cipher-photo:'.length);
export async function copyEncryptedPhoto(db: LocalDb, source: string, id: string) {
  const { File } = await import('expo-file-system');
  const bytes = await new File(source).bytes();
  if (!bytes.byteLength || bytes.byteLength > 2 * 1024 * 1024)
    throw new Error('Choose a photo smaller than 2 MB.');
  await db.exec('INSERT INTO cloud_photos(id,bytes) VALUES (?,?)', [id, bytes]);
  return { path: `cipher-photo:${id}`, size: bytes.byteLength };
}
/**
 * The saved photo's bytes, ready to send as a request body. Not a Blob: React
 * Native's Blob refuses byte arrays ("Creating blobs from 'ArrayBuffer' and
 * 'ArrayBufferView' are not supported"), which left every cloud photo waiting
 * for its upload. Its fetch sends a Uint8Array body as is.
 */
export async function readEncryptedPhoto(db: LocalDb, path: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!path.startsWith('cipher-photo:'))
    throw new Error('This saved photo needs secure storage migration.');
  const row = (
    await db.query<{ bytes: Uint8Array }>('SELECT bytes FROM cloud_photos WHERE id=?', [
      photoId(path),
    ])
  )[0];
  if (!row) throw new Error('The saved bill photo is missing. Check it on the shop PC.');
  return Uint8Array.from(row.bytes);
}
export const removeEncryptedPhoto = (db: LocalDb, path: string) =>
  db.exec('DELETE FROM cloud_photos WHERE id=?', [photoId(path)]);
