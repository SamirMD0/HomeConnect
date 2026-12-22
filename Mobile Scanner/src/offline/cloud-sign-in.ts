import appConfig from '../../app.json';
import { parseCloudPairing, type CloudPairing } from './cloud-pairing';

/** Built into the app: a new phone has nothing to scan or type. */
export const RELAY_URL: string = appConfig.expo.extra.relayUrl;
/** A sleeping free server takes up to a minute to wake. */
export const SIGN_IN_TIMEOUT_MS = 90_000;
export const SLOW_AFTER_MS = 3_000;
export const SLOW_MESSAGE = 'Connecting, this can take up to a minute';
/** The answer to a used code may be lost on the way back. */
export const LOST_ANSWER_HINT = 'If this keeps failing, sign in with the password you just chose.';

export type SignInRequest =
  | { kind: 'login'; username: string; password: string }
  | { kind: 'activate'; username: string; code: string; newPassword: string };

export class SignInError extends Error {}

/** One request, never repeated by itself: a code works once and wrong tries are counted. */
export async function signIn(
  request: SignInRequest,
  deviceName: string,
  options: { relay?: string; fetch?: typeof fetch; timeoutMs?: number } = {}
): Promise<CloudPairing> {
  const relay = (options.relay ?? RELAY_URL).replace(/\/+$/, '');
  if (!relay.startsWith('https://')) throw new SignInError('The server address must use HTTPS.');
  const { kind, ...fields } = request;
  const unreachable = () => new SignInError(
    'Cannot reach the server. Check the internet connection and try again.' + (kind === 'activate' ? ` ${LOST_ANSWER_HINT}` : ''));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
  let response: Response, body: { error?: { message?: string } } & Record<string, unknown>;
  try {
    response = await (options.fetch ?? fetch)(`${relay}/relay/v1/auth/${kind}`, {
      method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, deviceName }),
    });
    body = await response.json();
  } catch {
    throw unreachable();
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) {
    const pairing = parseCloudPairing(JSON.stringify({ ...body, relay }));
    if (pairing) return pairing;
    throw unreachable();
  }
  if (response.status === 404) throw new SignInError('Sign-in is not ready yet. Try again later.');
  if (response.status === 429) {
    const minutes = Math.ceil(Number(response.headers.get('retry-after')) / 60);
    throw new SignInError(minutes > 0 ? `Too many tries. Wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again.` : 'Too many tries. Wait and try again.');
  }
  const message = body?.error?.message;
  // A failure on the server after the code was saved looks like any other failure.
  if (!message || response.status >= 500 && kind === 'activate')
    throw message ? new SignInError(`${message} ${LOST_ANSWER_HINT}`) : unreachable();
  throw new SignInError(message);
}
