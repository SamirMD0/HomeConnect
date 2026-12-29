import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { applyAction, applyClaimedActions, PARENT_WAIT_MS, recordedBusinessDate, type ActionDependencies, type ClaimedAction } from './worker-actions';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const branchId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const custody = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const branchBox = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const voucherId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const parentId = '11111111-1111-4111-8111-111111111111';
const expenseId = '22222222-2222-4222-8222-222222222222';
const categoryId = '33333333-3333-4333-8333-333333333333';
const deps = { user: vi.fn(), previous: vi.fn(), remember: vi.fn(), fetch: vi.fn() };
const request = vi.fn();
let action: ClaimedAction;
let applied: Record<string, { type: string; status: string; result: unknown }>;
const response = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const run = () => applyAction(action, { request }, Date.now() + 10000, deps as unknown as ActionDependencies);
const sent = () => {
  const [url, options] = deps.fetch.mock.calls[0];
  return { path: String(url).replace(/^.*\/api\/v1/, ''), options, body: options.body && typeof options.body === 'string' ? JSON.parse(options.body) : options.body };
};
const final = () => request.mock.calls.find(([path]) => String(path).endsWith('/result'))?.[1];

beforeEach(() => {
  vi.resetAllMocks();
  applied = {};
  action = { id: actionId, userId, branchId, type: 'treasury_handover.create', attempts: 1, hasBlob: false, payload: {} };
  deps.user.mockResolvedValue({ id: userId, role: 'ACCOUNTANT', isActive: true, deletedAt: null });
  deps.previous.mockImplementation(async (id: string) => applied[id] ?? null);
  deps.remember.mockImplementation(async (_action, outcome) => outcome);
  deps.fetch.mockImplementation(async () => response(201, { data: { id: voucherId, number: 'TV-2027-1', status: 'PENDING', amount: '50.00', currency: 'USD' } }));
});

describe('funds box actions reach the PC treasury routes', () => {
  it('creates a handover from custody with the action id as its request id, signed with the real role', async () => {
    action.payload = { fromBoxId: custody, toBoxId: branchBox, amount: '50.00' };
    await run();
    const { path, options, body } = sent();
    expect(path).toBe('/treasury/handovers');
    expect(options.method).toBe('POST');
    expect(body).toEqual({ fromBoxId: custody, toBoxId: branchBox, amount: '50.00', businessDate: todayInBusinessTimezone(), requestId: actionId });
    expect(jwt.verify(options.headers.Authorization.slice(7), process.env.JWT_SECRET!)).toMatchObject({ userId, role: 'ACCOUNTANT' });
    expect(options.headers['X-Branch-Scope']).toBe(branchId);
    expect(final()).toEqual({ status: 'applied', result: { id: voucherId, number: 'TV-2027-1', status: 'PENDING', amount: '50.00', currency: 'USD' } });
  });

  it.each([
    ['extra field', { fromBoxId: custody, toBoxId: branchBox, amount: '50.00', businessDate: '2026-01-01' }],
    ['negative amount', { fromBoxId: custody, toBoxId: branchBox, amount: '-5' }],
    ['three decimals', { fromBoxId: custody, toBoxId: branchBox, amount: '1.005' }],
    ['bad box id', { fromBoxId: 'box', toBoxId: branchBox, amount: '5' }],
  ])('refuses a handover with a %s without calling the PC', async (_name, payload) => {
    action.payload = payload;
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: expect.objectContaining({ code: 'VALIDATION_ERROR' }) });
  });

  it('confirms and rejects through the handover decision routes', async () => {
    action = { ...action, type: 'treasury_handover.confirm', payload: { voucherId } };
    await run();
    expect(sent().path).toBe(`/treasury/handovers/${voucherId}/confirm`);
    expect(sent().body).toEqual({});
    deps.fetch.mockClear();
    action = { ...action, type: 'treasury_handover.reject', payload: { voucherId, reason: 'Short by 5' } };
    await run();
    expect(sent().path).toBe(`/treasury/handovers/${voucherId}/reject`);
    expect(sent().body).toEqual({ reason: 'Short by 5' });
  });

  it('refuses a malformed reject and keeps the PC refusal of a non-admin decision', async () => {
    action = { ...action, type: 'treasury_handover.reject', payload: { voucherId: 'nope' } };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final().status).toBe('refused');
    request.mockClear();
    deps.fetch.mockResolvedValue(response(403, { error: { code: 'FORBIDDEN', message: 'Only an admin or the box keeper may confirm' } }));
    action = { ...action, type: 'treasury_handover.confirm', payload: { voucherId } };
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'FORBIDDEN', message: 'Only an admin or the box keeper may confirm' } });
  });

  it('records an expense with the action id as its request id', async () => {
    deps.fetch.mockResolvedValue(response(201, { data: { id: expenseId, amount: '12.00', currency: 'USD' } }));
    action = { ...action, type: 'expense.create', payload: { categoryId, boxId: custody, amount: '12.00', currency: 'USD', note: 'Cleaning' } };
    await run();
    expect(sent().path).toBe('/treasury/expenses');
    expect(sent().body).toEqual({ categoryId, boxId: custody, amount: '12.00', currency: 'USD', note: 'Cleaning', businessDate: todayInBusinessTimezone(), requestId: actionId });
    expect(final()).toEqual({ status: 'applied', result: { id: expenseId, amount: '12.00', currency: 'USD' } });
  });

  it('sends an expense with no note; the PC stores the automatic one', async () => {
    deps.fetch.mockResolvedValue(response(201, { data: { id: expenseId } }));
    action = { ...action, type: 'expense.create', payload: { categoryId, boxId: custody, amount: '12.00', currency: 'USD', note: '  ' } };
    await run();
    expect(sent().body).toEqual({ categoryId, boxId: custody, amount: '12.00', currency: 'USD', businessDate: todayInBusinessTimezone(), requestId: actionId });
  });

  it.each([
    ['euro', { categoryId, boxId: custody, amount: '12.00', currency: 'EUR', note: 'x' }],
    ['a smuggled requestId', { categoryId, boxId: custody, amount: '12.00', currency: 'USD', note: 'x', requestId: parentId }],
  ])('refuses an expense with %s', async (_name, payload) => {
    action = { ...action, type: 'expense.create', payload };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: expect.objectContaining({ code: 'VALIDATION_ERROR' }) });
  });
});

