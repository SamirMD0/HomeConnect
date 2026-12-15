import { describe, expect, it } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { applyRecords, type CloudRecord } from '../offline/record-store';
import { readRepairs } from './repair-store';

const record = (id: string, branchId: string, op: 'upsert' | 'delete' = 'upsert'): CloudRecord =>
  ({ entity: 'service_job', id, branchId, minRole: null, rev: '1', op, data: op === 'delete' ? null : { id, jobNumber: id } });

describe('repairs on the phone', () => {
  it('reads the selected branch jobs only, and drops an expired job', async () => {
    const db = await memoryDb();
    await applyRecords(db, 'records', [record('j1', 'branch'), record('j2', 'branch'), record('j3', 'other')]);
    await applyRecords(db, 'records', [record('j2', 'branch', 'delete')]);
    expect((await readRepairs(db, { branchId: 'branch' })).map((job) => job.id)).toEqual(['j1']);
  });
});
