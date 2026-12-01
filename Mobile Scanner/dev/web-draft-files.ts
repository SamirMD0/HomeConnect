/**
 * Browser preview only: the sales drafts (new order, take payment) keep two
 * JSON slots in the phone's document folder. A browser has none, so the web
 * build points `expo-file-system/legacy` at this localStorage stand-in for
 * src/sales/draft-files.ts only (metro.config.js). Phone builds are unchanged.
 */
const PREFIX = 'hc-web-preview.draft-files:';

export const documentDirectory = 'web-preview://documents/';

export async function makeDirectoryAsync(_uri: string, _options?: { intermediates?: boolean }) {}

export async function getInfoAsync(uri: string) {
  return { exists: localStorage.getItem(PREFIX + uri) !== null, uri };
}

export async function readAsStringAsync(uri: string) {
  const value = localStorage.getItem(PREFIX + uri);
  if (value === null) throw new Error(`No such file: ${uri}`);
  return value;
}

export async function writeAsStringAsync(uri: string, value: string) {
  localStorage.setItem(PREFIX + uri, value);
}

export async function deleteAsync(uri: string, _options?: { idempotent?: boolean }) {
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX + uri)) localStorage.removeItem(key);
}
