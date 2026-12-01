/**
 * Browser preview stand-in for expo-secure-store.
 *
 * Metro swaps this in ONLY for the web platform (see metro.config.js), so the
 * Android/iOS builds keep the real encrypted store. It exists so the app can be
 * opened in a desktop browser for layout and flow checks against a LOCAL test
 * backend. Values sit in plain localStorage: never sign in to real shop data
 * from the browser preview.
 */
const PREFIX = 'hc-web-preview.';

export const AFTER_FIRST_UNLOCK = 0;
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;
export const ALWAYS = 2;
export const WHEN_PASSCODE_SET_THIS_DEVICE_ONLY = 3;
export const ALWAYS_THIS_DEVICE_ONLY = 4;
export const WHEN_UNLOCKED = 5;
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 6;

export type SecureStoreOptions = Record<string, unknown>;

export const isAvailableAsync = async () => typeof localStorage !== 'undefined';
export const getItemAsync = async (key: string, _options?: SecureStoreOptions) =>
  localStorage.getItem(PREFIX + key);
export const setItemAsync = async (key: string, value: string, _options?: SecureStoreOptions) => {
  localStorage.setItem(PREFIX + key, value);
};
export const deleteItemAsync = async (key: string, _options?: SecureStoreOptions) => {
  localStorage.removeItem(PREFIX + key);
};
export const getItem = (key: string) => localStorage.getItem(PREFIX + key);
export const setItem = (key: string, value: string) => localStorage.setItem(PREFIX + key, value);
export const canUseBiometricAuthentication = () => false;
