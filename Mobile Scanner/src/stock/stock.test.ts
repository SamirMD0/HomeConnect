import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiSession, HcApiError } from '../api/hc-client';
import { setSelectedBranch } from '../branches/branch-selection';
import { createReceiving, OLD_PC_MESSAGE, postMovement } from './stock-api';
import {
  addCountScan,
  addReceiveScan,
  buildMovementPayload,
  buildReceivingPayload,
  countPayload,
  countSummary,
  englishMessage,
  initialCount,
  initialReceive,
  isAccountPasswordMessage,
  isStaleStockMessage,
  linesToSubmit,
  markLine,
  movementTypesFor,
  rebaseCountLine,
  resolveStale,
  setCounted,
  setReceiveQuantity,
} from './stock-logic';

vi.mock('expo-crypto', () => ({ randomUUID: () => 'stock-test-key' }));

const drill = { id: 'p1', name: 'Fixture drill', sku: 'QA-1', stockQuantity: 12, trackStock: true, branchQuantities: [] };
const saw = { id: 'p2', name: 'Fixture saw', sku: 'QA-2', stockQuantity: 3, trackStock: true, branchQuantities: [] };

describe('movement rules mirror the desktop', () => {
  it('does not submit an old saved count measured against the shop total', () => {
    const form = addCountScan(initialCount(), drill);
    const legacy = { ...form.lines[0]!, stockScope: undefined };
    expect(() => countPayload(form, legacy)).toThrow('Sync stock data');
    expect(() => addCountScan(initialCount(), { ...drill, branchQuantities: undefined })).toThrow('Sync stock data');
  });
  it('lets employees add or return stock only; admins also remove, count and write off', () => {
    expect(movementTypesFor('EMPLOYEE')).toEqual(['MANUAL_ADD', 'RETURN_TO_STOCK']);
    expect(movementTypesFor('ADMIN')).toEqual([
      'MANUAL_ADD',
      'RETURN_TO_STOCK',
      'MANUAL_REMOVE',
      'STOCK_COUNT',
      'DAMAGE_LOSS',
    ]);
    expect(movementTypesFor(undefined)).toEqual(['MANUAL_ADD', 'RETURN_TO_STOCK']);
  });

  it('always sends expectedBefore and never a password', () => {
    const add = buildMovementPayload({
      type: 'MANUAL_ADD', quantity: '5', expectedBefore: 12, reason: ' Delivery ', note: '',
    });
    expect(add).toEqual({ stockScope: 'BRANCH', movementType: 'MANUAL_ADD', quantity: 5, expectedBefore: 12, reason: 'Delivery', note: null });
    const remove = buildMovementPayload({
      type: 'MANUAL_REMOVE', quantity: '2', expectedBefore: 12, reason: 'Broken', note: 'shelf 3',
    });
    expect(remove).toEqual({ stockScope: 'BRANCH', movementType: 'MANUAL_REMOVE', quantity: 2, expectedBefore: 12, reason: 'Broken', note: 'shelf 3' });
  });

  it('rejects bad input before it reaches the PC', () => {
    const base = { expectedBefore: 3, reason: 'x', note: '' };
    expect(() => buildMovementPayload({ ...base, type: 'MANUAL_ADD', quantity: '0' })).toThrow(/greater than zero/);
    expect(() => buildMovementPayload({ ...base, type: 'MANUAL_ADD', quantity: '1.5' })).toThrow(/whole number/);
    expect(() => buildMovementPayload({ ...base, type: 'MANUAL_ADD', quantity: '100001' })).toThrow(/100,000/);
    expect(() => buildMovementPayload({ ...base, type: 'MANUAL_REMOVE', quantity: '4' })).toThrow(/only 3 in stock/);
    expect(() => buildMovementPayload({ ...base, type: 'STOCK_COUNT', quantity: '3' })).toThrow(/matches/);
    expect(() => buildMovementPayload({ ...base, type: 'MANUAL_ADD', quantity: '1', reason: '  ' })).toThrow(/Reason/);
    expect(buildMovementPayload({ ...base, type: 'STOCK_COUNT', quantity: '0' }).quantity).toBe(0);
  });

  it('reads the English half of bilingual server messages and recognises stale stock', () => {
    const stale = 'Stock changed from expected 12 to 9. Refresh and retry / تغيّر المخزون';
    expect(englishMessage(stale)).toBe('Stock changed from expected 12 to 9. Refresh and retry');
    expect(isStaleStockMessage(stale)).toBe(true);
    expect(isAccountPasswordMessage('Account password is incorrect')).toBe(true);
    expect(isAccountPasswordMessage('Session expired. Please sign in again.')).toBe(false);
  });
});

