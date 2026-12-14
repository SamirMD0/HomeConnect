import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { saveAction, type ActionType } from '../offline/outbox';
import { OutboxSender } from '../offline/outbox-sender';
import { buildExpensePayload, buildHandoverPayloads, confirmPayload, expensePhotoPayload, rejectPayload } from './funds-model';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { PartialQueueError, queueExpense, queueHandoverDecision, queueHandovers } from './funds-actions';

const files = { copy: async () => ({ path: 'document', size: 5 }), read: async () => new Blob(['photo']), remove: async () => {} };
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const boxes = [
  { id: 'me', branchId: 'b', name: 'Me', currency: 'USD' as const, kind: 'CUSTODY', ownerUserId: 'u', isActive: true, keepers: [] },
  { id: 'main', branchId: 'b', name: 'Main', currency: 'USD' as const, kind: 'BRANCH_CASH', ownerUserId: null, isActive: true, keepers: [] },
];
const categories = [{ id: 'rent', nameEn: 'Rent', nameAr: 'إيجار', kind: 'EXPENSE', isActive: true }];

beforeEach(() => {
  enqueue.mockReset();
  let next = 0;
  enqueue.mockImplementation(async (input: { type: string }) => ({ id: `action-${++next}`, type: input.type }));
});

describe('funds box outbox payloads', () => {
  it('sends exactly the shapes the PC worker accepts, the photo declared on the follow-up', async () => {
    const handover = buildHandoverPayloads({ amounts: { USD: '25' }, toBoxIds: { USD: 'main' }, note: '' }, { boxes, branchId: 'b', userId: 'u' })[0]!.payload;
    const expense = buildExpensePayload({ categoryId: 'rent', amount: '12.5', currency: 'USD', note: 'Water', payee: '' }, { boxes, categories, branchId: 'b', userId: 'u' });
    const cases: [ActionType, Record<string, unknown>, boolean][] = [
      ['treasury_handover.create', { fromBoxId: 'me', toBoxId: 'main', amount: '25' }, false],
      ['treasury_handover.confirm', { voucherId: 'v' }, false],
      ['treasury_handover.reject', { voucherId: 'v', reason: 'Short' }, false],
      ['expense.create', { categoryId: 'rent', boxId: 'me', amount: '12.5', currency: 'USD', note: 'Water' }, false],
      ['expense.photo', { expenseActionId: ids[0] }, true],
    ];
    const actual = [handover, confirmPayload('v'), rejectPayload('v', 'Short'), expense, expensePhotoPayload(ids[0]!)];
    for (const [index, [type, payload, photo]] of cases.entries()) {
      const db = await memoryDb();
      await saveAction(db, { owner: 'phone:u', submissionKey: String(index), type, branchId: 'b', payload: { ...actual[index] }, summary: 'Fixture',
        ...(photo ? { photo: { uri: 'cache', mime: 'image/jpeg' } } : {}) }, { uuid: () => ids[1]!, files });
      const sent: unknown[] = [];
      await new OutboxSender(db, 'phone:u', async (_path, init) => {
        if (init?.method === 'POST') { sent.push(JSON.parse(String(init.body))); return { status: photo ? 'awaiting_photo' : 'pending' }; }
        if (init?.method === 'PUT') return { id: ids[1], size: 5 };
        return [];
      }, { files }).sync();
      // No idempotencyKey in the payload: the worker uses the action id as the PC request id.
      expect(sent).toEqual([{ id: ids[1], type, branchId: 'b', payload, createdAt: expect.any(String), ...(photo ? { photo: { mime: 'image/jpeg', size: 5 } } : {}) }]);
    }
  });

  it('refuses a receipt follow-up without its photo', async () => {
    await expect(saveAction(await memoryDb(), { owner: 'o', submissionKey: 'k', type: 'expense.photo', branchId: 'b', payload: { expenseActionId: ids[0] }, summary: 's' },
      { uuid: () => ids[1]!, files })).rejects.toThrow(/receipt photo is required/);
  });
});

