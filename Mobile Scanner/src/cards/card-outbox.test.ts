import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { saveAction } from '../offline/outbox';
import { OutboxSender } from '../offline/outbox-sender';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('../offline/outbox-runtime', () => ({ enqueueCloudAction: enqueue }));
import { queuePrintRequest } from './card-actions';
import { printRequestPayload } from './card-model';

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockImplementation(async (input: { type: string }) => ({ id: 'action-1', type: input.type }));
});

describe('print request outbox', () => {
  it('queues a print_job.create with a readable summary', async () => {
    await queuePrintRequest('k1', printRequestPayload({ kind: 'PRICING_CARD', productIds: ids, copies: 2 }));
    expect(enqueue.mock.calls[0]![0]).toMatchObject({ type: 'print_job.create', submissionKey: 'k1', summary: 'Print · Price cards · 2 products × 2' });
  });
  it('sends exactly the shape the PC worker accepts, and nothing the PC decides', async () => {
    const payload = printRequestPayload({ kind: 'LABEL', productIds: [ids[0]!], copies: 3, note: 'window' });
    const db = await memoryDb();
    await saveAction(db, { owner: 'phone:u', submissionKey: 'k', type: 'print_job.create', branchId: 'b', payload: { ...payload }, summary: 'Fixture' }, { uuid: () => ids[1]! });
    const sent: unknown[] = [];
    await new OutboxSender(db, 'phone:u', async (_path, init) => {
      if (init?.method === 'POST') { sent.push(JSON.parse(String(init.body))); return { status: 'pending' }; }
      return [];
    }).sync();
    expect(sent).toEqual([{ id: ids[1], type: 'print_job.create', branchId: 'b', payload: { kind: 'LABEL', productIds: [ids[0]], copies: 3, note: 'window' }, createdAt: expect.any(String) }]);
    expect(JSON.stringify(sent)).not.toMatch(/price|template|cost|idempotency|status/i);
  });
});
