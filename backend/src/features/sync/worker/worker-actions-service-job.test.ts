import { beforeEach, describe, expect, it, vi } from 'vitest';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { applyAction, applyClaimedActions, PARENT_WAIT_MS, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const customerId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const productId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const jobId = '11111111-1111-4111-8111-111111111111';
const parentId = '22222222-2222-4222-8222-222222222222';
const photoId = '33333333-3333-4333-8333-333333333333';
const deps = { user: vi.fn(), previous: vi.fn(), remember: vi.fn(), fetch: vi.fn(), chequeFor: vi.fn() };
const request = vi.fn();
let action: ClaimedAction;
let applied: Record<string, { type: string; status: string; result: unknown }>;
/** What the PC answers, by method and path (a fresh Response each call). */
let routes: Record<string, () => [number, unknown]>;
const run = () => applyAction(action, { request }, Date.now() + 10000, deps as unknown as ActionDependencies);
const calls = () => deps.fetch.mock.calls.map(([url, options]) => ({
  method: (options?.method ?? 'GET') as string, path: String(url).replace(/^.*\/api\/v1/, ''), headers: options?.headers ?? {},
  body: typeof options?.body === 'string' ? JSON.parse(options.body) : options?.body,
}));
const writes = () => calls().filter((call) => call.method !== 'GET');
const final = () => request.mock.calls.find(([path]) => String(path).endsWith('/result'))?.[1];
const job = (status: string) => ({ id: jobId, jobNumber: 'SV-2027-0007', status });
const create = { customerId, productId, serialNumber: 'SN-9', issueDescription: 'Does not spin', accessoriesReceived: 'Hose and box',
  requestType: 'WORKSHOP_DROP_OFF', estimatedPrice: '40.00' };

beforeEach(() => {
  vi.resetAllMocks();
  applied = {};
  routes = {};
  action = { id: actionId, userId, branchId, type: 'service_job.create', attempts: 1, hasBlob: false, payload: create };
  deps.user.mockResolvedValue({ id: userId, role: 'EMPLOYEE', isActive: true, deletedAt: null });
  deps.previous.mockImplementation(async (id: string) => applied[id] ?? null);
  deps.remember.mockImplementation(async (_action, outcome) => outcome);
  deps.fetch.mockImplementation(async (url: string, options?: RequestInit) => {
    const key = `${options?.method ?? 'GET'} ${String(url).replace(/^.*\/api\/v1/, '').split('?')[0]}`;
    const [status, data] = routes[key]?.() ?? [404, { error: { code: 'NOT_FOUND', message: `No route ${key}` } }];
    return new Response(JSON.stringify(data), { status });
  });
  request.mockImplementation(async (path: string) => (String(path).endsWith('/blob') ? { mime: 'image/jpeg', bytes: Buffer.from('jpeg') } : {}));
});

describe('service_job.create', () => {
  it('posts the job received on the day the phone recorded it, with the action id as idempotency key', async () => {
    routes['POST /service-jobs'] = () => [201, { data: { id: jobId, jobNumber: 'SV-2027-0007', status: 'RECEIVED', customerId } }];
    await run();
    expect(writes()[0]).toMatchObject({ method: 'POST', path: '/service-jobs', body: { ...create, serviceCreatedDate: todayInBusinessTimezone(),
      status: 'RECEIVED', warrantyStatus: 'UNKNOWN', idempotencyKey: actionId } });
    expect(final()).toMatchObject({ status: 'applied', result: { id: jobId, jobNumber: 'SV-2027-0007', status: 'RECEIVED' } });
  });

  it('dates a job recorded yesterday on yesterday (the PC refuses only future days)', async () => {
    routes['POST /service-jobs'] = () => [201, { data: { id: jobId } }];
    action.createdAt = new Date(Date.now() - 86400000).toISOString();
    await run();
    expect(writes()[0]!.body.serviceCreatedDate < todayInBusinessTimezone()).toBe(true);
  });

  it('takes the quantity and the day the phone typed', async () => {
    routes['POST /service-jobs'] = () => [201, { data: { id: jobId } }];
    action.payload = { ...create, quantity: 3, serviceCreatedDate: '2026-12-01', warrantyStatus: 'UNDER_WARRANTY', warrantyProvider: 'Acme', warrantyExpiresAt: '2027-06-01' };
    await run();
    expect(writes()[0]!.body).toMatchObject({ quantity: 3, serviceCreatedDate: '2026-12-01', warrantyProvider: 'Acme', warrantyExpiresAt: '2027-06-01' });
  });

  it('refuses a job with both a product and a device name, a .uuid-only id, or extra fields, without calling the PC', async () => {
    for (const payload of [{ ...create, manualProductName: 'TV' }, { ...create, productId: undefined }, { ...create, customerId: 'not-an-id' }, { ...create, technician: 'x' }]) {
      vi.clearAllMocks();
      action.payload = payload;
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    }
  });

  it("passes on the PC's refusal (customer in another branch)", async () => {
    routes['POST /service-jobs'] = () => [404, { error: { code: 'NOT_FOUND', message: 'Customer not found' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'NOT_FOUND', message: 'Customer not found' } });
  });
});

describe('service_job.status reads the job first', () => {
  beforeEach(() => {
    action = { ...action, type: 'service_job.status', payload: { serviceJobId: jobId, fromStatus: 'IN_WORKSHOP_REPAIR', status: 'READY_FOR_PICKUP' } };
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('IN_WORKSHOP_REPAIR') }];
    routes[`POST /service-jobs/${jobId}/status`] = () => [200, { data: job('READY_FOR_PICKUP') }];
  });

  it('moves a job forward with no date when the PC needs none', async () => {
    await run();
    expect(writes()).toEqual([expect.objectContaining({ path: `/service-jobs/${jobId}/status`, body: { status: 'READY_FOR_PICKUP' } })]);
    expect(final()).toMatchObject({ status: 'applied', result: { id: jobId, status: 'READY_FOR_PICKUP' } });
  });

  it('adds the date the PC asks for: back from the company, sent to it, handed back', async () => {
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('SENT_TO_COMPANY') }];
    action.payload = { serviceJobId: jobId, fromStatus: 'SENT_TO_COMPANY', status: 'READY_FOR_PICKUP' };
    await run();
    expect(writes()[0]!.body).toEqual({ status: 'READY_FOR_PICKUP', receivedFromCompanyDate: todayInBusinessTimezone() });
    vi.clearAllMocks();
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('READY_FOR_PICKUP') }];
    action.payload = { serviceJobId: jobId, fromStatus: 'READY_FOR_PICKUP', status: 'DELIVERED_TO_CUSTOMER' };
    await run();
    expect(writes()[0]!.body).toEqual({ status: 'DELIVERED_TO_CUSTOMER', returnedToCustomerDate: todayInBusinessTimezone() });
  });

  it('carries the answers of the status page, and the day chosen there', async () => {
    const supplierId = '44444444-4444-4444-8444-444444444444';
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('RECEIVED') }];
    action.payload = { serviceJobId: jobId, fromStatus: 'RECEIVED', status: 'SENT_TO_COMPANY', warrantyStatus: 'UNDER_WARRANTY', supplierId, date: '2026-12-01' };
    await run();
    expect(writes()[0]!.body).toEqual({ status: 'SENT_TO_COMPANY', warrantyStatus: 'UNDER_WARRANTY', supplierId, sentToCompanyDate: '2026-12-01' });
    vi.clearAllMocks();
    action.payload = { serviceJobId: jobId, fromStatus: 'RECEIVED', status: 'IN_WORKSHOP_REPAIR', repairById: userId };
    await run();
    expect(writes()[0]!.body).toEqual({ status: 'IN_WORKSHOP_REPAIR', repairById: userId });
  });

  it('carries a return to the company with its debit note, and never writes it twice', async () => {
    const supplierId = '44444444-4444-4444-8444-444444444444';
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('SENT_TO_COMPANY') }];
    action.payload = { serviceJobId: jobId, fromStatus: 'SENT_TO_COMPANY', status: 'RETURNED_TO_COMPANY', supplierId, returnAmount: '40.50' };
    await run();
    expect(writes()[0]!.body).toEqual({ status: 'RETURNED_TO_COMPANY', supplierId, returnAmount: '40.50', returnedToCompanyDate: todayInBusinessTimezone() });
    vi.clearAllMocks();
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('RETURNED_TO_COMPANY') }];
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true } });
  });

  it('treats a job already at the target as done (a repeat after a lost answer) and never posts again', async () => {
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('READY_FOR_PICKUP') }];
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { id: jobId, status: 'READY_FOR_PICKUP', alreadyDone: true } });
  });

  it('refuses a move made on an out-of-date copy of the job', async () => {
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('WAITING_FOR_PART') }];
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toEqual({ status: 'refused', result: { code: 'SERVICE_JOB_STATUS_CHANGED',
      message: 'Job SV-2027-0007 is now waiting for a part on the shop PC. Check it and try again.' } });
  });

  it("passes on the PC's refusal of a staff product exchange (admin-only on the PC)", async () => {
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('READY_FOR_PICKUP') }];
    routes[`POST /service-jobs/${jobId}/status`] = () => [403, { error: { code: 'FORBIDDEN', message: 'Only administrators can perform service and product changes' } }];
    action.payload = { serviceJobId: jobId, fromStatus: 'READY_FOR_PICKUP', status: 'PRODUCT_EXCHANGE' };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'FORBIDDEN', message: 'Only administrators can perform service and product changes' } });
  });

  it('refuses a cancel through the status action, and a missing job', async () => {
    action.payload = { serviceJobId: jobId, fromStatus: 'RECEIVED', status: 'CANCELLED' };
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    vi.clearAllMocks();
    routes[`GET /service-jobs/${jobId}`] = () => [404, { error: { code: 'NOT_FOUND', message: 'Service job not found' } }];
    action.payload = { serviceJobId: jobId, fromStatus: 'IN_WORKSHOP_REPAIR', status: 'READY_FOR_PICKUP' };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'NOT_FOUND', message: 'Service job not found' } });
  });
});

