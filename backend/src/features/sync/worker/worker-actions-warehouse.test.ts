import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAction, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const p1 = '11111111-1111-4111-8111-111111111111';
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

const store = '55555555-5555-4555-8555-555555555555';
const lineId = '66666666-6666-4666-8666-666666666666';

describe('warehouse actions (B04C1)', () => {
  it('posts a queued move in the action branch with the action id as the repeat key', async () => {
    set('warehouse.move', { productId: p1, quantity: 2, fromWarehouseId: null, toWarehouseId: store });
    routes['POST /inventory/warehouses/moves'] = () => [201, { data: { id: lineId, productId: p1 } }];
    await run();
    expect(writes()[0]).toMatchObject({ method: 'POST', path: '/inventory/warehouses/moves', body: { productId: p1, quantity: 2, fromWarehouseId: null, toWarehouseId: store, idempotencyKey: actionId } });
    expect(writes()[0]!.headers).toMatchObject({ 'X-Branch-Scope': branchId });
    expect(final()).toMatchObject({ status: 'applied' });
  });

  it('passes the warehouse of a queued transfer send and report to the PC', async () => {
    set('stock_transfer.send', { transferId: p1, places: [{ lineId, warehouseId: store }] });
    routes[`POST /inventory/transfers/${p1}/send`] = () => [200, { data: { id: p1, status: 'SENT', items: [] } }];
    routes[`GET /inventory/transfers/${p1}`] = () => [200, { data: { id: p1, status: 'DRAFT', items: [] } }];
    await run();
    expect(writes()[0]!.body).toEqual({ places: [{ lineId, warehouseId: store }] });
    vi.clearAllMocks();
    set('stock_exception.report', { productId: p1, kind: 'MISSING', quantity: 1, reason: 'Not there', warehouseId: store });
    routes['POST /inventory/stock-exceptions'] = () => [201, { data: { id: lineId, status: 'OPEN' } }];
    await run();
    expect(writes()[0]!.body).toMatchObject({ warehouseId: store });
  });
});
