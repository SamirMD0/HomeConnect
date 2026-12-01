/**
 * Browser preview stand-in for src/offline/expo-db.ts.
 *
 * Metro swaps this in ONLY for the web platform (see metro.config.js). Phones keep
 * the SQLCipher-encrypted database; a browser has no SQLCipher, so the preview
 * uses expo-sqlite's plain web build. Only for test data from the local preview
 * relay: never pair the browser preview with the live relay.
 */
import * as real from '../src/offline/expo-db';
import { migratePlainDb, type MigrationIo } from '../src/offline/encrypted-migration';
import { DB_KEY, PIN_KEY, secretStorage } from '../src/security/storage';

export type { PhoneDb } from '../src/offline/expo-db';
export const { serialDatabase, verifyCipher, databaseFileUri } = real;

const WEB_DB = 'hc-web-preview-cloud.db';
const noPlainDb: MigrationIo = {
  exists: async () => false,
  openPlain: async () => {
    throw new Error('No plain database in the browser preview.');
  },
  deletePlain: async () => {},
  draftFiles: async () => [],
  readPhoto: async () => new Uint8Array(),
  removePhoto: async () => {},
  deleteDraftFiles: async () => {},
};
export const nativeMigrationIo = async () => noPlainDb;

let opened: Promise<real.PhoneDb> | null = null;
export function openLocalDb(): Promise<real.PhoneDb> {
  return (opened ??= (async () => {
    const sqlite = await import('expo-sqlite');
    const db = real.serialDatabase(await sqlite.openDatabaseAsync(WEB_DB, { useNewConnection: true }));
    await migratePlainDb(db, noPlainDb);
    return db;
  })().catch((error) => {
    opened = null;
    throw error;
  }));
}
export async function deleteLocalDb() {
  const db = opened ? await opened : null;
  await db?.close();
  opened = null;
  const sqlite = await import('expo-sqlite');
  await sqlite.deleteDatabaseAsync(WEB_DB).catch(() => {});
  await secretStorage.remove(DB_KEY);
  await secretStorage.remove(PIN_KEY);
}
