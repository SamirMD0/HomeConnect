import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAction, applyClaimedActions, PARENT_WAIT_MS, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const otherBranch = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const productId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const transferId = '11111111-1111-4111-8111-111111111111';
const parentId = '22222222-2222-4222-8222-222222222222';
const lineId = '33333333-3333-4333-8333-333333333333';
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
const set = (type: string, payload: Record<string, unknown>, hasBlob = false) => { action = { ...action, type, payload, hasBlob }; };
const transfer = (status: string, items = [{ id: lineId, receivedQuantity: null as number | null, shortQuantity: null as number | null }]) => ({
  id: transferId, number: 'TR-2027-0003', status, items });
const pcHas = (status: string, items?: Parameters<typeof transfer>[1]) => {
  routes[`GET /inventory/transfers/${transferId}`] = () => [200, { data: transfer(status, items) }];
};
const receipt = { transferId, items: [{ lineId, receivedQuantity: 3, shortQuantity: 0 }] };

beforeEach(() => {
  vi.resetAllMocks();
  applied = {};
  routes = {};
  action = { id: actionId, userId, branchId, type: '', attempts: 1, hasBlob: false, payload: {} };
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

describe('stock_transfer.create', () => {
  const draft = { fromBranchId: branchId, toBranchId: otherBranch, notes: 'urgent', items: [{ productId, quantity: 3 }] };
  it('creates the draft in the acting branch with the action id as idempotency key', async () => {
    set('stock_transfer.create', draft);
    routes['POST /inventory/transfers'] = () => [201, { data: { id: transferId, number: 'TR-2027-0003', status: 'DRAFT' } }];
    await run();
    expect(writes()[0]).toMatchObject({ method: 'POST', path: '/inventory/transfers', body: { ...draft, idempotencyKey: actionId } });
    expect(writes()[0]!.headers).toMatchObject({ 'X-Branch-Scope': branchId });
    expect(final()).toMatchObject({ status: 'applied', result: { id: transferId, number: 'TR-2027-0003', status: 'DRAFT' } });
  });

  it('refuses bad payloads without calling the PC', async () => {
    for (const payload of [{ ...draft, items: [] }, { ...draft, items: [{ productId, quantity: 0 }] }, { ...draft, items: [{ productId, quantity: 1.5 }] },
      { ...draft, toBranchId: 'x' }, { ...draft, idempotencyKey: 'mine' }]) {
      vi.clearAllMocks();
      set('stock_transfer.create', payload);
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toMatchObject({ status: 'refused', result: { code: 'VALIDATION_ERROR' } });
    }
  });

  it("passes on the PC's refusal (not enough stock)", async () => {
    set('stock_transfer.create', draft);
    routes['POST /inventory/transfers'] = () => [409, { error: { code: 'CONFLICT', message: 'Only 2 available at Main' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'CONFLICT', message: 'Only 2 available at Main' } });
  });
});

describe('stock_transfer.send', () => {
  const sent = () => { routes[`POST /inventory/transfers/${transferId}/send`] = () => [200, { data: { id: transferId, number: 'TR-2027-0003', status: 'SENT' } }]; };
  it('sends a draft the PC has', async () => {
    set('stock_transfer.send', { transferId });
    pcHas('DRAFT'); sent();
    await run();
    expect(writes()).toHaveLength(1);
    expect(final()).toMatchObject({ status: 'applied', result: { status: 'SENT' } });
  });

  it('is done without a second send when already sent or received, and refused when cancelled', async () => {
    for (const status of ['SENT', 'RECEIVED']) {
      vi.clearAllMocks();
      set('stock_transfer.send', { transferId });
      pcHas(status);
      await run();
      expect(writes()).toEqual([]);
      expect(final()).toMatchObject({ status: 'applied', result: { status, alreadyDone: true } });
    }
    vi.clearAllMocks();
    pcHas('CANCELLED');
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'refused', result: { code: 'TRANSFER_STATUS_CHANGED' } });
  });

  it('follows its create action, and waits for it by time', async () => {
    set('stock_transfer.send', { transferActionId: parentId });
    action.receivedAt = new Date().toISOString();
    await run();
    expect(final()).toBeUndefined();
    expect(deps.remember).not.toHaveBeenCalled();

    applied[parentId] = { type: 'stock_transfer.create', status: 'applied', result: { id: transferId } };
    pcHas('DRAFT'); sent();
    await run();
    expect(final()).toMatchObject({ status: 'applied', result: { status: 'SENT' } });
  });

  it('passes places named by product on to the send of the transfer it created (B04C3)', async () => {
    const places = [{ productId, warehouseId: otherBranch }];
    set('stock_transfer.send', { transferActionId: parentId, places });
    applied[parentId] = { type: 'stock_transfer.create', status: 'applied', result: { id: transferId } };
    pcHas('DRAFT'); sent();
    await run();
    expect(writes()[0]!.body).toEqual({ places });
  });

  it('is refused when its create never arrives or was refused, naming the transfer', async () => {
    set('stock_transfer.send', { transferActionId: parentId });
    action.receivedAt = new Date(Date.now() - PARENT_WAIT_MS - 1000).toISOString();
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_NOT_APPLIED', message: 'The transfer to send never reached the shop PC.' } });
    vi.clearAllMocks();
    applied[parentId] = { type: 'stock_transfer.create', status: 'refused', result: { code: 'CONFLICT' } };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_REFUSED', message: 'The shop PC refused the transfer, so it was not sent.' } });
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it('is applied after its create when both arrive in one batch, newest first', async () => {
    const create = { ...action, id: parentId, type: 'stock_transfer.create', payload: { fromBranchId: branchId, toBranchId: otherBranch, items: [{ productId, quantity: 3 }] } };
    set('stock_transfer.send', { transferActionId: parentId });
    routes['POST /inventory/transfers'] = () => [201, { data: { id: transferId, number: 'TR-2027-0003', status: 'DRAFT' } }];
    pcHas('DRAFT'); sent();
    deps.remember.mockImplementation(async (done: ClaimedAction, outcome) => { applied[done.id] = { type: done.type, ...outcome }; return outcome; });
    request.mockImplementation(async (path: string) => (path === '/outbox/claim' ? [action, create] : {}));
    await applyClaimedActions({ request }, Date.now() + 10000, deps as unknown as ActionDependencies);
    expect(writes().map((call) => call.path)).toEqual(['/inventory/transfers', `/inventory/transfers/${transferId}/send`]);
  });
});

describe('stock_transfer.receive', () => {
  const received = [{ id: lineId, receivedQuantity: 3, shortQuantity: 0 }];
  it('receives a sent transfer with the counted lines', async () => {
    set('stock_transfer.receive', receipt);
    pcHas('SENT');
    routes[`POST /inventory/transfers/${transferId}/receive`] = () => [200, { data: { id: transferId, status: 'RECEIVED' } }];
    await run();
    expect(writes()[0]!.body).toEqual({ items: receipt.items });
    expect(final()).toMatchObject({ status: 'applied', result: { status: 'RECEIVED' } });
  });

  it('is done for the same counts again, and refused for different ones or an unsent transfer', async () => {
    set('stock_transfer.receive', receipt);
    pcHas('RECEIVED', received);
    await run();
    expect(writes()).toEqual([]);
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true } });
    for (const [status, items] of [['RECEIVED', [{ id: lineId, receivedQuantity: 2, shortQuantity: 1 }]], ['DRAFT', undefined], ['CANCELLED', undefined]] as const) {
      vi.clearAllMocks();
      pcHas(status, items && [...items]);
      await run();
      expect(writes()).toEqual([]);
      expect(final()).toMatchObject({ status: 'refused', result: { code: 'TRANSFER_STATUS_CHANGED' } });
    }
  });

  it("passes on the PC's refusal of a short receipt by staff", async () => {
    set('stock_transfer.receive', { transferId, shortReason: 'one missing', items: [{ lineId, receivedQuantity: 2, shortQuantity: 1 }] });
    pcHas('SENT');
    routes[`POST /inventory/transfers/${transferId}/receive`] = () => [403, { error: { code: 'FORBIDDEN', message: 'Only an admin can receive short' } }];
    await run();
    expect(writes()[0]!.body).toMatchObject({ shortReason: 'one missing' });
    expect(final()).toEqual({ status: 'refused', result: { code: 'FORBIDDEN', message: 'Only an admin can receive short' } });
  });
});

