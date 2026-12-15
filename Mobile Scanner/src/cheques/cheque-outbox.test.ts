import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { saveAction, type ActionType } from '../offline/outbox';
import { OutboxSender } from '../offline/outbox-sender';
import { buildChequeReceivePayload, chequeDecisionPayload, chequePhotoPayload } from './cheque-model';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { PartialQueueError } from '../funds/funds-actions';
import { queueChequeDecision, queueChequeReceive } from './cheque-actions';

const files = { copy: async () => ({ path: 'document', size: 5 }), read: async () => new Blob(['photo']), remove: async () => {} };
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const receive = buildChequeReceivePayload(
  { bankName: 'Bank', number: '77', dueDate: '2027-01-14', amount: '300', currency: 'USD', drawer: '', target: { target: 'ADVANCE' }, note: '' },
  { customerId: 'cust', customerName: 'Rami', today: '2027-01-10' },
);

beforeEach(() => {
  enqueue.mockReset();
  let next = 0;
  enqueue.mockImplementation(async (input: { type: string }) => ({ id: `action-${++next}`, type: input.type }));
});

describe('cheque outbox payloads', () => {
  it('sends exactly the shapes the PC worker accepts, the photo declared on the follow-up', async () => {
    const cases: [ActionType, Record<string, unknown>, boolean][] = [
      ['cheque.receive', { target: 'ADVANCE', customerId: 'cust', amount: '300', currency: 'USD',
        cheque: { number: '77', bankName: 'Bank', partyName: 'Rami', issueDate: '2027-01-10', dueDate: '2027-01-14' } }, false],
      ['cheque.photo', { chequeActionId: ids[0], side: 'front' }, true],
      ['cheque.deposit', { chequeId: 'c', bankBoxId: 'bank' }, false],
      ['cheque.clear', { chequeId: 'c' }, false],
      ['cheque.bounce', { chequeId: 'c', reason: 'No funds' }, false],
    ];
    const actual = [receive, chequePhotoPayload(ids[0]!, 'front'), chequeDecisionPayload('deposit', 'c', { bankBoxId: 'bank' }).payload,
      chequeDecisionPayload('clear', 'c', {}).payload, chequeDecisionPayload('bounce', 'c', { reason: 'No funds' }).payload];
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
      expect(sent).toEqual([{ id: ids[1], type, branchId: 'b', payload, createdAt: expect.any(String), ...(photo ? { photo: { mime: 'image/jpeg', size: 5 } } : {}) }]);
    }
  });

  it('refuses a cheque photo follow-up without its photo', async () => {
    await expect(saveAction(await memoryDb(), { owner: 'o', submissionKey: 'k', type: 'cheque.photo', branchId: 'b', payload: { chequeActionId: ids[0], side: 'back' }, summary: 's' },
      { uuid: () => ids[1]!, files })).rejects.toThrow(/cheque photo is required/);
  });
});

describe('queueing cheque actions', () => {
  it('queues the cheque, then front and back photos naming its action id', async () => {
    const rows = await queueChequeReceive('key', receive, 'Rami', { front: 'file://front.jpg', back: 'file://back.jpg' });
    expect(rows.map((row) => row.id)).toEqual(['action-1', 'action-2', 'action-3']);
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.submissionKey, input.payload, input.photo])).toEqual([
      ['cheque.receive', 'key', receive, undefined],
      ['cheque.photo', 'key:front', { chequeActionId: 'action-1', side: 'front' }, { uri: 'file://front.jpg', mime: 'image/jpeg' }],
      ['cheque.photo', 'key:back', { chequeActionId: 'action-1', side: 'back' }, { uri: 'file://back.jpg', mime: 'image/jpeg' }],
    ]);
  });
  it('skips a side with no photo', async () => {
    await queueChequeReceive('key', receive, 'Rami', { back: 'file://back.jpg' });
    expect(enqueue.mock.calls.map(([input]) => input.submissionKey)).toEqual(['key', 'key:back']);
  });
  it('says the cheque is queued when a photo fails to save', async () => {
    enqueue.mockImplementationOnce(async () => ({ id: 'action-1' })).mockRejectedValueOnce(new Error('Disk full'));
    const failure = await queueChequeReceive('key', receive, 'Rami', { front: 'file://front.jpg' }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PartialQueueError);
    expect((failure as Error).message).toMatch(/cheque is queued, but its front photo was not saved: Disk full/);
  });
  it('queues an admin decision with its label', async () => {
    await queueChequeDecision('k', chequeDecisionPayload('bounce', 'c', { reason: 'No funds' }), 'Bank 77');
    expect(enqueue).toHaveBeenCalledWith({ type: 'cheque.bounce', submissionKey: 'k', payload: { chequeId: 'c', reason: 'No funds' }, summary: 'Bounce cheque · Bank 77' });
  });
});