describe('stock count', () => {
  it('adds a product on first scan, increments on repeat, and keeps the first baseline', () => {
    let form = addCountScan(initialCount(), drill);
    form = addCountScan(form, { ...drill, stockQuantity: 99 });
    expect(form.lines).toHaveLength(1);
    expect(form.lines[0]).toMatchObject({ counted: 2, expected: 12, status: 'pending' });
  });

  it('refuses products without stock tracking and products already submitted', () => {
    expect(() => addCountScan(initialCount(), { ...drill, trackStock: false })).toThrow(/does not track/);
    const done = markLine(addCountScan(initialCount(), drill), 'p1', { status: 'done' });
    expect(() => addCountScan(done, drill)).toThrow(/already submitted/);
  });

  it('submits only unfinished lines whose count differs', () => {
    let form = addCountScan(addCountScan(initialCount(), drill), saw);
    form = setCounted(form, 'p1', 10); // -2
    form = setCounted(form, 'p2', 3); // matches
    expect(linesToSubmit(form).map((line) => line.productId)).toEqual(['p1']);
    expect(countSummary(form)).toMatchObject({ total: 2, changed: 1, matching: 1, submitted: 0 });
    expect(countPayload(form, form.lines.find((l) => l.productId === 'p1')!)).toEqual({
      stockScope: 'BRANCH', movementType: 'STOCK_COUNT', quantity: 10, expectedBefore: 12, reason: 'Stock count', note: null,
    });
  });

  it('treats a stale reply as done when the PC already shows the count (lost response)', () => {
    const line = setCounted(addCountScan(initialCount(), drill), 'p1', 10).lines[0]!;
    expect(resolveStale(line, 10).status).toBe('done');
    const conflict = resolveStale(line, 9);
    expect(conflict.status).toBe('conflict');
    expect(conflict.message).toMatch(/from 12 to 9/);
  });

  it('rebases a conflicted line onto the PC stock and makes it submittable again', () => {
    let form = setCounted(addCountScan(initialCount(), drill), 'p1', 10);
    form = markLine(form, 'p1', { status: 'conflict', message: 'changed' });
    expect(linesToSubmit(form)).toHaveLength(0);
    form = rebaseCountLine(form, 'p1', 9);
    expect(form.lines[0]).toMatchObject({ expected: 9, status: 'pending', message: null });
    expect(linesToSubmit(form)).toHaveLength(1);
  });

  it('rejects negative or fractional counts', () => {
    const form = addCountScan(initialCount(), drill);
    expect(() => setCounted(form, 'p1', -1)).toThrow();
    expect(() => setCounted(form, 'p1', 1.5)).toThrow();
  });
});

describe('receiving', () => {
  it('builds the desktop toCreateReceivingInput shape', () => {
    let form = { ...initialReceive('2026-11-12'), supplierId: 's1', referenceNumber: ' INV-9 ' };
    form = addReceiveScan(addReceiveScan(form, drill), drill);
    form = setReceiveQuantity(addReceiveScan(form, saw), 'p2', 24);
    expect(buildReceivingPayload(form, 'key-1', '2026-11-12')).toEqual({
      idempotencyKey: 'key-1',
      supplierId: 's1',
      referenceNumber: 'INV-9',
      note: null,
      receivedOn: '2026-11-12',
      items: [
        { productId: 'p2', quantity: 24 },
        { productId: 'p1', quantity: 2 },
      ],
    });
  });

  it('sends a null supplier when none is chosen and blocks future dates and empty documents', () => {
    const empty = initialReceive('2026-11-12');
    expect(() => buildReceivingPayload(empty, 'k', '2026-11-12')).toThrow(/at least one product/);
    const one = addReceiveScan(empty, drill);
    expect(buildReceivingPayload(one, 'k', '2026-11-12').supplierId).toBeNull();
    expect(() => buildReceivingPayload({ ...one, receivedOn: '2026-11-13' }, 'k', '2026-11-12')).toThrow(/future/);
    expect(() => setReceiveQuantity(one, 'p1', 0)).toThrow();
  });
});