describe('expense receipt photo follow-up', () => {
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  beforeEach(() => {
    action = { ...action, type: 'expense.photo', hasBlob: true, payload: { expenseActionId: parentId } };
    request.mockImplementation(async (path: string) => String(path).endsWith('/blob') ? { mime: 'image/jpeg', bytes: photo } : undefined);
    deps.fetch.mockResolvedValue(response(201, { data: { id: 'photo-id', expenseId } }));
  });

  it('waits, unreported, while its expense has not reached the PC', async () => {
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(deps.remember).not.toHaveBeenCalled();
    expect(final()).toBeUndefined();
  });

  it('keeps waiting however often it is claimed while the expense is not applied', async () => {
    action = { ...action, attempts: 500, receivedAt: new Date(Date.now() - PARENT_WAIT_MS + 60000).toISOString() };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toBeUndefined();
  });

  it('gives up with a clear reason after waiting long enough', async () => {
    action = { ...action, receivedAt: new Date(Date.now() - PARENT_WAIT_MS - 1000).toISOString() };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_NOT_APPLIED', message: expect.stringMatching(/never reached/) } });
  });

  it('is refused when the PC refused its expense', async () => {
    applied[parentId] = { type: 'expense.create', status: 'refused', result: { code: 'FORBIDDEN', message: 'Only an admin or accountant may record an expense' } };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final()).toEqual({ status: 'refused', result: { code: 'PARENT_REFUSED', message: expect.stringMatching(/refused the expense/) } });
  });

  it('is refused when the named parent is not an expense', async () => {
    applied[parentId] = { type: 'customer_payment.create', status: 'applied', result: { id: expenseId } };
    await run();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(final().result.code).toBe('PARENT_REFUSED');
  });

  it('sends the photo bytes to the expense the parent created', async () => {
    applied[parentId] = { type: 'expense.create', status: 'applied', result: { id: expenseId, amount: '12.00' } };
    await run();
    const { path, options } = sent();
    expect(path).toBe(`/treasury/expenses/${expenseId}/photo`);
    expect(options.headers['Content-Type']).toBe('image/jpeg');
    expect(options.headers['X-Receipt-Id']).toBeUndefined();
    expect(options.body).toBe(photo);
    expect(final().status).toBe('applied');
  });

  it('treats an already attached photo as done after a lost answer', async () => {
    applied[parentId] = { type: 'expense.create', status: 'applied', result: { id: expenseId } };
    deps.fetch.mockResolvedValue(response(409, { error: { code: 'EXPENSE_PHOTO_EXISTS', message: 'A bill photo is already attached' } }));
    await run();
    expect(final()).toEqual({ status: 'applied', result: { alreadyAttached: true } });
  });

  it('refuses an oversized photo and an invalid payload', async () => {
    applied[parentId] = { type: 'expense.create', status: 'applied', result: { id: expenseId } };
    request.mockImplementation(async (path: string) => String(path).endsWith('/blob') ? { mime: 'image/jpeg', bytes: new Uint8Array(2 * 1024 * 1024 + 1) } : undefined);
    await run();
    expect(final()).toEqual({ status: 'refused', result: { code: 'INVALID_PHOTO', message: 'The receipt photo format or size is invalid.' } });
    request.mockClear();
    action.payload = { expenseActionId: parentId, expenseId };
    await run();
    expect(final()).toEqual({ status: 'refused', result: expect.objectContaining({ code: 'VALIDATION_ERROR' }) });
  });
});

