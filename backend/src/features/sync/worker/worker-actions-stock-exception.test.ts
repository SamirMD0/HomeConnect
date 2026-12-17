import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAction, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const p1 = '11111111-1111-4111-8111-111111111111';
const p2 = '22222222-2222-4222-8222-222222222222';
const templateId = '33333333-3333-4333-8333-333333333333';
const jobId = '44444444-4444-4444-8444-444444444444';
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

const entryId = '55555555-5555-4555-8555-555555555555';

describe('stock exception actions (M9)', () => {
  it('reports Missing in the action branch with the action id as the repeat key', async () => {
    set('stock_exception.report', { productId: p1, kind: 'MISSING', quantity: 1, reason: 'Shelf has 2' });
    routes['POST /inventory/stock-exceptions'] = () => [201, { data: { id: entryId, status: 'OPEN' } }];
    await run();
    const [write] = writes();
    expect(write).toMatchObject({ method: 'POST', path: '/inventory/stock-exceptions', body: { productId: p1, kind: 'MISSING', quantity: 1, reason: 'Shelf has 2', idempotencyKey: actionId } });
    expect(write!.headers).toMatchObject({ 'X-Branch-Scope': branchId });
    expect(final()).toMatchObject({ status: 'applied', result: { id: entryId, status: 'OPEN' } });
  });

  it('moves a Not sellable entry and closes a Missing one on their own routes', async () => {
    set('stock_exception.status', { exceptionId: entryId, status: 'SENT_TO_SUPPLIER', note: 'to the agent' });
    routes[`POST /inventory/stock-exceptions/${entryId}/status`] = () => [200, { data: { id: entryId, status: 'SENT_TO_SUPPLIER' } }];
    await run();
    expect(writes()[0]).toMatchObject({ path: `/inventory/stock-exceptions/${entryId}/status`, body: { status: 'SENT_TO_SUPPLIER', note: 'to the agent' } });
    vi.clearAllMocks();
    set('stock_exception.close', { exceptionId: entryId, reason: 'FOUND' });
    routes[`POST /inventory/stock-exceptions/${entryId}/close`] = () => [200, { data: { id: entryId, status: 'CLOSED' } }];
    await run();
    expect(writes()[0]).toMatchObject({ path: `/inventory/stock-exceptions/${entryId}/close`, body: { reason: 'FOUND' } });
  });

  it("refuses a phone close as a sale (that needs the PC's sale page) without calling the PC", async () => {
    set('stock_exception.close', { exceptionId: entryId, reason: 'SALE' });
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'refused' });
  });

  it("passes on the PC's refusal, e.g. a staff phone closing Missing", async () => {
    set('stock_exception.close', { exceptionId: entryId, reason: 'LOST' });
    routes[`POST /inventory/stock-exceptions/${entryId}/close`] = () => [403, { error: { code: 'FORBIDDEN', message: 'Only an admin closes a Missing entry' } }];
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { message: 'Only an admin closes a Missing entry' } });
  });
});
