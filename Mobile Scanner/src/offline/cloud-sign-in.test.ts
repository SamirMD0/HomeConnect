import { describe, expect, it, vi } from 'vitest';
import { LOST_ANSWER_HINT, RELAY_URL, SIGN_IN_TIMEOUT_MS, SLOW_AFTER_MS, signIn } from './cloud-sign-in';
import { parseCloudPairing, parseDeviceProfile } from './cloud-pairing';
import { unsentCount, unsentWarning } from './unsent';
import { accountRole, mayInvoice } from '../permissions/account-role';
import { can } from '../permissions/can';
import { mayAddProducts } from '../products/product-access';
import { saleProblems } from '@shared/new-sale-model';

const answer = {
  v: 1, deviceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  userName: 'Sara', role: 'EMPLOYEE', accountRole: 'ACCOUNTANT', username: 'sara',
  branchIds: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'], token: 'a'.repeat(43),
};
const login = { kind: 'login', username: 'sara', password: 'secret-password' } as const;
const activate = { kind: 'activate', username: 'sara', code: 'ABCD-2345', newPassword: 'secret-password' } as const;
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
const run = (request: typeof login | typeof activate, fetcher: typeof fetch) =>
  signIn(request, 'Galaxy A15', { relay: 'https://relay.example', fetch: fetcher });

describe('signing in without a QR code', () => {
  it('uses the built-in HTTPS address, waits 90 seconds and speaks up after 3', () => {
    expect(RELAY_URL).toBe('https://home-connect-relay.onrender.com');
    expect([SIGN_IN_TIMEOUT_MS, SLOW_AFTER_MS]).toEqual([90_000, 3_000]);
  });

  it.each([login, activate])('turns the $kind answer into the same pairing a QR scan makes', async (request) => {
    const fetcher = reply(200, answer);
    const pairing = await run(request, fetcher);
    expect(pairing).toEqual({ v: 1, relay: 'https://relay.example', token: answer.token, deviceId: answer.deviceId,
      userId: answer.userId, userName: 'Sara', role: 'EMPLOYEE', accountRole: 'ACCOUNTANT', branchIds: answer.branchIds });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://relay.example/relay/v1/auth/${request.kind}`);
    const { kind: _kind, ...fields } = request;
    expect(JSON.parse(init.body as string)).toEqual({ ...fields, deviceName: 'Galaxy A15' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('refuses a plain HTTP address without sending anything', async () => {
    const fetcher = reply(200, answer);
    await expect(signIn(login, 'x', { relay: 'http://relay.example', fetch: fetcher })).rejects.toThrow('HTTPS');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('shows the server message, and the wait after too many tries', async () => {
    await expect(run(login, reply(401, { error: { message: 'Wrong username or password.' } }))).rejects.toThrow('Wrong username or password.');
    await expect(run(login, reply(503, { error: { message: 'The server is busy. Try again.' } }))).rejects.toThrow(/^The server is busy\. Try again\.$/);
    await expect(run(login, reply(429, {}, { 'retry-after': '240' }))).rejects.toThrow('Wait 4 minutes');
    await expect(run(login, reply(404, {}))).rejects.toThrow('not ready');
  });

  it('after a lost answer to a code, says to sign in with the new password, and never retries', async () => {
    const lost = vi.fn(async () => { throw new TypeError('Network request failed'); });
    await expect(run(activate, lost)).rejects.toThrow(LOST_ANSWER_HINT);
    expect(lost).toHaveBeenCalledOnce();
    await expect(run(activate, reply(500, { error: { message: 'Relay request failed.' } }))).rejects.toThrow(LOST_ANSWER_HINT);
    const failure = await run(login, lost).catch((error: Error) => error.message);
    expect(failure).toContain('Cannot reach the server');
    expect(failure).not.toContain(LOST_ANSWER_HINT);
  });

  it('gives up when the time is over', async () => {
    const hang = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) =>
      init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))) as typeof fetch;
    await expect(signIn(login, 'x', { relay: 'https://relay.example', fetch: hang, timeoutMs: 5 })).rejects.toThrow('Cannot reach');
  });
});

describe('sign out with unsent work', () => {
  const row = (local_status: 'queued' | 'awaiting_photo' | 'sent' | 'applied' | 'failed', archived = 0) => ({ local_status, archived });
  it('counts only what has not reached the server', () => {
    expect(unsentCount([row('queued'), row('awaiting_photo'), row('sent'), row('applied'), row('failed'), row('queued', 1)])).toBe(2);
    expect(unsentWarning(1)).toContain('1 item has not been sent');
    expect(unsentWarning(3)).toContain('3 items have not been sent');
    expect(unsentWarning(null)).toContain('Could not check');
  });
});

describe('accountant rights', () => {
  const draft = { mode: 'INVOICE', currency: 'USD', orderDate: '2026-12-22', customerId: 'c', salesChannel: 'SHOP_DIRECT',
    deliveryDate: '', deliveryFee: '0', deliveryAddress: '', debtDueDate: '2027-01-01', notes: '', lines: [], payments: [] } as never;
  const invoiceRefused = (role: string | undefined) => saleProblems(draft, 90000, mayInvoice(role)).some((text) => text.includes('makes invoices'));

  it.each([
    ['ADMIN', 'ADMIN', true, true],
    ['EMPLOYEE', 'ACCOUNTANT', true, true],
    ['EMPLOYEE', 'EMPLOYEE', false, false],
  ])('data role %s with account role %s: invoices %s, adds products %s', (role, account, invoices, products) => {
    const pairing = { role, accountRole: account };
    expect(!invoiceRefused(accountRole(pairing))).toBe(invoices);
    expect(mayAddProducts(accountRole(pairing), null)).toBe(products);
    // Nothing an employee can do is taken away.
    for (const right of ['orders.create', 'payments.create', 'customers.create', 'sell', 'stock'] as const)
      expect(can(right, { role })).toBe(true);
  });

  it('falls back to the pairing role for a pairing saved before account roles, keeping the PC figure for products', () => {
    const old = parseCloudPairing(JSON.stringify({ ...answer, relay: 'https://relay.example', accountRole: undefined }))!;
    expect(old.accountRole).toBeUndefined();
    expect(accountRole(old)).toBe('EMPLOYEE');
    expect(mayAddProducts(accountRole(old), 'ACCOUNTANT')).toBe(true);
    expect(parseDeviceProfile(old)).not.toHaveProperty('accountRole');
  });

  it('lets an accountant signed in on the shop Wi-Fi keep selling', () => {
    expect(can('orders.create', { role: 'ACCOUNTANT' })).toBe(true);
    expect(can('reports.read', { role: 'ACCOUNTANT' })).toBe(false);
  });
});