describe('service_job.update, cancel and reopen', () => {
  it('patches notes and the estimate, and passes on the PC refusing the estimate for staff', async () => {
    routes[`PATCH /service-jobs/${jobId}`] = () => [403, { error: { code: 'FORBIDDEN', message: 'Only administrators can perform service and product changes' } }];
    action = { ...action, type: 'service_job.update', payload: { serviceJobId: jobId, notes: 'Called the customer', estimatedPrice: '55.00' } };
    await run();
    expect(writes()[0]).toMatchObject({ method: 'PATCH', path: `/service-jobs/${jobId}`, body: { notes: 'Called the customer', estimatedPrice: '55.00' } });
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'FORBIDDEN' } });
    vi.clearAllMocks();
    action.payload = { serviceJobId: jobId };
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
  });

  it('refuses an edit of a field somebody changed meanwhile, by name, and saves the rest', async () => {
    const now = { ...job('RECEIVED'), serialNumber: 'PC-1', quantity: 1, estimatedPrice: '40.00' };
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: now }];
    routes[`PATCH /service-jobs/${jobId}`] = () => [200, { data: now }];
    action = { ...action, type: 'service_job.update', payload: { serviceJobId: jobId, serialNumber: 'SN-9', was: { serialNumber: null } } };
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'SERVICE_JOB_CHANGED', message: expect.stringContaining('(serial number)') } });
    vi.clearAllMocks();
    action.payload = { serviceJobId: jobId, quantity: 3, estimatedPrice: '55', was: { quantity: 1, estimatedPrice: '40' } };
    await run();
    expect(writes()[0]).toMatchObject({ method: 'PATCH', body: { quantity: 3, estimatedPrice: '55' } });
    expect(writes()[0]!.body).not.toHaveProperty('was');
    vi.clearAllMocks();
    action.payload = { serviceJobId: jobId, serialNumber: 'PC-1', was: { serialNumber: null } };
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true } });
  });

  it('cancels and reopens through their routes, and a repeat of either is done', async () => {
    deps.user.mockResolvedValue({ id: userId, role: 'ADMIN', isActive: true, deletedAt: null });
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('RECEIVED') }];
    routes[`POST /service-jobs/${jobId}/cancel`] = () => [200, { data: job('CANCELLED') }];
    action = { ...action, type: 'service_job.cancel', payload: { serviceJobId: jobId, reason: 'Customer took it back' } };
    await run();
    expect(writes()[0]).toMatchObject({ path: `/service-jobs/${jobId}/cancel`, body: { reason: 'Customer took it back' } });
    vi.clearAllMocks();
    routes[`GET /service-jobs/${jobId}`] = () => [200, { data: job('CANCELLED') }];
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true } });
    vi.clearAllMocks();
    routes[`POST /service-jobs/${jobId}/reopen`] = () => [200, { data: job('IN_WORKSHOP_REPAIR') }];
    action = { ...action, type: 'service_job.reopen', payload: { serviceJobId: jobId, status: 'IN_WORKSHOP_REPAIR' } };
    await run();
    expect(writes()[0]).toMatchObject({ path: `/service-jobs/${jobId}/reopen`, body: { status: 'IN_WORKSHOP_REPAIR' } });
    expect(final()).toMatchObject({ status: 'applied' });
  });
});

