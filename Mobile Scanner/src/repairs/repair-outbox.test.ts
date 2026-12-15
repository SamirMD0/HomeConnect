import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { saveAction, type ActionType } from '../offline/outbox';
import { OutboxSender } from '../offline/outbox-sender';
import { buildCreateJobPayload, emptyJobForm, jobPhotoPayload } from './repair-model';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { PartialQueueError } from '../funds/funds-actions';
import { queueHandBack, queueJobPhotos, queueJobStatus, queueNewJob, queueWarrantyLookup } from './repair-actions';

const files = { copy: async () => ({ path: 'document', size: 5 }), read: async () => new Blob(['photo']), remove: async () => {} };
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const create = buildCreateJobPayload({ ...emptyJobForm(), customerId: ids[2]!, customerName: 'Rami', deviceName: 'Fridge', issue: 'No cooling' });

beforeEach(() => {
  enqueue.mockReset();
  let next = 0;
  enqueue.mockImplementation(async (input: { type: string }) => ({ id: `action-${++next}`, type: input.type }));
});

describe('repair outbox payloads', () => {
  it('sends exactly the shapes the PC worker accepts, the photo declared on the follow-up', async () => {
    const cases: [ActionType, Record<string, unknown>, boolean][] = [
      ['service_job.create', { customerId: ids[2], manualProductName: 'Fridge', issueDescription: 'No cooling', requestType: 'WORKSHOP_DROP_OFF' }, false],
      ['service_job.photo', { jobActionId: ids[0], stage: 'intake' }, true],
      ['service_job.photo', { serviceJobId: ids[2], stage: 'delivery' }, true],
      ['service_job.status', { serviceJobId: ids[2], fromStatus: 'RECEIVED', status: 'INSPECTION_PENDING' }, false],
      ['warranty.lookup', { productId: ids[2], customerId: ids[2] }, false],
    ];
    const actual = [create, jobPhotoPayload({ jobActionId: ids[0]! }, 'intake'), jobPhotoPayload({ serviceJobId: ids[2]! }, 'delivery'),
      cases[3]![1], cases[4]![1]];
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
  it('refuses a repair photo follow-up without its photo', async () => {
    await expect(saveAction(await memoryDb(), { owner: 'o', submissionKey: 'k', type: 'service_job.photo', branchId: 'b', payload: { serviceJobId: ids[0], stage: 'intake' }, summary: 's' },
      { uuid: () => ids[1]!, files })).rejects.toThrow(/repair photo is required/);
  });
});

describe('queueing repair actions', () => {
  it('queues the job, then each intake photo naming its action id', async () => {
    const rows = await queueNewJob('key', create, 'Rami · Fridge', ['file://1.jpg', 'file://2.jpg']);
    expect(rows.map((row) => row.id)).toEqual(['action-1', 'action-2', 'action-3']);
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.submissionKey, input.payload, input.photo])).toEqual([
      ['service_job.create', 'key', create, undefined],
      ['service_job.photo', 'key:intake:0', { jobActionId: 'action-1', stage: 'intake' }, { uri: 'file://1.jpg', mime: 'image/jpeg' }],
      ['service_job.photo', 'key:intake:1', { jobActionId: 'action-1', stage: 'intake' }, { uri: 'file://2.jpg', mime: 'image/jpeg' }],
    ]);
  });
  it('photographs a job the PC already has by its id', async () => {
    await queueJobPhotos('k2', 'job-1', 'delivery', ['file://d.jpg'], 'SJ-1');
    expect(enqueue.mock.calls[0]![0]).toMatchObject({ type: 'service_job.photo', submissionKey: 'k2:delivery:0', payload: { serviceJobId: 'job-1', stage: 'delivery' } });
  });
  it('keeps what was queued when a later photo fails', async () => {
    enqueue.mockImplementationOnce(async () => ({ id: 'job' })).mockImplementationOnce(async () => { throw new Error('Disk full'); });
    const failure = await queueNewJob('key', create, 'Rami', ['file://1.jpg']).catch((error) => error);
    expect(failure).toBeInstanceOf(PartialQueueError);
    expect(failure.rows.map((row: { id: string }) => row.id)).toEqual(['job']);
    expect(failure.message).toMatch(/Photo 1 was not saved: Disk full/);
  });
  it('hands back with the move first, then each handed-back photo on the job', async () => {
    const move = { serviceJobId: 'job-1', fromStatus: 'READY_FOR_PICKUP' as const, status: 'DELIVERED_TO_CUSTOMER' as const };
    const rows = await queueHandBack('hb', move, 'SJ-1', ['file://d1.jpg', 'file://d2.jpg']);
    expect(rows.map((row) => row.id)).toEqual(['action-1', 'action-2', 'action-3']);
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.submissionKey, input.payload])).toEqual([
      ['service_job.status', 'hb', move],
      ['service_job.photo', 'hb:delivery:0', { serviceJobId: 'job-1', stage: 'delivery' }],
      ['service_job.photo', 'hb:delivery:1', { serviceJobId: 'job-1', stage: 'delivery' }],
    ]);
    enqueue.mockReset();
    enqueue.mockImplementationOnce(async () => ({ id: 'moved' })).mockImplementationOnce(async () => { throw new Error('Disk full'); });
    const failure = await queueHandBack('hb2', move, 'SJ-1', ['file://d1.jpg']).catch((error) => error);
    expect([failure instanceof PartialQueueError, failure.rows.map((row: { id: string }) => row.id)]).toEqual([true, ['moved']]);
  });
  it('queues a move and a warranty check as single actions', async () => {
    await queueJobStatus('s', { serviceJobId: 'j', fromStatus: 'RECEIVED', status: 'READY_FOR_PICKUP' }, 'SJ-1');
    await queueWarrantyLookup('w', { serialNumber: 'SN' }, 'SN');
    expect(enqueue.mock.calls.map(([input]) => [input.type, input.summary])).toEqual([
      ['service_job.status', 'Ready for pickup · SJ-1'], ['warranty.lookup', 'Warranty check · SN'],
    ]);
  });
});
