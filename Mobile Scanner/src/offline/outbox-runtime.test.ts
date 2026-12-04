import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from './testing/memory-db';
import type { LocalDb } from './local-db';
import { listOutbox } from './outbox';
import { applyRecords } from './record-store';
import type { CloudPairing } from './cloud-pairing';
const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  sync: vi.fn(),
  uuid: vi.fn(() => 'stable-action'),
}));
vi.mock('./expo-db', () => ({ openLocalDb: mocks.open }));
vi.mock('./sync-status', () => ({ requestCloudSync: mocks.sync }));
vi.mock('expo-crypto', () => ({ randomUUID: mocks.uuid }));
import {
  configureOutbox,
  enqueueCloudAction,
  enqueueCloudReport,
  waitForOutboxSaves,
} from './outbox-runtime';
import { setSelectedBranch } from '../branches/branch-selection';
const pairing: CloudPairing = {
  v: 1,
  deviceId: 'device',
  userId: 'user',
  userName: 'Rami',
  role: 'ADMIN',
  relay: 'https://relay.example',
  token: 'secret',
  branchIds: ['branch'],
};
afterEach(async () => {
  configureOutbox(null);
  await waitForOutboxSaves();
  vi.clearAllMocks();
});
describe('screen Save integration', () => {
  it.each([
    ['stock_movement.create', { productId: 'legacy', quantity: 1 }],
    ['stock_receiving.create', { items: [{ productId: 'legacy', quantity: 1 }] }],
    ['supplier_purchase.create', { receiveStock: true, lines: [{ kind: 'EXISTING_PRODUCT', productId: 'legacy', quantity: 1 }] }],
  ] as const)('requires branch data only when saving %s, then saves after sync', async (type, payload) => {
    const db = await memoryDb(); mocks.open.mockResolvedValue(db); configureOutbox(pairing);
    const input = { type, payload, branchId: 'branch', submissionKey: 'stock', summary: 'Stock' };
    await expect(enqueueCloudAction(input)).rejects.toThrow('Sync stock data');
    expect(await listOutbox(db)).toEqual([]);
    await applyRecords(db, 'records', [{ entity: 'product', id: 'legacy', branchId: null, op: 'upsert', rev: '1', data: { id: 'legacy', stockQuantity: 14, branchQuantities: [{ branchId: 'branch', quantity: 1 }] } }]);
    await enqueueCloudAction(input);
    expect(await listOutbox(db)).toHaveLength(1);
  });
  it('legacy phone data allows sales but refuses new stock changes until branch stock syncs', async () => {
    const db = await memoryDb(); mocks.open.mockResolvedValue(db); configureOutbox(pairing);
    const base = { branchId: 'branch', submissionKey: 'stock', summary: 'Stock', payload: { productId: 'legacy', movementType: 'MANUAL_ADD', quantity: 1 } };
    await expect(enqueueCloudAction({ ...base, type: 'stock_movement.create' })).rejects.toThrow('Sync stock data');
    expect(await listOutbox(db)).toEqual([]);
    await enqueueCloudAction({ ...base, submissionKey: 'sale', type: 'sales_order.create' });
    expect(await listOutbox(db)).toHaveLength(1);
  });
  it('queues report.request once through the durable outbox even across screen reopens', async () => {
    const db = await memoryDb();
    mocks.open.mockResolvedValue(db);
    configureOutbox(pairing);
    setSelectedBranch('branch');
    mocks.sync.mockResolvedValue(undefined);
    const first = await enqueueCloudReport('sales-summary', { period: 'lastMonth' }),
      second = await enqueueCloudReport('sales-summary', { period: 'lastMonth' });
    expect(first.id).toBe(second.id);
    expect(JSON.parse(first.payload)).toEqual({
      reportId: 'sales-summary',
      filters: { period: 'lastMonth' },
    });
    expect(await listOutbox(db)).toHaveLength(1);
    setSelectedBranch(null);
  });
  it('commits to SQLite before requesting any network work, without waiting for the relay', async () => {
    const db = await memoryDb();
    mocks.open.mockResolvedValue(db);
    configureOutbox(pairing);
    let durable: Promise<unknown> | undefined;
    mocks.sync.mockImplementation(() => {
      durable = listOutbox(db);
      return new Promise(() => {});
    });
    const saved = await enqueueCloudAction({
      type: 'sales_order.create',
      submissionKey: 'draft',
      branchId: 'branch',
      payload: { items: [] },
      summary: 'Order · Rami',
    });
    expect(saved.id).toBe('stable-action');
    expect(await durable).toEqual([saved]);
    expect(mocks.sync).toHaveBeenCalledOnce();
    const recovered = await enqueueCloudAction({
      type: 'sales_order.create',
      submissionKey: 'draft',
      branchId: 'branch',
      payload: { items: [] },
      summary: 'Order · Rami',
    });
    expect(recovered.id).toBe(saved.id);
    expect(mocks.uuid).toHaveBeenCalledOnce();
  });
  it('a pairing change cancels a waiting Save and never enqueues it for the next user', async () => {
    let release!: (db: LocalDb) => void;
    const gate = new Promise<LocalDb>((resolve) => {
      release = resolve;
    });
    mocks.open.mockReturnValue(gate);
    configureOutbox(pairing);
    const saving = enqueueCloudAction({
      type: 'sales_order.create',
      submissionKey: 'draft',
      branchId: 'branch',
      payload: {},
      summary: 'Old user',
    });
    await Promise.resolve();
    configureOutbox({ ...pairing, userId: 'new-user' });
    const db = await memoryDb();
    release(db);
    await expect(saving).rejects.toThrow('pairing changed');
    expect(await listOutbox(db)).toEqual([]);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});
