import { beforeEach, describe, expect, it, vi } from 'vitest';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { applyAction, applyClaimedActions, PARENT_WAIT_MS, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const customerId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const debtId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const paymentId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const chequeId = '11111111-1111-4111-8111-111111111111';
const parentId = '22222222-2222-4222-8222-222222222222';
const bankBoxId = '33333333-3333-4333-8333-333333333333';
const advanceId = '44444444-4444-4444-8444-444444444444';
const deps = { user: vi.fn(), previous: vi.fn(), remember: vi.fn(), fetch: vi.fn(), chequeFor: vi.fn() };
const request = vi.fn();
let action: ClaimedAction;
let applied: Record<string, { type: string; status: string; result: unknown }>;
const response = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const run = () => applyAction(action, { request }, Date.now() + 10000, deps as unknown as ActionDependencies);
const sent = (index = 0) => {
  const [url, options] = deps.fetch.mock.calls[index];
  return { path: String(url).replace(/^.*\/api\/v1/, ''), options, body: typeof options.body === 'string' ? JSON.parse(options.body) : options.body };
};
const final = () => request.mock.calls.find(([path]) => String(path).endsWith('/result'))?.[1];
const cheque = { number: '000123', bankName: 'Synthetic Bank', partyName: 'Customer One', issueDate: '2027-01-04', dueDate: '2027-01-08' };
const receive = { target: 'DEBT', targetId: debtId, customerId, amount: '250.00', currency: 'USD', cheque };

beforeEach(() => {
  vi.resetAllMocks();
  applied = {};
  action = { id: actionId, userId, branchId, type: 'cheque.receive', attempts: 1, hasBlob: false, payload: receive };
  deps.user.mockResolvedValue({ id: userId, role: 'EMPLOYEE', isActive: true, deletedAt: null });
  deps.previous.mockImplementation(async (id: string) => applied[id] ?? null);
  deps.remember.mockImplementation(async (_action, outcome) => outcome);
  deps.chequeFor.mockResolvedValue({ id: chequeId, paymentId });
  deps.fetch.mockResolvedValue(response(201, { data: { id: debtId, payments: [{ id: paymentId, idempotencyKey: actionId }] } }));
});

describe('cheque.receive goes in as the desktop records a cheque payment', () => {
  it('pays a debt by cheque with the action id as idempotency key, and keeps the cheque id for its photos', async () => {
    await run();
    expect(sent().path).toBe(`/debts/${debtId}/payments`);
    expect(sent().body).toEqual({ amount: '250.00', currency: 'USD', paymentDate: todayInBusinessTimezone(), paymentMethod: 'CHECK', cheque, idempotencyKey: actionId });
    // The debt route answers with the debt: the cheque is found through the payment's idempotency key.
    expect(deps.chequeFor).toHaveBeenCalledWith(null, actionId);
    expect(final()).toMatchObject({ status: 'applied', result: { paymentId, chequeId } });
  });

  it('passes on the tick for a repeated cheque number', async () => {
    action.payload = { ...receive, cheque: { ...cheque, allowDuplicate: true } };
    await run();
    expect(sent().body).toMatchObject({ cheque: { number: '000123', allowDuplicate: true } });
  });

  it('pays an installment plan through its payment route', async () => {
    action.payload = { ...receive, target: 'INSTALLMENT_PLAN', note: 'Post-dated' };
    await run();
    expect(sent().path).toBe(`/installment-plans/${debtId}/payments`);
    expect(sent().body).toMatchObject({ paymentMethod: 'CHECK', notes: 'Post-dated', idempotencyKey: actionId });
  });

  it('keeps a cheque with no open debt as a customer advance, with the action id as its request id', async () => {
    deps.fetch.mockResolvedValue(response(201, { data: { id: advanceId, paymentId, currency: 'USD' } }));
    action.payload = { target: 'ADVANCE', customerId, amount: '250.00', currency: 'USD', cheque };
    await run();
    expect(sent().path).toBe(`/treasury/customers/${customerId}/advances`);
    expect(sent().body).toEqual({ amount: '250.00', currency: 'USD', businessDate: todayInBusinessTimezone(), paymentMethod: 'CHECK', cheque, requestId: actionId });
    expect(deps.chequeFor).toHaveBeenCalledWith(paymentId, actionId);
    expect(final().result).toMatchObject({ id: advanceId, paymentId, chequeId });
  });

  it("posts an employee's cheque taken yesterday on today, the only day the PC accepts for staff", async () => {
    action.createdAt = new Date(Date.now() - 86400000).toISOString();
    await run();
    expect(sent().body.paymentDate).toBe(todayInBusinessTimezone());
    action.payload = { target: 'ADVANCE', customerId, amount: '250.00', currency: 'USD', cheque };
    deps.fetch.mockClear();
    await run();
    expect(sent().body.businessDate).toBe(todayInBusinessTimezone());
  });

  it("keeps the day an admin took the cheque", async () => {
    deps.user.mockResolvedValue({ id: userId, role: 'ADMIN', isActive: true, deletedAt: null });
    action.createdAt = new Date(Date.now() - 86400000 * 2).toISOString();
    await run();
    expect(sent().body.paymentDate < todayInBusinessTimezone()).toBe(true);
  });

  it('records no cheque id when the PC has no cheque for the payment', async () => {
    deps.chequeFor.mockResolvedValue(null);
    await run();
    expect(final()).toMatchObject({ status: 'applied', result: { paymentId: null, chequeId: null } });
  });

  it.each([
    ['no target id for a debt', { ...receive, targetId: undefined }],
    ['an advance with a debt id', { ...receive, target: 'ADVANCE' }],
    ['a smuggled payment date', { ...receive, paymentDate: '2026-01-01' }],
    ['a cheque without its bank', { ...receive, cheque: { ...cheque, bankName: '' } }],
    ['a bad due date', { ...receive, cheque: { ...cheque, dueDate: '8/1/2027' } }],
    ['three decimals', { ...receive, amount: '1.005' }],
    ['a euro cheque', { ...receive, currency: 'EUR' }],
    ['a written-cheque target', { ...receive, target: 'SUPPLIER' }],
  ])('refuses %s without calling the PC', async (_name, payload) => {
    action.payload = payload;
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: expect.objectContaining({ code: 'VALIDATION_ERROR' }) });
  });

  it("shows the PC's own refusal, such as a duplicate cheque number", async () => {
    deps.fetch.mockResolvedValue(response(409, { error: { code: 'CHEQUE_DUPLICATE_REASON_REQUIRED', message: 'This cheque number and bank already exist in this branch.' } }));
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'CHEQUE_DUPLICATE_REASON_REQUIRED', message: 'This cheque number and bank already exist in this branch.' } });
  });
});

