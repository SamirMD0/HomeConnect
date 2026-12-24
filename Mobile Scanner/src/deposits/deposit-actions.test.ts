import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalDb } from '../offline/local-db';
import { listOutbox, saveAction, type SaveAction } from '../offline/outbox';
import { memoryDb } from '../offline/testing/memory-db';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { saveDeposit } from './deposit-actions';

const client = { baseUrl: 'http://pc', token: 't' };
const create = { type: 'deposit.create' as const, key: '11111111-1111-4111-8111-111111111111', payload: { customerId: 'c', amount: '50', currency: 'USD', paymentMethod: 'CASH' }, summary: 'Deposit · Mira', branchId: 'a' };
const fetchMock = vi.fn();
const posted = (index = 0) => ({ path: String(fetchMock.mock.calls[index]![0]).replace('http://pc/api/v1', ''), body: JSON.parse(fetchMock.mock.calls[index]![1].body) });
beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset(); enqueue.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { id: 'd' } }), { status: 201 })); });
afterEach(() => vi.unstubAllGlobals());

describe('saving a deposit action', () => {
  it('queues once for one form, however often Save is pressed', async () => {
    const db: LocalDb = await memoryDb();
    enqueue.mockImplementation((input: SaveAction) => saveAction(db, { ...input, owner: 'phone:u' }, { uuid: () => randomUUID() }));
    const first = await saveDeposit(create, { cloud: true, client });
    expect((await saveDeposit(create, { cloud: true, client }))!.id).toBe(first!.id);
    const rows = await listOutbox(db);
    expect(rows.map((row) => [row.type, row.branch_id, row.summary, JSON.parse(row.payload)])).toEqual([['deposit.create', 'a', 'Deposit · Mira', create.payload]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('sends the same request id again on the shop Wi-Fi', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(saveDeposit(create, { cloud: false, client })).rejects.toThrow();
    expect(await saveDeposit(create, { cloud: false, client })).toBeNull();
    const { customerId, ...body } = create.payload;
    for (const index of [0, 1]) expect(posted(index)).toMatchObject({ path: `/treasury/customers/${customerId}/advances`, body: { ...body, requestId: create.key, businessDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } });
    expect(enqueue).not.toHaveBeenCalled();
  });
  it.each([
    ['deposit.use', { customerId: 'c', depositId: 'd', salesOrderId: 'o' }, '/treasury/deposits/d/use', { salesOrderId: 'o', requestId: create.key }],
    ['deposit.release', { customerId: 'c', depositId: 'd', salesOrderId: 'o' }, '/treasury/deposits/d/release', { salesOrderId: 'o' }],
    ['deposit.cancel', { customerId: 'c', depositId: 'd', boxId: 'b' }, '/treasury/deposits/d/cancel', { boxId: 'b', requestId: create.key }],
    ['deposit.cancel_old', { customerId: 'c', prepaidId: 'p', boxIds: { USD: 'b' } }, '/treasury/deposits/old/p/cancel', { boxIds: { USD: 'b' }, requestId: create.key }],
  ] as const)('posts %s to the PC', async (type, payload, path, body) => {
    await saveDeposit({ ...create, type, payload }, { cloud: false, client });
    expect(posted()).toEqual({ path, body });
  });
});
