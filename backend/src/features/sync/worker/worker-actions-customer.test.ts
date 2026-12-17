import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAction, applyClaimedActions, followUpDepth, PARENT_WAIT_MS, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const customerActionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const customerId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const productId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const jobId = '11111111-1111-4111-8111-111111111111';

const deps = { user: vi.fn(), previous: vi.fn(), remember: vi.fn(), fetch: vi.fn(), chequeFor: vi.fn(), failed: vi.fn() };
const request = vi.fn();
let action: ClaimedAction;
let applied: Record<string, { type: string; status: string; result: unknown }>;
let routes: Record<string, (body: unknown) => [number, unknown]>;
const run = () => applyAction(action, { request }, Date.now() + 10000, deps as unknown as ActionDependencies);
const calls = () => deps.fetch.mock.calls.map(([url, options]) => ({
  method: (options?.method ?? 'GET') as string, path: String(url).replace(/^.*\/api\/v1/, '').split('?')[0], headers: options?.headers ?? {},
  body: typeof options?.body === 'string' ? JSON.parse(options.body) : options?.body,
}));
const writes = () => calls().filter((call) => call.method !== 'GET');
const final = () => request.mock.calls.find(([path]) => String(path).endsWith('/result'))?.[1];
const set = (type: string, payload: Record<string, unknown>, id = actionId) => { action = { ...action, id, type, payload }; };
const job = { productId, issueDescription: 'Does not cool', requestType: 'WORKSHOP_DROP_OFF' };
const sale = { mode: 'QUICK', currency: 'USD', orderDate: '2027-01-04', items: [{ productId, quantity: 1, unitPrice: '10.00', stockSource: 'HERE' }],
  payments: [{ method: 'CASH', currency: 'USD', amount: '10.00', boxId: 'custody' }] };

beforeEach(() => {
  vi.resetAllMocks();
  applied = {};
  routes = {};
  action = { id: actionId, userId, branchId, type: '', attempts: 1, hasBlob: false, payload: {}, receivedAt: new Date().toISOString() };
  deps.user.mockResolvedValue({ id: userId, role: 'EMPLOYEE', isActive: true, deletedAt: null });
  deps.previous.mockImplementation(async (id: string) => applied[id] ?? null);
  deps.remember.mockImplementation(async (done: ClaimedAction, outcome) => { applied[done.id] = { type: done.type, ...outcome }; return outcome; });
  deps.fetch.mockImplementation(async (url: string, options?: RequestInit) => {
    const key = `${options?.method ?? 'GET'} ${String(url).replace(/^.*\/api\/v1/, '').split('?')[0]}`;
    const body = typeof options?.body === 'string' ? JSON.parse(options.body) : undefined;
    const [status, data] = routes[key]?.(body) ?? [404, { error: { code: 'NOT_FOUND', message: `No route ${key}` } }];
    return new Response(JSON.stringify(data), { status });
  });
  request.mockImplementation(async () => ({}));
});

