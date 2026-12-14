import { describe, expect, it, vi } from 'vitest';
import { RelayStore } from './store';
import type { RelayClient } from './client';
import { recordsInput } from './inputs';

const own = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const rows = [
  { entity: 'treasury_voucher', entityId: 'v-own', userId: own, op: 'upsert', data: { amount: '50.00' } },
  { entity: 'treasury_voucher', entityId: 'v-other', userId: other, op: 'upsert', data: { amount: '70.00' } },
  { entity: 'my_cash', entityId: 'cash-other', userId: other, op: 'delete', data: null },
  { entity: 'treasury_box', entityId: 'box', userId: null, op: 'upsert', data: { name: 'Main cash' } },
].map((row, index) => ({ ...row, branchId: 'a', previousBranchIds: [], rev: BigInt(index + 1), minRole: null }));

function store() {
  const findMany = vi.fn(async (_query: { where: unknown }) => rows);
  const queryRaw = vi.fn(async (..._args: unknown[]) => rows.map(row => ({ rev: row.rev, size: 100 })));
  const tx = { relayWorker: { findUniqueOrThrow: async () => ({ prunedThroughRev: 0n }) }, $queryRaw: queryRaw, relayRecord: { findMany } };
  return { findMany, queryRaw, store: new RelayStore({ $transaction: async (work: any) => work(tx) } as unknown as RelayClient) };
}

describe('user-scoped relay records', () => {
  it.each(['EMPLOYEE', 'ADMIN'])("never gives a %s phone another user's records, not even a tombstone", async role => {
    const { store: relay } = store();
    const page = await relay.readRecords(['a'], '0', 500, { role, userId: own });
    expect(page.records.map(record => record.id)).toEqual(['v-own', 'box']);
    expect(JSON.stringify(page)).not.toContain('70.00');
    expect(page.records[0]).not.toHaveProperty('userId');
  });

  it('asks the database only for shared records and the reader\'s own', async () => {
    const { store: relay, queryRaw, findMany } = store();
    await relay.readRecords(['a'], '0', 500, { role: 'ADMIN', userId: own });
    const [sql, ...values] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('user_id IS NULL OR user_id = ');
    expect(values).toContain(own);
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: { AND: [{ OR: [{ userId: null }, { userId: own }] }] } });
  });

  it('gives a reader without a user no user records at all', async () => {
    const { store: relay, findMany } = store();
    const page = await relay.readRecords(['a'], '0', 500, { role: 'ADMIN' });
    expect(page.records.map(record => record.id)).toEqual(['box']);
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: { AND: [{ OR: [{ userId: null }] }] } });
  });

  it('refuses a user record upsert that lost its owner (fails closed)', () => {
    const voucher = { entity: 'treasury_voucher', id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', branchId: null, op: 'upsert', data: {} };
    expect(recordsInput.safeParse({ pcSeq: '1', records: [voucher] }).success).toBe(false);
    expect(recordsInput.safeParse({ pcSeq: '1', records: [{ ...voucher, entity: 'my_cash' }] }).success).toBe(false);
    expect(recordsInput.parse({ pcSeq: '1', records: [{ ...voucher, userId: own.toUpperCase() }] }).records[0].userId).toBe(own);
    expect(recordsInput.safeParse({ pcSeq: '1', records: [{ ...voucher, op: 'delete', data: undefined }] }).success).toBe(true);
  });

  it('stores the owner with a record and keeps it on an ownerless tombstone', async () => {
    const upsert = vi.fn();
    const tx = { $executeRaw: vi.fn(), relayWorker: { findUniqueOrThrow: async () => ({ snapshotId: null, lastPcSeq: '0' }), update: vi.fn() }, relayRecord: { upsert } };
    const relay = new RelayStore({ $transaction: async (work: any) => work(tx) } as unknown as RelayClient);
    await relay.writeRecords({ pcSeq: '2', records: [
      { entity: 'treasury_voucher', id: 'v1', branchId: 'a', op: 'upsert', data: {}, userId: own },
      { entity: 'treasury_voucher', id: 'v1', branchId: 'a', op: 'delete' },
    ] });
    expect(upsert.mock.calls[0][0]).toMatchObject({ create: { userId: own }, update: { userId: own } });
    expect(upsert.mock.calls[1][0].update).not.toHaveProperty('userId');
  });

  it('keeps the owner on an expiry delete, even for a voucher it never held', async () => {
    const upsert = vi.fn();
    const tx = { $executeRaw: vi.fn(), relayWorker: { findUniqueOrThrow: async () => ({ snapshotId: null, lastPcSeq: '0' }), update: vi.fn() }, relayRecord: { upsert } };
    const relay = new RelayStore({ $transaction: async (work: any) => work(tx) } as unknown as RelayClient);
    const expiry = { entity: 'treasury_voucher', id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', branchId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', minRole: null, userId: other, op: 'delete' };
    const input = recordsInput.parse({ pcSeq: '3', records: [expiry] });
    await relay.writeRecords(input);
    expect(upsert.mock.calls[0][0]).toMatchObject({ create: { userId: other, op: 'delete' }, update: { userId: other } });
  });
});