describe('stock routes through the LAN gateway', () => {
  const client = { baseUrl: 'http://shop-pc:3011', token: 'access' };
  let fetchMock: ReturnType<typeof vi.fn<(url: string, init: any) => Promise<any>>>;
  const reply = (status: number, body: object) => ({ status, json: async () => body });
  let signOut: ReturnType<typeof vi.fn<() => Promise<void>>>,
    refresh: ReturnType<typeof vi.fn<() => Promise<string | null>>>;
  beforeEach(() => {
    setSelectedBranch('branch-a');
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => url.endsWith('/system/client-compat') ? Promise.resolve(reply(200, { success: true, data: { capabilities: { branchStock: true } } })) : fetchMock(url, init));
    signOut = vi.fn(async () => undefined);
    refresh = vi.fn(async (): Promise<string | null> => 'fresh');
    configureApiSession({ baseUrl: client.baseUrl, getToken: () => 'access', refresh, signOut });
  });
  afterEach(() => {
    configureApiSession(null);
    setSelectedBranch(null);
    vi.unstubAllGlobals();
  });

  const guarded = { stockScope: 'BRANCH' as const, movementType: 'STOCK_COUNT' as const, quantity: 10, expectedBefore: 12, reason: 'Count', note: null };
  it('blocks stock writes to an old PC with the stock sync message', async () => {
    const old = vi.fn(async (_url: string) => reply(200, { success: true, data: { apiVersion: 'old' } }));
    vi.stubGlobal('fetch', old);
    await expect(postMovement(client, 'p1', guarded)).rejects.toThrow('Sync stock data');
    expect(old).toHaveBeenCalledTimes(1);
    expect(old.mock.calls[0]?.[0]).toContain('client-compat');
  });

  it('posts to the desktop stock-movements route with the branch header', async () => {
    fetchMock.mockResolvedValue(reply(201, { success: true, data: { changed: true, product: { id: 'p1', stockQuantity: 10 }, movement: null } }));
    await postMovement(client, 'p1', guarded);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://shop-pc:3011/api/v1/products/p1/stock-movements');
    expect(JSON.parse(init.body)).toEqual(guarded);
    expect(init.headers['X-Branch-Scope']).toBe('branch-a');
  });

  it('keeps the action branch and idempotency key when the selected branch changes', async () => {
    fetchMock.mockResolvedValue(reply(201, { success: true, data: { changed: true } }));
    const payload = buildMovementPayload({ type: 'MANUAL_ADD', quantity: '1', expectedBefore: 1, reason: 'Shelf', note: '' });
    const sending = postMovement(client, 'p1', payload, 'branch-a');
    setSelectedBranch('branch-b');
    await sending;
    await postMovement(client, 'p1', payload, 'branch-a');
    expect(fetchMock.mock.calls.map(call => call[1].headers['X-Branch-Scope'])).toEqual(['branch-a', 'branch-a']);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).idempotencyKey).toBe(JSON.parse(fetchMock.mock.calls[1]![1].body).idempotencyKey);
  });

  it('an older PC that still wants a password asks for an update, without signing out', async () => {
    fetchMock.mockResolvedValue(reply(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'Account password is required' } }));
    const error = await postMovement(client, 'p1', guarded).catch((e) => e);
    expect(error).toBeInstanceOf(HcApiError);
    expect(error).toMatchObject({ code: 'OLD_PC', message: OLD_PC_MESSAGE });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('an expired login refreshes once and retries', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'Session expired' } }))
      .mockResolvedValueOnce(reply(201, { success: true, data: { changed: true, product: { id: 'p1', stockQuantity: 10 }, movement: null } }));
    await postMovement(client, 'p1', guarded);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[1]![1].headers.Authorization).toBe('Bearer fresh');
    expect(signOut).not.toHaveBeenCalled();
  });

  it('creates a receiving with its idempotency key in the body', async () => {
    fetchMock.mockResolvedValue(reply(201, { success: true, data: { id: 'r1', referenceNumber: null, receivedOn: '2026-11-12' } }));
    const payload = buildReceivingPayload(addReceiveScan(initialReceive('2026-11-12'), drill), 'key-9', '2026-11-12');
    await createReceiving(client, payload);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://shop-pc:3011/api/v1/inventory/receivings');
    expect(JSON.parse(init.body).idempotencyKey).toBe('key-9');
  });
});