describe('customer.create (quick add)', () => {
  it('asks the PC to create or match by phone, in the phone branch, and keeps who it is', async () => {
    set('customer.create', { name: 'Rami Haddad', phone: '03 123 456' });
    routes['POST /customers'] = () => [201, { data: { id: customerId, name: 'Rami Haddad', phone: '03 123 456', matched: false } }];
    await run();
    const [write] = writes();
    expect(write).toMatchObject({ method: 'POST', path: '/customers', body: { name: 'Rami Haddad', phone: '03 123 456', matchPhone: true } });
    expect(write!.body).not.toHaveProperty('creditLimit');
    expect(write!.headers).toMatchObject({ 'X-Branch-Scope': branchId });
    expect(final()).toEqual({ status: 'applied', result: { id: customerId, name: 'Rami Haddad', phone: '03 123 456', matched: false } });
  });

  it('answers the existing customer when the PC matched the phone', async () => {
    set('customer.create', { name: 'Rami H', phone: '03-123456' });
    routes['POST /customers'] = () => [200, { data: { id: customerId, name: 'Rami Haddad', phone: '03 123 456', matched: true } }];
    await run();
    expect(final()).toEqual({ status: 'applied', result: { id: customerId, name: 'Rami Haddad', phone: '03 123 456', matched: true } });
  });

  it('refuses bad fields without calling the PC, and a credit limit is never sent', async () => {
    set('customer.create', { name: 'R', phone: '03 123 456' });
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    vi.clearAllMocks();
    set('customer.create', { name: 'Rami', phone: '03 123 456', creditLimit: '500' }, customerActionId);
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it('shows the PC reason when it refuses the customer', async () => {
    set('customer.create', { name: 'Rami', phone: '03 123 456' });
    routes['POST /customers'] = () => [400, { error: { code: 'VALIDATION_ERROR', message: 'Name contains unsupported characters.' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'VALIDATION_ERROR', message: 'Name contains unsupported characters.' } });
  });
});

describe('a repair or sale for a quick-added customer', () => {
  it('a repair waits for its customer, then uses the customer the PC created or matched', async () => {
    set('service_job.create', { ...job, customerActionId });
    await run();
    expect(final()).toBeUndefined();
    expect(deps.fetch).not.toHaveBeenCalled();

    applied[customerActionId] = { type: 'customer.create', status: 'applied', result: { id: customerId, matched: true } };
    routes['POST /service-jobs'] = () => [201, { data: { id: jobId, jobNumber: 'SJ-0001' } }];
    await run();
    const [write] = writes();
    expect(write!.body).toMatchObject({ ...job, customerId, idempotencyKey: actionId });
    expect(write!.body).not.toHaveProperty('customerActionId');
    expect(final()).toMatchObject({ status: 'applied', result: { id: jobId } });
  });

  it('a sale uses the customer the PC created or matched', async () => {
    set('sales_order.new_sale', { ...sale, customerId: null, customerActionId });
    applied[customerActionId] = { type: 'customer.create', status: 'applied', result: { id: customerId } };
    routes['POST /sales-orders/new-sale'] = () => [201, { data: { id: jobId, orderNumber: 'SO-1' } }];
    await run();
    const [write] = writes();
    expect(write!.body).toEqual({ ...sale, customerId, idempotencyKey: actionId });
  });

  it('a repair or sale with a known customer waits for nothing', async () => {
    set('service_job.create', { ...job, customerId });
    routes['POST /service-jobs'] = () => [201, { data: { id: jobId } }];
    await run();
    expect(writes()[0]!.body).toMatchObject({ customerId });
    expect(deps.previous).toHaveBeenCalledTimes(1);
  });

  it('is refused clearly when its customer was refused, or never arrived', async () => {
    set('service_job.create', { ...job, customerActionId });
    applied[customerActionId] = { type: 'customer.create', status: 'refused', result: { code: 'VALIDATION_ERROR' } };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_REFUSED',
      message: 'The shop PC refused the new customer, so this repair was not saved. Add the customer again, then redo the repair.' } });
    expect(deps.fetch).not.toHaveBeenCalled();

    vi.clearAllMocks();
    applied = {};
    set('sales_order.new_sale', { ...sale, customerActionId });
    action.receivedAt = new Date(Date.now() - PARENT_WAIT_MS - 1000).toISOString();
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_NOT_APPLIED', message: 'The new customer for this sale never reached the shop PC.' } });
  });

  it('a repair may not name both a customer and a quick-added one', async () => {
    set('service_job.create', { ...job, customerId, customerActionId });
    applied[customerActionId] = { type: 'customer.create', status: 'applied', result: { id: customerId } };
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
  });

  it('in one batch, newest first: the customer, then its repair, then the repair photo', async () => {
    const photoId = '22222222-2222-4222-8222-222222222222';
    const customer = { ...action, id: customerActionId, type: 'customer.create', payload: { name: 'Rami', phone: '03123456' } };
    const repair = { ...action, id: actionId, type: 'service_job.create', payload: { ...job, customerActionId } };
    const photo = { ...action, id: photoId, type: 'service_job.photo', hasBlob: true, payload: { jobActionId: actionId, stage: 'intake' } };
    routes['POST /customers'] = () => [201, { data: { id: customerId, name: 'Rami', phone: '03123456', matched: false } }];
    routes['POST /service-jobs'] = () => [201, { data: { id: jobId } }];
    routes[`POST /service-jobs/${jobId}/photos`] = () => [201, { data: { id: 'p' } }];
    request.mockImplementation(async (path: string) => (path === '/outbox/claim' ? [photo, repair, customer]
      : String(path).endsWith('/blob') ? { mime: 'image/jpeg', bytes: Buffer.from('jpeg') } : {}));
    await applyClaimedActions({ request }, Date.now() + 10000, deps as unknown as ActionDependencies);
    expect(writes().map((call) => call.path)).toEqual(['/customers', '/service-jobs', `/service-jobs/${jobId}/photos`]);
  });

  it('orders follow-ups by how many parents stand before them', () => {
    expect(followUpDepth('customer.create')).toBe(0);
    expect(followUpDepth('service_job.create')).toBe(1);
    expect(followUpDepth('sales_order.new_sale')).toBe(1);
    expect(followUpDepth('service_job.photo')).toBe(2);
    expect(followUpDepth('product.image')).toBe(1);
  });
});