describe('queueing funds box actions', () => {
  it('queues the receipt photo after its expense, naming the expense action', async () => {
    const result = await queueExpense('key', { categoryId: 'rent', boxId: 'me', amount: '5', currency: 'USD', note: 'n' }, 'Rent', 'file://receipt.jpg');
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.submissionKey, input.payload])).toEqual([
      ['expense.create', 'key', { categoryId: 'rent', boxId: 'me', amount: '5', currency: 'USD', note: 'n' }],
      ['expense.photo', 'key:photo', { expenseActionId: result.expense.id }],
    ]);
    expect(enqueue.mock.calls[1]![0].photo).toEqual({ uri: 'file://receipt.jpg', mime: 'image/jpeg' });
    enqueue.mockClear();
    expect((await queueExpense('k2', { categoryId: 'rent', boxId: 'me', amount: '5', currency: 'USD', note: 'n' }, 'Rent')).photo).toBeNull();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('queues one handover per currency with its own submission key, and decisions', async () => {
    await queueHandovers('sub', [
      { currency: 'USD', payload: { fromBoxId: 'a', toBoxId: 'b', amount: '1' } },
      { currency: 'LBP', payload: { fromBoxId: 'c', toBoxId: 'd', amount: '9000' } },
    ], { USD: 'Main', LBP: 'Main LBP' });
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.submissionKey])).toEqual([
      ['treasury_handover.create', 'sub:USD'], ['treasury_handover.create', 'sub:LBP'],
    ]);
    enqueue.mockClear();
    await queueHandoverDecision('d1', 'v', { confirm: true }, 'TV-1');
    await queueHandoverDecision('d2', 'v', { reject: ' Short ' }, 'TV-1');
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.payload])).toEqual([
      ['treasury_handover.confirm', { voucherId: 'v' }], ['treasury_handover.reject', { voucherId: 'v', reason: 'Short' }],
    ]);
  });
});

describe('a save that fails part way', () => {
  it('reports the handovers already queued when a later currency fails', async () => {
    enqueue.mockResolvedValueOnce({ id: 'usd-row' }).mockRejectedValueOnce(new Error('Disk full'));
    const failure = await queueHandovers('sub', [
      { currency: 'USD', payload: { fromBoxId: 'me', toBoxId: 'main', amount: '25' } },
      { currency: 'LBP', payload: { fromBoxId: 'me-lbp', toBoxId: 'main-lbp', amount: '900000' } },
    ], {}).catch((error) => error);
    expect(failure).toBeInstanceOf(PartialQueueError);
    expect(failure.rows.map((row: { id: string }) => row.id)).toEqual(['usd-row']);
    expect(failure.message).toMatch(/LBP handover was not saved: Disk full/);
  });

  it('keeps the first failure as is when nothing was queued', async () => {
    enqueue.mockRejectedValueOnce(new Error('Disk full'));
    const failure = await queueHandovers('sub', [{ currency: 'USD', payload: { fromBoxId: 'me', toBoxId: 'main', amount: '25' } }], {}).catch((error) => error);
    expect(failure).not.toBeInstanceOf(PartialQueueError);
  });

  it('reports the queued expense when its photo could not be saved', async () => {
    enqueue.mockResolvedValueOnce({ id: 'expense-row' }).mockRejectedValueOnce(new Error('No space for the photo'));
    const failure = await queueExpense('key', { categoryId: 'rent', boxId: 'me', amount: '5', currency: 'USD', note: 'n' }, 'Rent', 'file://receipt.jpg').catch((error) => error);
    expect(failure).toBeInstanceOf(PartialQueueError);
    expect(failure.rows.map((row: { id: string }) => row.id)).toEqual(['expense-row']);
    expect(failure.message).toMatch(/expense is queued, but its receipt photo was not saved/);
  });
});
