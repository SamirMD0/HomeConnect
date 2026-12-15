import { describe, expect, it } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { applyRecords, type CloudRecord } from '../offline/record-store';
import { readOwner } from './cheque-store';

const record = (entity: string, id: string, branchId: string | null, data: unknown): CloudRecord =>
  ({ entity, id, branchId, minRole: 'ADMIN', rev: '1', op: 'upsert', data });

async function seeded() {
  const db = await memoryDb();
  await applyRecords(db, 'records', [
    record('cheque', 'c1', 'branch', { id: 'c1', dueDate: '2027-01-12' }),
    record('cheque', 'c-other', 'other', { id: 'c-other', dueDate: '2027-01-12' }),
    record('treasury_summary', 's-old', 'branch', { updatedAt: '2027-01-10T08:00:00Z', response: { boxes: [], chequesOverdue: [] } }),
    record('treasury_summary', 's-new', 'branch', { updatedAt: '2027-01-10T11:00:00Z', response: { boxes: [], chequesOverdue: [{ id: 'c1' }] } }),
    record('treasury_summary', 's-other', 'other', { updatedAt: '2027-01-10T10:00:00Z', response: { boxes: [{ id: 'x' }] } }),
    record('owner_today', 'today', 'branch', { updatedAt: '2027-01-10T11:00:00Z', response: { netSales: '500.00', netProfit: '120.00' } }),
  ]);
  return db;
}

describe('owner data on the phone', () => {
  it('reads the branch cheques, the newest figures and every branch summary for an admin', async () => {
    const owner = await readOwner(await seeded(), { branchId: 'branch', role: 'ADMIN' });
    expect(owner.cheques.map((row) => row.id)).toEqual(['c1']);
    expect(owner.summary).toMatchObject({ updatedAt: '2027-01-10T11:00:00Z', response: { chequesOverdue: [{ id: 'c1' }] } });
    expect(owner.today?.response).toMatchObject({ netProfit: '120.00' });
    expect(owner.branches.map((row) => [row.branchId, row.summary.updatedAt]).sort()).toEqual([
      ['branch', '2027-01-10T11:00:00Z'], ['other', '2027-01-10T10:00:00Z'],
    ]);
  });
  it('never reads cheques, profit or cash holders on a staff phone', async () => {
    for (const role of ['EMPLOYEE', 'MANAGER']) {
      expect(await readOwner(await seeded(), { branchId: 'branch', role })).toEqual({ cheques: [], summary: null, today: null, branches: [] });
    }
  });
});
