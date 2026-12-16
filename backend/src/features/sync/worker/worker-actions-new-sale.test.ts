import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAction, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const orderId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';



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

describe('sales_order.new_sale (M10)', () => {
  const sale = { mode: 'QUICK', currency: 'USD', orderDate: '2027-01-04', items: [{ productId: orderId, quantity: 1, unitPrice: '10.00', stockSource: 'HERE' }],
    payments: [{ method: 'CASH', currency: 'USD', amount: '6.00', boxId: 'custody' }, { method: 'CASH', currency: 'LBP', amount: '358000', boxId: branchId }] };
  it('posts the whole New sale with the action id as its repeat key, in the phone branch', async () => {
    set('sales_order.new_sale', sale);
    routes['POST /sales-orders/new-sale'] = () => [201, { data: { id: orderId, orderNumber: 'SO-2027-0001' } }];
    await run();
    const [write] = writes();
    expect(write).toMatchObject({ method: 'POST', path: '/sales-orders/new-sale', body: { ...sale, idempotencyKey: actionId } });
    expect(write!.headers).toMatchObject({ 'X-Branch-Scope': branchId });
    expect(final()).toMatchObject({ status: 'applied' });
  });
  it('shows the PC reason when it refuses the sale', async () => {
    set('sales_order.new_sale', sale);
    routes['POST /sales-orders/new-sale'] = () => [403, { error: { code: 'FORBIDDEN', message: 'Staff make quick sales, paid in full now.' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'FORBIDDEN', message: 'Staff make quick sales, paid in full now.' } });
  });
});