describe('stock_transfer.cancel', () => {
  const cancel = (fromStatus: string) => set('stock_transfer.cancel', { transferId, fromStatus, reason: 'wrong branch' });
  it('cancels a transfer still in the state the phone saw', async () => {
    cancel('DRAFT'); pcHas('DRAFT');
    routes[`POST /inventory/transfers/${transferId}/cancel`] = () => [200, { data: { id: transferId, status: 'CANCELLED' } }];
    await run();
    expect(writes()[0]!.body).toEqual({ reason: 'wrong branch' });
  });

  it('is done when already cancelled, and refused once sent or received since', async () => {
    cancel('DRAFT'); pcHas('CANCELLED');
    await run();
    expect(final()).toMatchObject({ status: 'applied', result: { alreadyDone: true } });
    for (const status of ['SENT', 'RECEIVED']) {
      vi.clearAllMocks();
      pcHas(status);
      await run();
      expect(writes()).toEqual([]);
      expect(final()).toMatchObject({ status: 'refused', result: { code: 'TRANSFER_STATUS_CHANGED' } });
    }
  });
});

describe('product actions', () => {
  const create = { name: 'Kettle', model: 'K-1', barcode: '6291041500213', brand: 'Acme', price: '25.00' };
  it('creates a product with the action id as idempotency key, keeping the scanned barcode', async () => {
    set('product.create', create);
    routes['POST /products'] = () => [201, { data: { id: productId, name: 'Kettle' } }];
    await run();
    expect(writes()[0]).toMatchObject({ method: 'POST', path: '/products', body: { ...create, idempotencyKey: actionId } });
    expect(final()).toMatchObject({ status: 'applied', result: { id: productId } });
  });

  it('refuses cost, preset and unknown fields on create without calling the PC', async () => {
    for (const payload of [{ ...create, costPrice: '10' }, { ...create, pricingPresetId: productId }, { ...create, sku: 'MINE' }, { ...create, model: '' }]) {
      vi.clearAllMocks();
      set('product.create', payload);
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toMatchObject({ status: 'refused' });
    }
  });

  it("passes on the PC's duplicate barcode refusal", async () => {
    set('product.create', create);
    routes['POST /products'] = () => [409, { error: { code: 'CONFLICT', message: 'Barcode already exists' } }];
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'CONFLICT', message: 'Barcode already exists' } });
  });

  it("updates and prices through the PC routes, as the user, and passes on the PC's role refusal", async () => {
    set('product.update', { productId, price: '30.00', barcode: null });
    routes[`PATCH /products/${productId}`] = () => [403, { error: { code: 'FORBIDDEN', message: 'Only an admin can change price' } }];
    await run();
    expect(writes()[0]).toMatchObject({ method: 'PATCH', path: `/products/${productId}`, body: { price: '30.00', barcode: null } });
    expect(final()).toEqual({ status: 'refused', result: { code: 'FORBIDDEN', message: 'Only an admin can change price' } });

    vi.clearAllMocks();
    set('product.pricing', { productId, costPrice: '18.00', reason: 'new supplier price' });
    routes[`PATCH /products/${productId}/pricing`] = () => [400, { error: { code: 'VALIDATION_ERROR', message: 'Validation failed: costPrice: too high' } }];
    await run();
    expect(writes()[0]!.body).toEqual({ costPrice: '18.00', reason: 'new supplier price' });
    expect(final()).toMatchObject({ status: 'refused', result: { message: 'Validation failed: costPrice: too high' } });
  });

  it('refuses an empty update and an over-long pricing reason', async () => {
    for (const [type, payload] of [['product.update', { productId }], ['product.pricing', { productId, costPrice: '1', reason: 'x'.repeat(1001) }]] as const) {
      vi.clearAllMocks();
      set(type, payload);
      await run();
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(final()).toMatchObject({ status: 'refused' });
    }
  });

  it('puts the photo on the product once its create applied, waiting for it until then', async () => {
    set('product.image', { productActionId: parentId }, true);
    action.receivedAt = new Date().toISOString();
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toBeUndefined();

    applied[parentId] = { type: 'product.create', status: 'applied', result: { id: productId } };
    routes[`PUT /products/${productId}/image`] = () => [200, { data: { id: productId, imageUrl: '/x.jpg' } }];
    await run();
    expect(writes()[0]).toMatchObject({ method: 'PUT', path: `/products/${productId}/image` });
    expect(final()).toMatchObject({ status: 'applied' });
  });

  it('refuses a photo whose product was refused, and takes one for an existing product', async () => {
    set('product.image', { productActionId: parentId }, true);
    applied[parentId] = { type: 'product.create', status: 'refused', result: null };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_REFUSED', message: 'The shop PC refused the product, so its product photo was not attached.' } });
    vi.clearAllMocks();
    set('product.image', { productId }, true);
    routes[`PUT /products/${productId}/image`] = () => [200, { data: { id: productId } }];
    await run();
    expect(writes()).toHaveLength(1);
  });
});
