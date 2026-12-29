import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAction, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const orderId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const itemId = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const returnId = '33333333-3333-4333-8333-333333333333';
const deps = { user: vi.fn(), previous: vi.fn(), remember: vi.fn(), fetch: vi.fn(), chequeFor: vi.fn() };
const request = vi.fn();
let action: ClaimedAction;
let routes: Record<string, () => [number, unknown]>;
const run = () => applyAction(action, { request }, Date.now() + 10000, deps as unknown as ActionDependencies);
const calls = () => deps.fetch.mock.calls.map(([url, options]) => ({
  method: (options?.method ?? 'GET') as string, path: String(url).replace(/^.*\/api\/v1/, '').split('?')[0], headers: options?.headers ?? {},
  body: typeof options?.body === 'string' ? JSON.parse(options.body) : options?.body,
}));
const writes = () => calls().filter((call) => call.method !== 'GET');
const final = () => request.mock.calls.find(([path]) => String(path).endsWith('/result'))?.[1];
const set = (type: string, payload: Record<string, unknown>) => { action = { ...action, type, payload }; };
const asAdmin = () => deps.user.mockResolvedValue({ id: userId, role: 'ADMIN', isActive: true, deletedAt: null });

beforeEach(() => {
  vi.resetAllMocks();
  routes = {};
  action = { id: actionId, userId, branchId, type: '', attempts: 1, hasBlob: false, payload: {} };
  deps.user.mockResolvedValue({ id: userId, role: 'EMPLOYEE', isActive: true, deletedAt: null });
  deps.previous.mockResolvedValue(null);
  deps.remember.mockImplementation(async (_action, outcome) => outcome);
  deps.fetch.mockImplementation(async (url: string, options?: RequestInit) => {
    const key = `${options?.method ?? 'GET'} ${String(url).replace(/^.*\/api\/v1/, '').split('?')[0]}`;
    const [status, data] = routes[key]?.() ?? [404, { error: { code: 'NOT_FOUND', message: `No route ${key}` } }];
    return new Response(JSON.stringify(data), { status });
  });
  request.mockImplementation(async () => ({}));
});

describe('sales_return.create', () => {
  const draft = { salesOrderId: orderId, refundMethod: 'CASH_OUT', reason: 'Customer changed their mind',
    items: [{ salesOrderItemId: itemId, quantity: 1, stockDisposition: 'SELLABLE' }] };
  it('posts to the order with the action id as the repeat key and no date of its own', async () => {
    set('sales_return.create', draft);
    routes[`POST /sales-orders/${orderId}/return`] = () => [201, { data: { id: returnId, returnNumber: 'RET-2027-0001', refundMethod: 'CASH_OUT', refundableAmount: '12.00', reviewStatus: 'NOT_REQUIRED' } }];
    await run();
    const [write] = writes();
    expect(write).toMatchObject({ method: 'POST', path: `/sales-orders/${orderId}/return`, body: { refundMethod: 'CASH_OUT', reason: draft.reason, items: draft.items, idempotencyKey: actionId } });
    expect(write!.body).not.toHaveProperty('salesOrderId');
    expect(write!.body).not.toHaveProperty('returnDate');
    expect(write!.body).not.toHaveProperty('businessDate');
    expect(write!.body).not.toHaveProperty('treasuryBoxId');
    expect(write!.headers).toMatchObject({ 'X-Branch-Scope': branchId });
    expect(final()).toMatchObject({ status: 'applied', result: { outcome: 'POSTED', returnId, returnNumber: 'RET-2027-0001', refundMethod: 'CASH_OUT', refundableAmount: '12.00' } });
  });

  it('passes on that an admin allowed a late return', async () => {
    set('sales_return.create', { ...draft, overrideReturnWindow: true });
    routes[`POST /sales-orders/${orderId}/return`] = () => [201, { data: { id: returnId } }];
    await run();
    expect(writes()[0]!.body).toMatchObject({ overrideReturnWindow: true });
  });

  it('shows the PC reasons when it keeps the return as a request for an admin (202)', async () => {
    set('sales_return.create', draft);
    routes[`POST /sales-orders/${orderId}/return`] = () => [202, { data: { id: requestId, status: 'PENDING', approvalReasons: ['AFTER_TWO_DAYS', 'EMPLOYEE'] } }];
    await run();
    const result = (final() as { result: { outcome: string; requestId: string; approvalReasons: string[]; approvalMessages: string[] } }).result;
    expect(result).toMatchObject({ outcome: 'REQUESTED', requestId, approvalReasons: ['AFTER_TWO_DAYS', 'EMPLOYEE'] });
    expect(result.approvalMessages).toHaveLength(2);
    expect(result.approvalMessages.every((message) => message.length > 5)).toBe(true);
  });

  it("passes on the PC's refusal with its reason", async () => {
    set('sales_return.create', draft);
    routes[`POST /sales-orders/${orderId}/return`] = () => [409, { error: { code: 'CONFLICT', message: 'Only 1 unit can still be returned' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'CONFLICT', message: 'Only 1 unit can still be returned' } });
  });

  it('refuses bad payloads without calling the PC', async () => {
    const line = draft.items[0]!;
    for (const payload of [{ ...draft, items: [] }, { ...draft, items: [{ ...line, quantity: 0 }] }, { ...draft, items: [{ ...line, quantity: 1.5 }] },
      { ...draft, items: [{ ...line, stockDisposition: 'LOST' }] }, { ...draft, refundMethod: 'BANK' }, { ...draft, reason: 'x'.repeat(1001) },
      { ...draft, salesOrderId: 'x' }, { ...draft, returnDate: '2020-01-01' }, { ...draft, treasuryBoxId: orderId }, { ...draft, idempotencyKey: 'mine' }]) {
      vi.clearAllMocks();
      set('sales_return.create', payload);
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    }
  });
});

