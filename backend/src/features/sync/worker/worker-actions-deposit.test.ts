import { beforeEach, describe, expect, it, vi } from 'vitest';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { resolveActionLink, type ActionLookups } from '../../notifications/action-links';
import { applyAction, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
// A shop id that is a valid GUID but not an RFC version 4 one.
const customerId = 'dddddddd-dddd-0ddd-0ddd-dddddddddddd';
const depositId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const boxId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const salesOrderId = '11111111-1111-4111-8111-111111111111';
const lbpBoxId = '22222222-2222-4222-8222-222222222222';
const deps = { user: vi.fn(), previous: vi.fn(), remember: vi.fn(), fetch: vi.fn(), chequeFor: vi.fn() };
const request = vi.fn();
let action: ClaimedAction;
const response = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const refused = (code: string) => response(409, { error: { code, message: code } });
const run = (type: string, payload: unknown) => {
  action = { ...action, type, payload };
  return applyAction(action, { request }, Date.now() + 10000, deps as unknown as ActionDependencies);
};
const sent = (index = 0) => {
  const [url, options] = deps.fetch.mock.calls[index]!;
  return { path: String(url).replace(/^.*\/api\/v1/, ''), body: JSON.parse(options.body) };
};
const final = () => request.mock.calls.find(([path]) => String(path).endsWith('/result'))?.[1];
const as = (role: string) => deps.user.mockResolvedValue({ id: userId, role, isActive: true, deletedAt: null });
const cash = { customerId, amount: '200.00', currency: 'USD', paymentMethod: 'CASH', boxId, salesOrderId };
const today = todayInBusinessTimezone();

beforeEach(() => {
  vi.resetAllMocks();
  action = { id: actionId, userId, branchId, type: 'deposit.create', attempts: 1, hasBlob: false, payload: cash };
  as('EMPLOYEE');
  deps.previous.mockResolvedValue(null);
  deps.remember.mockImplementation(async (_action, outcome) => outcome);
  deps.chequeFor.mockResolvedValue(null);
  deps.fetch.mockImplementation(async () => response(201, { data: { id: depositId, customerId } }));
});

describe('deposits sent from a phone', () => {
  it('saves a deposit with the action id as its request id', async () => {
    await run('deposit.create', { ...cash, note: 'For the fridge' });
    expect(sent()).toEqual({ path: `/treasury/customers/${customerId}/advances`,
      body: { amount: '200.00', currency: 'USD', paymentMethod: 'CASH', boxId, salesOrderId, note: 'For the fridge', businessDate: today, requestId: actionId } });
    expect(final()).toMatchObject({ status: 'applied', result: { id: depositId } });
  });
  it('dates staff money on the day it reaches the PC, and keeps the day an admin chose', async () => {
    await run('deposit.create', { ...cash, businessDate: '2026-01-05' });
    expect(sent().body.businessDate).toBe(today);
    as('ADMIN');
    await run('deposit.create', { ...cash, businessDate: '2026-01-05' });
    expect(sent(1).body.businessDate).toBe('2026-01-05');
  });
  it("uses the day an admin's deposit was recorded when no date was chosen", async () => {
    as('ADMIN');
    action.createdAt = new Date(Date.now() - 86400000).toISOString();
    await run('deposit.create', cash);
    expect(sent().body.businessDate).toBe(todayInBusinessTimezone(undefined, new Date(Date.now() - 86400000)));
  });
  it('finds a deposit already saved on today because its own day was closed', async () => {
    as('ADMIN');
    deps.fetch.mockResolvedValueOnce(refused('IDEMPOTENCY_CONFLICT'));
    await run('deposit.create', { ...cash, businessDate: '2026-01-05' });
    expect([sent(0).body.businessDate, sent(1).body.businessDate]).toEqual(['2026-01-05', today]);
    expect(final().status).toBe('applied');
  });
  it.each([
    ['deposit.use', { customerId, depositId, salesOrderId }, `/treasury/deposits/${depositId}/use`, { salesOrderId, requestId: actionId }],
    ['deposit.release', { customerId, depositId }, `/treasury/deposits/${depositId}/release`, {}],
    ['deposit.release', { customerId, depositId, salesOrderId }, `/treasury/deposits/${depositId}/release`, { salesOrderId }],
    ['deposit.cancel', { customerId, depositId, boxId, refund: '200.00' }, `/treasury/deposits/${depositId}/cancel`, { boxId, refund: '200.00', requestId: actionId }],
    ['deposit.cancel_old', { customerId, prepaidId: depositId, boxIds: { USD: boxId }, refund: { USD: '100.00' } }, `/treasury/deposits/old/${depositId}/cancel`, { boxIds: { USD: boxId }, refund: { USD: '100.00' }, requestId: actionId }],
    ['deposit.cancel', { customerId, depositId, boxId }, `/treasury/deposits/${depositId}/cancel`, { boxId, requestId: actionId }],
    ['deposit.cancel_old', { customerId, prepaidId: depositId, boxIds: { USD: boxId, LBP: lbpBoxId } }, `/treasury/deposits/old/${depositId}/cancel`, { boxIds: { USD: boxId, LBP: lbpBoxId }, requestId: actionId }],
  ])('sends %s to its PC route', async (type, payload, path, body) => {
    await run(type, payload);
    expect(sent()).toEqual({ path, body });
    expect(final().status).toBe('applied');
  });
  it('names the customer in the bell and opens their page, saved or refused', async () => {
    const lookups = { customer: vi.fn().mockResolvedValue({ name: 'Ahmad' }) } as unknown as ActionLookups;
    const link = (type: string, status: string) => resolveActionLink({} as never, lookups, { id: actionId, type }, status, {}, { customerId });
    expect(await link('deposit.create', 'applied')).toMatchObject({ title: 'Deposit · Ahmad', route: expect.stringContaining(customerId) });
    expect(await link('deposit.cancel', 'refused')).toMatchObject({ title: 'Deposit refund: refused by the PC', route: expect.stringContaining(customerId) });
  });
  it('refuses a refund with no box, without asking the PC', async () => {
    await run('deposit.cancel', { customerId, depositId });
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    expect(deps.fetch).not.toHaveBeenCalled();
  });
  it('passes the invoice on with a cheque deposit', async () => {
    const cheque = { number: '1', bankName: 'Synthetic Bank', partyName: 'Customer One', issueDate: today, dueDate: today };
    await run('cheque.receive', { target: 'ADVANCE', customerId, amount: '200.00', currency: 'USD', cheque, salesOrderId });
    expect(sent().body).toMatchObject({ salesOrderId, paymentMethod: 'CHECK' });
  });
  it('still accepts a prepaid from an older phone', async () => {
    await run('prepaid.create', { customerId, itemName: 'Fridge' });
    expect(sent().path).toBe(`/customers/${customerId}/prepaid-purchases`);
  });
});