describe('service_job.photo follows its job', () => {
  const photo = (payload: Record<string, unknown>, extra: Partial<ClaimedAction> = {}): ClaimedAction =>
    ({ id: parentId, userId, branchId, type: 'service_job.photo', attempts: 1, hasBlob: true, payload, receivedAt: new Date().toISOString(), ...extra });
  beforeEach(() => {
    routes[`POST /service-jobs/${jobId}/photos`] = () => [201, { data: { id: photoId, stage: 'INTAKE', repeated: false } }];
  });

  it("attaches to the job its create made, with the action id as X-Photo-Key", async () => {
    applied[actionId] = { type: 'service_job.create', status: 'applied', result: { id: jobId } };
    action = photo({ jobActionId: actionId, stage: 'intake' });
    await run();
    const sent = writes()[0]!;
    expect(String(deps.fetch.mock.calls[0]![0])).toContain(`/service-jobs/${jobId}/photos?stage=intake`);
    expect(sent.headers).toMatchObject({ 'Content-Type': 'image/jpeg', 'X-Photo-Key': parentId });
    expect(final()).toMatchObject({ status: 'applied', result: { id: photoId } });
  });

  it('waits, unreported, while its job is not applied, and gives up after the wait', async () => {
    action = photo({ jobActionId: actionId, stage: 'intake' });
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toBeUndefined();
    action = photo({ jobActionId: actionId, stage: 'intake' }, { receivedAt: new Date(Date.now() - PARENT_WAIT_MS - 1000).toISOString() });
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'PARENT_NOT_APPLIED' } });
  });

  it('is refused when the PC refused its job', async () => {
    applied[actionId] = { type: 'service_job.create', status: 'refused', result: { code: 'NOT_FOUND' } };
    action = photo({ jobActionId: actionId, stage: 'delivery' });
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_REFUSED', message: 'The shop PC refused the service job, so its repair photo was not attached.' } });
  });

  it('attaches straight to a job the PC already has, and a repeat answered with the first photo is applied', async () => {
    routes[`POST /service-jobs/${jobId}/photos`] = () => [200, { data: { id: photoId, stage: 'DELIVERY', repeated: true } }];
    action = photo({ serviceJobId: jobId, stage: 'delivery' });
    await run();
    expect(String(deps.fetch.mock.calls[0]![0])).toContain(`/service-jobs/${jobId}/photos?stage=delivery`);
    expect(final()).toMatchObject({ status: 'applied', result: { id: photoId } });
  });

  it('refuses a photo naming both a parent and a job, or a bad stage', async () => {
    for (const payload of [{ serviceJobId: jobId, jobActionId: actionId, stage: 'intake' }, { serviceJobId: jobId, stage: 'side' }]) {
      vi.clearAllMocks();
      applied[actionId] = { type: 'service_job.create', status: 'applied', result: { id: jobId } };
      action = photo(payload);
      await run();
      expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    }
  });

  it('applies photos after their job within one claim, whatever order they arrived in', async () => {
    routes['POST /service-jobs'] = () => [201, { data: { id: jobId, jobNumber: 'SV-2027-0007' } }];
    const createAction = { id: actionId, userId, branchId, type: 'service_job.create', attempts: 1, hasBlob: false, payload: create };
    request.mockImplementation(async (path: string) => {
      if (path === '/outbox/claim') return [photo({ jobActionId: actionId, stage: 'intake' }), createAction];
      if (String(path).endsWith('/blob')) return { mime: 'image/jpeg', bytes: Buffer.from('jpeg') };
      return {};
    });
    deps.remember.mockImplementation(async (claimed: ClaimedAction, outcome: { status: string; result: unknown }) => {
      applied[claimed.id] = { type: claimed.type, ...outcome };
      return outcome;
    });
    await applyClaimedActions({ request }, Date.now() + 10000, deps as unknown as ActionDependencies);
    expect(writes().map((call) => call.path)).toEqual(['/service-jobs', `/service-jobs/${jobId}/photos?stage=intake`]);
    expect(applied[parentId]).toMatchObject({ status: 'applied' });
  });
});