describe('a claimed batch', () => {
  it('applies an expense before its receipt photo even when the photo was received first', async () => {
    const photoAction: ClaimedAction = { id: actionId, userId, branchId, type: 'expense.photo', attempts: 1, hasBlob: true, payload: { expenseActionId: parentId } };
    const expenseAction: ClaimedAction = { id: parentId, userId, branchId, type: 'expense.create', attempts: 1, hasBlob: false,
      payload: { categoryId, boxId: custody, amount: '12.50', currency: 'USD', note: 'Fuel' } };
    request.mockImplementation(async (path: string) => {
      if (path === '/outbox/claim') return [photoAction, expenseAction];
      if (String(path).endsWith('/blob')) return { mime: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) };
      return undefined;
    });
    deps.remember.mockImplementation(async (claimed: ClaimedAction, outcome: { status: string; result: unknown }) => {
      applied[claimed.id] = { type: claimed.type, ...outcome };
      return outcome;
    });
    deps.fetch.mockImplementation(async (url: string) => String(url).endsWith('/photo')
      ? response(201, { data: { id: 'photo-id', expenseId } })
      : response(201, { data: { id: expenseId, amount: '12.50', currency: 'USD' } }));
    await applyClaimedActions({ request }, Date.now() + 10000, deps as unknown as ActionDependencies);
    expect(deps.fetch.mock.calls.map(([url]) => String(url).replace(/^.*\/api\/v1/, ''))).toEqual([
      '/treasury/expenses', `/treasury/expenses/${expenseId}/photo`,
    ]);
    expect([applied[parentId]?.status, applied[actionId]?.status]).toEqual(['applied', 'applied']);
  });
});

describe('an expense that fails for a while', () => {
  it('keeps its photo waiting, then both apply', async () => {
    const photoAction: ClaimedAction = { id: actionId, userId, branchId, type: 'expense.photo', attempts: 0, hasBlob: true,
      payload: { expenseActionId: parentId }, receivedAt: new Date().toISOString() };
    const expenseAction: ClaimedAction = { id: parentId, userId, branchId, type: 'expense.create', attempts: 0, hasBlob: false,
      payload: { categoryId, boxId: custody, amount: '12.50', currency: 'USD', note: 'Fuel' } };
    let pcDown = true;
    request.mockImplementation(async (path: string) => {
      if (path === '/outbox/claim') {
        photoAction.attempts += 1; expenseAction.attempts += 1;
        return [photoAction, expenseAction].filter((item) => !applied[item.id]);
      }
      if (String(path).endsWith('/blob')) return { mime: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) };
      return undefined;
    });
    deps.remember.mockImplementation(async (claimed: ClaimedAction, outcome: { status: string; result: unknown }) => {
      applied[claimed.id] = { type: claimed.type, ...outcome };
      return outcome;
    });
    deps.fetch.mockImplementation(async (url: string) => String(url).endsWith('/photo')
      ? response(201, { data: { id: 'photo-id', expenseId } })
      : pcDown ? response(503, { error: { code: 'BUSY' } }) : response(201, { data: { id: expenseId } }));
    for (let i = 0; i < 4; i++) await applyClaimedActions({ request }, Date.now() + 10000, deps as unknown as ActionDependencies);
    expect(applied).toEqual({});
    expect(request.mock.calls.filter(([path]) => String(path).endsWith('/result'))).toEqual([]);
    pcDown = false;
    await applyClaimedActions({ request }, Date.now() + 10000, deps as unknown as ActionDependencies);
    expect([applied[parentId]?.status, applied[actionId]?.status]).toEqual(['applied', 'applied']);
    expect(deps.fetch.mock.calls.at(-1)?.[0]).toMatch(new RegExp(`/treasury/expenses/${expenseId}/photo$`));
  });
});

