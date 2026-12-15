import { describe, expect, it } from 'vitest';
import { applyRecords, type CloudRecord } from '../offline/record-store';
import { memoryDb } from '../offline/testing/memory-db';
import { mayAddProducts, readPcRole } from './product-access';

const figure = (id: string, data: object): CloudRecord =>
  ({ entity: 'my_cash', id, branchId: 'a', minRole: null, rev: '1', op: 'upsert', data });

describe('who the phone offers Add product to', () => {
  it('is admins, and accountants although they pair as employees', () => {
    expect(mayAddProducts('ADMIN', null)).toBe(true);
    expect(mayAddProducts('EMPLOYEE', 'ACCOUNTANT')).toBe(true);
    expect(mayAddProducts('EMPLOYEE', 'EMPLOYEE')).toBe(false);
    expect(mayAddProducts('EMPLOYEE', null)).toBe(false);
    expect(mayAddProducts(undefined, undefined)).toBe(false);
  });

  it('reads the PC role from the newest of the user\'s own figures', async () => {
    const db = await memoryDb();
    expect(await readPcRole(db)).toBeNull();
    await applyRecords(db, 'records', [
      figure('1', { updatedAt: '2026-12-10T10:00:00.000Z', userRole: 'EMPLOYEE' }),
      figure('2', { updatedAt: '2026-12-14T10:00:00.000Z', userRole: 'ACCOUNTANT' }),
      figure('3', { updatedAt: '2026-12-14T11:00:00.000Z' }),
    ]);
    expect(await readPcRole(db)).toBe('ACCOUNTANT');
  });
});