describe('warranty.lookup reads the PC on demand', () => {
  const pcJob = (over: Record<string, unknown>) => ({ id: jobId, jobNumber: 'SV-2027-0001', status: 'DELIVERED_TO_CUSTOMER', serialNumber: 'SN-9',
    warrantyStatus: 'UNDER_WARRANTY', warrantyProvider: 'Acme', warrantyExpiresAt: '2027-12-31', serviceCreatedDate: '2027-01-02',
    customer: { id: customerId, name: 'Customer One' }, product: { id: productId, name: 'Washer', model: 'W-9' }, manualProductName: null,
    estimatedPrice: '40.00', notes: 'internal', ...over });

  it("returns the product's warranty decisions and when this customer bought it, without amounts", async () => {
    routes[`GET /products/${productId}/service-jobs`] = () => [200, { data: [pcJob({})] }];
    routes[`GET /customers/${customerId}/sales-orders`] = () => [200, { data: [
      { id: 'o1', orderNumber: 'SO-1', orderDate: '2026-11-03', status: 'COMPLETED', totalAmount: '500', items: [{ productId, quantity: '1', unitPrice: '500' }] },
      { id: 'o2', orderNumber: 'SO-2', orderDate: '2026-12-01', status: 'CANCELLED', items: [{ productId, quantity: '1' }] },
      { id: 'o3', orderNumber: 'SO-3', orderDate: '2026-12-05', status: 'COMPLETED', items: [{ productId: 'other', quantity: '2' }] },
    ] }];
    action = { ...action, type: 'warranty.lookup', payload: { productId, customerId } };
    await run();
    const result = final().result;
    expect(final().status).toBe('applied');
    expect(result).toMatchObject({ productId, jobs: [{ jobNumber: 'SV-2027-0001', warrantyStatus: 'UNDER_WARRANTY', warrantyExpiresAt: '2027-12-31',
      customerName: 'Customer One', device: 'Washer W-9' }], purchases: [{ orderNumber: 'SO-1', orderDate: '2026-11-03', quantity: '1' }] });
    for (const hidden of ['estimatedPrice', 'internal', 'totalAmount', 'unitPrice', '500']) expect(JSON.stringify(result)).not.toContain(hidden);
  });

  it('finds jobs by serial (exact match only), and refuses an empty lookup', async () => {
    routes['GET /service-jobs'] = () => [200, { data: [pcJob({}), pcJob({ id: parentId, serialNumber: 'SN-99' })] }];
    action = { ...action, type: 'warranty.lookup', payload: { serialNumber: 'sn-9' } };
    await run();
    expect(String(deps.fetch.mock.calls[0]![0])).toContain('search=sn-9');
    expect(final().result.jobs.map((item: { id: string }) => item.id)).toEqual([jobId]);
    vi.clearAllMocks();
    action.payload = { customerId };
    await run();
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
  });
});