describe('the business day of a handover or expense', () => {
  beforeEach(() => { vi.stubEnv('BUSINESS_TIMEZONE', 'Asia/Beirut'); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('is the day the phone recorded it, in the business timezone, never a future day', () => {
    expect(recordedBusinessDate({ createdAt: '2026-12-10T23:30:00.000Z' }, '2026-12-14')).toBe('2026-12-11');
    expect(recordedBusinessDate({ createdAt: '2026-12-10T08:00:00.000Z' }, '2026-12-14')).toBe('2026-12-10');
    expect(recordedBusinessDate({ createdAt: '2026-12-20T08:00:00.000Z' }, '2026-12-14')).toBe('2026-12-14');
    expect(recordedBusinessDate({}, '2026-12-14')).toBe('2026-12-14');
    expect(recordedBusinessDate({ createdAt: 'not a date' }, '2026-12-14')).toBe('2026-12-14');
  });

  it.each([
    ['treasury_handover.create', { fromBoxId: custody, toBoxId: branchBox, amount: '50.00' }, '/treasury/handovers'],
    ['expense.create', { categoryId, boxId: custody, amount: '12.00', currency: 'USD', note: 'Cleaning' }, '/treasury/expenses'],
  ])('%s is posted on the day it was recorded', async (type, payload, path) => {
    action = { ...action, type, payload, createdAt: '2026-01-05T09:00:00.000Z' };
    await run();
    expect(deps.fetch).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ path, body: { businessDate: '2026-01-05', requestId: actionId } });
    expect(final().status).toBe('applied');
  });

  it.each([
    ['treasury_handover.create', { fromBoxId: custody, toBoxId: branchBox, amount: '50.00' }],
    ['expense.create', { categoryId, boxId: custody, amount: '12.00', currency: 'USD', note: 'Cleaning' }],
  ])('%s falls back to today when that day is closed', async (type, payload) => {
    action = { ...action, type, payload, createdAt: '2026-01-05T09:00:00.000Z' };
    deps.fetch
      .mockResolvedValueOnce(response(409, { error: { code: 'TREASURY_DATE_CLOSED', message: 'This box is closed for that date.' } }))
      .mockResolvedValueOnce(response(201, { data: { id: voucherId } }));
    await run();
    const days = deps.fetch.mock.calls.map(([, options]) => JSON.parse(options.body).businessDate);
    expect(days).toEqual(['2026-01-05', todayInBusinessTimezone()]);
    expect(new Set(deps.fetch.mock.calls.map(([, options]) => JSON.parse(options.body).requestId))).toEqual(new Set([actionId]));
    expect(final()).toEqual({ status: 'applied', result: { id: voucherId } });
  });

  it('keeps the refusal when today itself is closed', async () => {
    action = { ...action, payload: { fromBoxId: custody, toBoxId: branchBox, amount: '50.00' } };
    deps.fetch.mockResolvedValue(response(409, { error: { code: 'TREASURY_DATE_CLOSED', message: 'This box is closed for that date.' } }));
    await run();
    expect(deps.fetch).toHaveBeenCalledTimes(1);
    expect(final()).toEqual({ status: 'refused', result: { code: 'TREASURY_DATE_CLOSED', message: 'This box is closed for that date.' } });
  });
});
