import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { saveAction, type ActionType } from '../offline/outbox';
import { OutboxSender } from '../offline/outbox-sender';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { PartialQueueError } from '../funds/funds-actions';
import { queueReceive, queueTransfer } from './transfer-actions';
import { queueNewProduct, queuePricing, queueProductPhoto, queueProductUpdate } from '../products/product-actions';

const files = { copy: async () => ({ path: 'document', size: 5 }), read: async () => new Blob(['photo']), remove: async () => {} };
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const create = { fromBranchId: ids[0]!, toBranchId: ids[1]!, items: [{ productId: ids[2]!, quantity: 3 }] };

beforeEach(() => {
  enqueue.mockReset();
  let next = 0;
  enqueue.mockImplementation(async (input: { type: string }) => ({ id: `action-${++next}`, type: input.type }));
});

describe('transfer and product outbox payloads', () => {
  it('sends exactly the shapes the PC worker accepts, the photo declared on the follow-up', async () => {
    const cases: [ActionType, Record<string, unknown>, boolean][] = [
      ['stock_transfer.create', create, false],
      ['stock_transfer.send', { transferActionId: ids[0] }, false],
      ['stock_transfer.receive', { transferId: ids[0], items: [{ lineId: ids[2], receivedQuantity: 3, shortQuantity: 0 }] }, false],
      ['stock_transfer.cancel', { transferId: ids[0], fromStatus: 'DRAFT', reason: 'wrong' }, false],
      ['product.create', { name: 'Kettle', model: 'K-1', barcode: '123456' }, false],
      ['product.update', { productId: ids[2], price: '30' }, false],
      ['product.pricing', { productId: ids[2], costPrice: '18', reason: 'new price' }, false],
      ['product.image', { productActionId: ids[0] }, true],
    ];
    for (const [index, [type, payload, photo]] of cases.entries()) {
      const db = await memoryDb();
      await saveAction(db, { owner: 'phone:u', submissionKey: String(index), type, branchId: 'b', payload: { ...payload }, summary: 'Fixture',
        ...(photo ? { photo: { uri: 'cache', mime: 'image/jpeg' } } : {}) }, { uuid: () => ids[1]!, files });
      const sent: unknown[] = [];
      await new OutboxSender(db, 'phone:u', async (_path, init) => {
        if (init?.method === 'POST') { sent.push(JSON.parse(String(init.body))); return { status: photo ? 'awaiting_photo' : 'pending' }; }
        if (init?.method === 'PUT') return { id: ids[1], size: 5 };
        return [];
      }, { files }).sync();
      expect(sent).toEqual([{ id: ids[1], type, branchId: 'b', payload, createdAt: expect.any(String), ...(photo ? { photo: { mime: 'image/jpeg', size: 5 } } : {}) }]);
    }
  });

  it('refuses a product photo without its photo', async () => {
    await expect(saveAction(await memoryDb(), { owner: 'o', submissionKey: 'k', type: 'product.image', branchId: 'b', payload: { productId: ids[0] }, summary: 's' },
      { uuid: () => ids[1]!, files })).rejects.toThrow(/product photo is required/);
  });
});

describe('queueing transfers', () => {
  it('queues the draft at its source branch, then the send naming it', async () => {
    const rows = await queueTransfer('key', create, 'Main → Barja', true);
    expect(rows.map((row) => row.id)).toEqual(['action-1', 'action-2']);
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.submissionKey, input.payload, input.branchId])).toEqual([
      ['stock_transfer.create', 'key', create, ids[0]],
      ['stock_transfer.send', 'key:send', { transferActionId: 'action-1' }, ids[0]],
    ]);
    enqueue.mockClear();
    await queueTransfer('draft', create, 'x', false);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('says the draft was saved when the send could not be', async () => {
    enqueue.mockImplementationOnce(async () => ({ id: 'created' })).mockImplementationOnce(async () => { throw new Error('Disk full'); });
    const failure = await queueTransfer('key', create, 'x', true).catch((error) => error);
    expect(failure).toBeInstanceOf(PartialQueueError);
    expect(failure.message).toMatch(/Saved as a draft, but not sent: Disk full/);
    expect(failure.rows.map((row: { id: string }) => row.id)).toEqual(['created']);
  });

  it('receives as one action', async () => {
    await queueReceive('r', { transferId: 't', items: [] }, 'TR-1');
    expect(enqueue.mock.calls[0]![0]).toMatchObject({ type: 'stock_transfer.receive', submissionKey: 'r', summary: 'Receive transfer · TR-1' });
  });
});

describe('queueing products', () => {
  it('queues the product, then its photo naming the create', async () => {
    await queueNewProduct('key', { name: 'Kettle', model: 'K-1' }, 'file://p.jpg');
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.submissionKey, input.payload, input.photo])).toEqual([
      ['product.create', 'key', { name: 'Kettle', model: 'K-1' }, undefined],
      ['product.image', 'key:photo', { productActionId: 'action-1' }, { uri: 'file://p.jpg', mime: 'image/jpeg' }],
    ]);
  });

  it('keeps the product when its photo cannot be saved', async () => {
    enqueue.mockImplementationOnce(async () => ({ id: 'created' })).mockImplementationOnce(async () => { throw new Error('Disk full'); });
    const failure = await queueNewProduct('key', { name: 'K', model: 'M' }, 'file://p.jpg').catch((error) => error);
    expect(failure.rows.map((row: { id: string }) => row.id)).toEqual(['created']);
  });

  it('queues each edit as its own action on the product', async () => {
    await queueProductUpdate('u', { productId: 'p', price: '3' }, 'Kettle');
    await queuePricing('c', { productId: 'p', costPrice: '2', reason: 'new price' }, 'Kettle');
    await queueProductPhoto('i', 'p', 'Kettle', 'file://p.jpg');
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.payload])).toEqual([
      ['product.update', { productId: 'p', price: '3' }],
      ['product.pricing', { productId: 'p', costPrice: '2', reason: 'new price' }],
      ['product.image', { productId: 'p' }],
    ]);
  });
});
