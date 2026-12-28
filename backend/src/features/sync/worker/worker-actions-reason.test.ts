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

/** RESTRICTIONS.md: the phone may send any of these with no reason; the PC writes its own. */
describe('phone actions without a typed reason', () => {
  const voucherId = '44444444-4444-4444-8444-444444444444';
  const transferId = '55555555-5555-4555-8555-555555555555';
  const productId = '66666666-6666-4666-8666-666666666666';
  const line = { salesOrderItemId: itemId, quantity: 1, stockDisposition: 'SELLABLE' };
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['treasury_handover.reject', { voucherId }, `POST /treasury/handovers/${voucherId}/reject`],
    ['stock_transfer.cancel', { transferId, fromStatus: 'DRAFT' }, `POST /inventory/transfers/${transferId}/cancel`],
    ['product.pricing', { productId, costPrice: '10' }, `PATCH /products/${productId}/pricing`],
    ['sales_return.create', { salesOrderId: orderId, refundMethod: 'NONE', items: [line] }, `POST /sales-orders/${orderId}/return`],
    ['sales_return.review', { decision: 'approve', requestId, overrideReturnWindow: true }, `POST /sales-returns/requests/${requestId}/approve`],
    ['sales_return.review', { decision: 'reject', requestId }, `POST /sales-returns/requests/${requestId}/reject`],
    ['sales_return.reverse', { salesReturnId: returnId, cashRefundRecovered: false }, `POST /sales-returns/${returnId}/reverse`],
    ['stock_exception.report', { productId, kind: 'MISSING', quantity: 1 }, 'POST /inventory/stock-exceptions'],
  ];

  it.each(cases)('%s reaches the PC, blank or missing', async (type, payload, write) => {
    for (const blank of [{}, { reason: '' }]) {
      vi.clearAllMocks();
      asAdmin();
      set(type, { ...payload, ...blank });
      // Reads the worker makes first (stale-screen checks) find a document still open.
      routes[`GET /sales-returns/${returnId}`] = () => [200, { data: { id: returnId, returnNumber: 'RET-1', reviewStatus: 'REVIEWED', reversal: null } }];
      routes[`GET /sales-returns/requests`] = () => [200, { data: [{ id: requestId, status: 'PENDING' }] }];
      routes[`GET /inventory/transfers/${transferId}`] = () => [200, { data: { id: transferId, status: 'DRAFT' } }];
      routes[write] = () => [201, { data: { id: returnId } }];
      await run();
      expect(writes().map((call) => `${call.method} ${call.path}`)).toEqual([write]);
      expect(writes()[0]!.body).not.toHaveProperty('reason', '');
    }
  });
});