describe('sales_return.review', () => {
  const requests = (status: string, decidedByName: string | null = null, salesReturn: unknown = null) => {
    routes['GET /sales-returns/requests'] = () => [200, { data: [{ id: requestId, status, orderNumber: 'SO-1', decidedByName, salesReturn }] }];
  };
  it('approves a waiting request with the admin note and window reason', async () => {
    asAdmin();
    set('sales_return.review', { decision: 'approve', requestId, reason: 'Known customer', windowOverrideReason: 'Faulty from new' });
    requests('PENDING');
    routes[`POST /sales-returns/requests/${requestId}/approve`] = () => [200, { data: { id: requestId, status: 'APPROVED' } }];
    await run();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.body).toEqual({ reason: 'Known customer', windowOverrideReason: 'Faulty from new' });
    expect(final()).toMatchObject({ status: 'applied' });
  });

  it('rejects a waiting request with its reason', async () => {
    asAdmin();
    set('sales_return.review', { decision: 'reject', requestId, reason: 'Used and dirty' });
    requests('PENDING');
    routes[`POST /sales-returns/requests/${requestId}/reject`] = () => [200, { data: { id: requestId, status: 'REJECTED' } }];
    await run();
    expect(writes()[0]).toMatchObject({ path: `/sales-returns/requests/${requestId}/reject`, body: { reason: 'Used and dirty' } });
  });

  it('is done without a second decision when the request already went that way', async () => {
    asAdmin();
    set('sales_return.review', { decision: 'approve', requestId });
    requests('APPROVED', 'Sam', { id: returnId, returnNumber: 'RET-1' });
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true, returnId, returnNumber: 'RET-1' } });
  });

  it('is refused when someone decided the other way since the phone looked', async () => {
    asAdmin();
    set('sales_return.review', { decision: 'approve', requestId });
    requests('REJECTED', 'Sam');
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'RETURN_REQUEST_DECIDED' } });
    expect(JSON.stringify(final())).toContain('Sam');
  });

  it('marks an accountant return reviewed once, and treats a repeat as done', async () => {
    asAdmin();
    set('sales_return.review', { decision: 'reviewed', salesReturnId: returnId });
    routes[`GET /sales-returns/${returnId}`] = () => [200, { data: { id: returnId, returnNumber: 'RET-1', reviewStatus: 'PENDING_REVIEW', reversal: null } }];
    routes[`POST /sales-returns/${returnId}/review`] = () => [200, { data: { id: returnId } }];
    await run();
    expect(writes()).toHaveLength(1);
    vi.clearAllMocks();
    routes[`GET /sales-returns/${returnId}`] = () => [200, { data: { id: returnId, returnNumber: 'RET-1', reviewStatus: 'REVIEWED', reversal: null } }];
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true } });
  });

  it('refuses bad payloads (over-long reason, mixed fields) without calling the PC', async () => {
    for (const payload of [{ decision: 'reject', requestId, reason: 'x'.repeat(1001) }, { decision: 'approve', requestId, salesReturnId: returnId },
      { decision: 'hold', requestId }, { decision: 'approve', requestId: 'x' }]) {
      vi.clearAllMocks();
      set('sales_return.review', payload);
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    }
  });
});

describe('sales_return.reverse', () => {
  const body = { salesReturnId: returnId, reason: 'Posted on the wrong sale', cashRefundRecovered: true };
  it('reverses a return the PC has not reversed', async () => {
    asAdmin();
    set('sales_return.reverse', body);
    routes[`GET /sales-returns/${returnId}`] = () => [200, { data: { id: returnId, returnNumber: 'RET-1', reviewStatus: 'REVIEWED', reversal: null } }];
    routes[`POST /sales-returns/${returnId}/reverse`] = () => [201, { data: { id: '44444444-4444-4444-8444-444444444444' } }];
    await run();
    expect(writes()[0]!.body).toEqual({ reason: 'Posted on the wrong sale', cashRefundRecovered: true });
    expect(final()).toMatchObject({ status: 'applied' });
  });

  it('is done when it was already reversed (a repeat or a stale screen), without a second reversal', async () => {
    asAdmin();
    set('sales_return.reverse', body);
    routes[`GET /sales-returns/${returnId}`] = () => [200, { data: { id: returnId, returnNumber: 'RET-1', reviewStatus: 'REVIEWED', reversal: { id: '44444444-4444-4444-8444-444444444444', returnNumber: 'RET-2' } } }];
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true, returnNumber: 'RET-2' } });
  });

  it("passes on the PC's refusal when a staff role tries it", async () => {
    set('sales_return.reverse', body);
    routes[`GET /sales-returns/${returnId}`] = () => [200, { data: { id: returnId, returnNumber: 'RET-1', reviewStatus: 'REVIEWED', reversal: null } }];
    routes[`POST /sales-returns/${returnId}/reverse`] = () => [403, { error: { code: 'FORBIDDEN', message: 'Admin only' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'FORBIDDEN', message: 'Admin only' } });
  });

  it('refuses an over-long reason without calling the PC', async () => {
    set('sales_return.reverse', { ...body, reason: 'x'.repeat(1001) });
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
  });
});
