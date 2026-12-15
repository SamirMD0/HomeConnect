import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { saveAction, type ActionType } from '../offline/outbox';
import { OutboxSender } from '../offline/outbox-sender';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { queueReturn, queueReview, queueReverse } from './return-actions';
import { approvePayload, createReturnPayload, rejectReturnPayload, reversePayload, reviewedPayload, type ReturnableOrder, type ReturnRecord } from './return-model';

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const order: ReturnableOrder = { id: ids[0]!, orderNumber: 'SO-1', fulfillmentStatus: 'DELIVERED', currency: 'USD',
  items: [{ id: ids[2]!, productNameSnapshot: 'Washer', quantity: 2 }] };

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockImplementation(async (input: { type: string }) => ({ id: 'action-1', type: input.type }));
});

describe('return outbox payloads', () => {
  it('queues each action under its own type with a readable summary', async () => {
    const payload = createReturnPayload({ order, picks: { [ids[2]!]: { quantity: 1, condition: 'SELLABLE', note: '' } }, refundMethod: 'CASH_OUT', reason: 'Changed mind' });
    await queueReturn('k1', payload, 'SO-1 · $10.00');
    await queueReview('k2', rejectReturnPayload({ id: ids[1]! }, 'Used and dirty'), 'SO-1');
    await queueReview('k3', approvePayload({ id: ids[1]! }, '', ''), 'SO-1');
    await queueReview('k4', reviewedPayload(ids[1]!), 'RET-1');
    await queueReverse('k5', { salesReturnId: ids[1]!, reason: 'Wrong sale' }, 'RET-1');
    expect(enqueue.mock.calls.map(([call]) => [call.type, call.summary])).toEqual([
      ['sales_return.create', 'Return · SO-1 · $10.00'], ['sales_return.review', 'Reject return · SO-1'],
      ['sales_return.review', 'Approve return · SO-1'], ['sales_return.review', 'Mark reviewed return · RET-1'], ['sales_return.reverse', 'Reverse return · RET-1'],
    ]);
  });

  it('sends exactly the shapes the PC worker accepts', async () => {
    const reversal = reversePayload({ id: ids[1]!, cashRefund: { amount: '10.00', currency: 'USD' } } as ReturnRecord, { reason: 'Wrong sale', recovered: false, note: 'Rami holds it' });
    const cases: [ActionType, Record<string, unknown>][] = [
      ['sales_return.create', { ...createReturnPayload({ order, picks: { [ids[2]!]: { quantity: 2, condition: 'DAMAGED', note: ' scratched ' } }, refundMethod: 'STORE_CREDIT', reason: 'Faulty unit' }) }],
      ['sales_return.review', { decision: 'approve', requestId: ids[1], reason: 'Known customer', windowOverrideReason: 'Faulty from new' }],
      ['sales_return.review', { decision: 'reject', requestId: ids[1], reason: 'Used and dirty' }],
      ['sales_return.review', { decision: 'reviewed', salesReturnId: ids[1] }],
      ['sales_return.reverse', { ...reversal }],
    ];
    for (const [index, [type, payload]] of cases.entries()) {
      const db = await memoryDb();
      await saveAction(db, { owner: 'phone:u', submissionKey: String(index), type, branchId: 'b', payload, summary: 'Fixture' }, { uuid: () => ids[1]! });
      const sent: unknown[] = [];
      await new OutboxSender(db, 'phone:u', async (_path, init) => {
        if (init?.method === 'POST') { sent.push(JSON.parse(String(init.body))); return { status: 'pending' }; }
        return [];
      }).sync();
      expect(sent).toEqual([{ id: ids[1], type, branchId: 'b', payload, createdAt: expect.any(String) }]);
    }
    expect(cases[0]![1]).toMatchObject({ items: [{ conditionNote: 'scratched', stockDisposition: 'DAMAGED' }] });
    expect(JSON.stringify(cases[0])).not.toMatch(/returnDate|businessDate|treasuryBox|password|idempotency/i);
  });
});