describe('cheque photo follow-up', () => {
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  beforeEach(() => {
    action = { ...action, type: 'cheque.photo', hasBlob: true, payload: { chequeActionId: parentId, side: 'back' } };
    request.mockImplementation(async (path: string) => String(path).endsWith('/blob') ? { mime: 'image/jpeg', bytes: photo } : undefined);
    deps.fetch.mockResolvedValue(response(201, { data: { id: 'photo-id', chequeId } }));
  });

  it('uploads the side to the cheque its parent recorded', async () => {
    applied[parentId] = { type: 'cheque.receive', status: 'applied', result: { id: paymentId, paymentId, chequeId } };
    await run();
    expect(sent().path).toBe(`/treasury/cheques/${chequeId}/photo?side=back`);
    expect(sent().options.headers['Content-Type']).toBe('image/jpeg');
    expect(sent().body).toBe(photo);
    expect(final()).toEqual({ status: 'applied', result: { id: 'photo-id' } });
  });

  it('waits, unreported, while its cheque has not reached the PC, and gives up only after the wait', async () => {
    action = { ...action, attempts: 300, receivedAt: new Date(Date.now() - PARENT_WAIT_MS + 60000).toISOString() };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toBeUndefined();
    action = { ...action, receivedAt: new Date(Date.now() - PARENT_WAIT_MS - 1000).toISOString() };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_NOT_APPLIED', message: 'The cheque for this cheque photo never reached the shop PC.' } });
  });

  it('is refused when the PC refused its cheque, or the parent is not a cheque', async () => {
    applied[parentId] = { type: 'cheque.receive', status: 'refused', result: { code: 'VALIDATION_ERROR' } };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_REFUSED', message: 'The shop PC refused the cheque, so its cheque photo was not attached.' } });
    request.mockClear();
    applied[parentId] = { type: 'expense.create', status: 'applied', result: { id: chequeId } };
    await run();
    expect(final().result.code).toBe('PARENT_REFUSED');
  });

  it('refuses with CHEQUE_NOT_FOUND when its applied cheque left no cheque id', async () => {
    applied[parentId] = { type: 'cheque.receive', status: 'applied', result: { paymentId: null, chequeId: null } };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: { code: 'CHEQUE_NOT_FOUND', message: 'The shop PC has no cheque for this photo.' } });
  });

  it('attaches front and back to an advance cheque', async () => {
    applied[parentId] = { type: 'cheque.receive', status: 'applied', result: { id: advanceId, paymentId, chequeId } };
    for (const side of ['front', 'back']) {
      deps.fetch.mockClear();
      action = { ...action, payload: { chequeActionId: parentId, side } };
      await run();
      expect(sent().path).toBe(`/treasury/cheques/${chequeId}/photo?side=${side}`);
    }
  });

  it('treats a side already attached as done, and refuses a bad side', async () => {
    applied[parentId] = { type: 'cheque.receive', status: 'applied', result: { chequeId } };
    deps.fetch.mockResolvedValue(response(409, { error: { code: 'CHEQUE_PHOTO_EXISTS', message: 'Already attached' } }));
    await run();
    expect(final()).toEqual({ status: 'applied', result: { alreadyAttached: true } });
    for (const [payload, result] of [[{ chequeActionId: parentId, side: 'top' }, { chequeId }]] as const) {
      request.mockClear(); deps.fetch.mockClear();
      applied[parentId] = { type: 'cheque.receive', status: 'applied', result };
      action = { ...action, payload };
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toEqual({ status: 'refused', result: expect.objectContaining({ code: 'VALIDATION_ERROR' }) });
    }
  });

  it('applies after its parent even when the relay hands the photo over first', async () => {
    const receiveAction = { id: parentId, userId, branchId, type: 'cheque.receive', attempts: 1, hasBlob: false, payload: receive };
    deps.remember.mockImplementation(async (claimed: ClaimedAction, outcome) => { applied[claimed.id] = { type: claimed.type, ...outcome }; return outcome; });
    deps.fetch.mockImplementation(async (url: string) => String(url).includes('/photo')
      ? response(201, { data: { id: 'photo-id' } }) : response(201, { data: { id: debtId, payments: [{ id: paymentId, idempotencyKey: parentId }] } }));
    request.mockImplementation(async (path: string) => path === '/outbox/claim' ? [{ ...action, id: actionId }, receiveAction]
      : String(path).endsWith('/blob') ? { mime: 'image/jpeg', bytes: photo } : undefined);
    await applyClaimedActions({ request }, Date.now() + 10000, deps as unknown as ActionDependencies);
    expect(deps.fetch.mock.calls.map(([url]) => String(url).replace(/^.*\/api\/v1/, ''))).toEqual([`/debts/${debtId}/payments`, `/treasury/cheques/${chequeId}/photo?side=back`]);
  });
});

