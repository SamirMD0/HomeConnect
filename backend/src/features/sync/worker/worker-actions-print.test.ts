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
const set = (payload: Record<string, unknown>) => { action = { ...action, type: 'print_job.create', payload }; };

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

describe('print_job.create', () => {
  const draft = { kind: 'PRICING_CARD', productIds: [p1, p2], copies: 2 };
  it('queues the request on the PC with the action id as the repeat key, in the action branch', async () => {
    set(draft);
    routes['POST /print-jobs'] = () => [201, { data: { id: jobId, status: 'WAITING' } }];
    await run();
    const [write] = writes();
    expect(write).toMatchObject({ method: 'POST', path: '/print-jobs', body: { kind: 'PRICING_CARD', productIds: [p1, p2], copies: 2, idempotencyKey: actionId } });
    expect(write!.headers).toMatchObject({ 'X-Branch-Scope': branchId });
    expect(final()).toMatchObject({ status: 'applied', result: { id: jobId, status: 'WAITING' } });
  });

  it('drops a repeated product and passes a template and a note on', async () => {
    set({ ...draft, kind: 'LABEL', productIds: [p1, p1, p2], templateId, note: 'Window display' });
    routes['POST /print-jobs'] = () => [200, { data: { id: jobId, status: 'WAITING' } }];
    await run();
    expect(writes()[0]!.body).toMatchObject({ kind: 'LABEL', productIds: [p1, p2], templateId, note: 'Window display' });
  });

  it("passes on the PC's refusal with its reason", async () => {
    set(draft);
    routes['POST /print-jobs'] = () => [409, { error: { code: 'CONFLICT', message: 'Product is inactive' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'CONFLICT', message: 'Product is inactive' } });
  });

  it('refuses bad payloads without calling the PC', async () => {
    const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    for (const payload of [{ ...draft, productIds: [] }, { ...draft, productIds: many }, { ...draft, copies: 0 }, { ...draft, copies: 21 }, { ...draft, copies: 1.5 },
      { ...draft, kind: 'POSTER' }, { ...draft, productIds: ['x'] }, { ...draft, templateId: 'x' }, { ...draft, note: '' }, { ...draft, idempotencyKey: 'mine' },
      { ...draft, status: 'PRINTED' }, { ...draft, requestedById: userId }]) {
      vi.clearAllMocks();
      set(payload);
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toMatchObject({ status: 'refused' });
    }
  });

  it('accepts exactly 100 products and the copy limits 1 and 20', async () => {
    const hundred = Array.from({ length: 100 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    routes['POST /print-jobs'] = () => [201, { data: { id: jobId, status: 'WAITING' } }];
    for (const [productIds, copies] of [[hundred, 1], [[p1], 20]] as const) {
      vi.clearAllMocks();
      set({ ...draft, productIds, copies });
      await run();
      expect(writes()).toHaveLength(1);
    }
  });
});
