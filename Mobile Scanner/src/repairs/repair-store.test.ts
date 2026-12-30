import { describe, expect, it } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { applyRecords, type CloudRecord } from '../offline/record-store';
import { readJobSuppliers, readRepairers, readRepairs } from './repair-store';

const record = (id: string, branchId: string, op: 'upsert' | 'delete' = 'upsert'): CloudRecord =>
  ({ entity: 'service_job', id, branchId, minRole: null, rev: '1', op, data: op === 'delete' ? null : { id, jobNumber: id } });

describe('repairs on the phone', () => {
  it('reads the selected branch jobs only, and drops an expired job', async () => {
    const db = await memoryDb();
    await applyRecords(db, 'records', [record('j1', 'branch'), record('j2', 'branch'), record('j3', 'other')]);
    await applyRecords(db, 'records', [record('j2', 'branch', 'delete')]);
    expect((await readRepairs(db, { branchId: 'branch' })).map((job) => job.id)).toEqual(['j1']);
  });
  it('lists the admins by name, and only active suppliers of the job\'s branch that match', async () => {
    const db = await memoryDb();
    const row = (entity: string, id: string, branchId: string | null, data: object): CloudRecord => ({ entity, id, branchId, minRole: null, rev: '1', op: 'upsert', data: { id, ...data } });
    const supplier = (id: string, name: string, over = {}, branch = 'branch') => row('supplier', id, branch, { name, companyName: null, phone: '70100200', isActive: true, ...over });
    await applyRecords(db, 'records', [
      row('repairer', 'a2', null, { fullName: 'Ziad' }), row('repairer', 'a1', null, { fullName: 'Ali' }),
      supplier('s2', 'samsung', { companyName: '100% Cool' }), supplier('s1', 'LG Lebanon'), supplier('s3', 'Closed', { isActive: false }), supplier('s4', 'Other', {}, 'other')]);
    expect((await readRepairers(db)).map((admin) => admin.fullName)).toEqual(['Ali', 'Ziad']);
    const names = async (search: string) => (await readJobSuppliers(db, { branchId: 'branch', search })).map((one) => one.name);
    expect(await names('')).toEqual(['LG Lebanon', 'samsung']);
    expect(await names('SAM')).toEqual(['samsung']);
    expect(await names('0% c')).toEqual(['samsung']);
    expect(await names('_')).toEqual([]);
    expect(await names('70100')).toHaveLength(2);
  });
});