describe('admin cheque decisions', () => {
  beforeEach(() => {
    deps.user.mockResolvedValue({ id: userId, role: 'ADMIN', isActive: true, deletedAt: null });
    deps.fetch.mockResolvedValue(response(200, { data: { id: chequeId, status: 'DEPOSITED' } }));
  });
  it.each([
    ['cheque.deposit', { chequeId, bankBoxId }, `/treasury/cheques/${chequeId}/deposit`, { bankBoxId }],
    ['cheque.clear', { chequeId }, `/treasury/cheques/${chequeId}/clear`, {}],
    ['cheque.bounce', { chequeId, reason: 'Insufficient funds' }, `/treasury/cheques/${chequeId}/bounce`, { reason: 'Insufficient funds' }],
    ['cheque.bounce', { chequeId }, `/treasury/cheques/${chequeId}/bounce`, {}],
  ])('%s reaches the existing cheque route with the day it was decided', async (type, payload, path, body) => {
    action = { ...action, type, payload };
    await run();
    expect(sent().path).toBe(path);
    expect(sent().body).toEqual({ ...body, businessDate: todayInBusinessTimezone() });
    expect(final()).toEqual({ status: 'applied', result: { id: chequeId, status: 'DEPOSITED' } });
  });
  it.each([
    ['a deposit without a bank box', 'cheque.deposit', { chequeId }],
    ['a clear with a bank fee', 'cheque.clear', { chequeId, bankFee: { amount: '5', boxId: bankBoxId } }],
    ['a bad cheque id', 'cheque.clear', { chequeId: 'abc' }],
  ])('refuses %s without calling the PC', async (_name, type, payload) => {
    action = { ...action, type, payload };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final().status).toBe('refused');
  });
  it("keeps the PC's refusal of a staff member deciding a cheque", async () => {
    deps.user.mockResolvedValue({ id: userId, role: 'EMPLOYEE', isActive: true, deletedAt: null });
    deps.fetch.mockResolvedValue(response(403, { error: { code: 'FORBIDDEN', message: 'Only administrators may decide cheques' } }));
    action = { ...action, type: 'cheque.deposit', payload: { chequeId, bankBoxId } };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'FORBIDDEN', message: 'Only administrators may decide cheques' } });
  });
});
