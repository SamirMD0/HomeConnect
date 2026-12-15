import { describe, expect, it } from 'vitest';
import { memoryDb } from '../offline/testing/memory-db';
import { applyRecords, type CloudRecord } from '../offline/record-store';
import { readFunds } from './funds-store';

const record = (entity: string, id: string, branchId: string | null, data: unknown, minRole: 'ADMIN' | null = null): CloudRecord =>
  ({ entity, id, branchId, minRole, rev: '1', op: 'upsert', data });
const now = new Date('2027-01-10T12:00:00Z');

async function seeded() {
  const db = await memoryDb();
  await applyRecords(db, 'records', [
    record('my_cash', 'cash-old', 'branch', { updatedAt: '2027-01-10T08:00:00Z', response: { boxes: [], pendingHandovers: [], canRecordExpense: false } }),
    record('my_cash', 'cash-new', 'branch', { updatedAt: '2027-01-10T11:00:00Z', response: { boxes: [{ id: 'c', currency: 'USD', balance: '40.00' }], pendingHandovers: [], canRecordExpense: true } }),
    record('my_cash', 'cash-other-branch', 'other', { updatedAt: '2027-01-10T11:30:00Z', response: { boxes: [], pendingHandovers: [], canRecordExpense: true } }),
    record('treasury_summary', 'summary', 'branch', { updatedAt: '2027-01-10T11:00:00Z', response: { pendingHandovers: 2, waiting: [] } }, 'ADMIN'),
    record('treasury_box', 'box', 'branch', { id: 'box', branchId: 'branch', name: 'Main cash' }),
    record('treasury_box', 'box-other', 'other', { id: 'box-other', branchId: 'other', name: 'Other cash' }),
    record('expense_category', 'cat', null, { id: 'cat', nameEn: 'Rent', kind: 'EXPENSE', isActive: true }),
    record('expense_category', 'draw', null, { id: 'draw', nameEn: 'Draw', kind: 'OWNER_WITHDRAWAL', isActive: true }, 'ADMIN'),
    record('treasury_voucher', 'v-new', 'branch', { id: 'v-new', createdAt: '2027-01-09T00:00:00Z' }),
    record('treasury_voucher', 'v-old', 'branch', { id: 'v-old', createdAt: '2026-11-01T00:00:00Z' }),
  ]);
  return db;
}

describe('funds box phone data', () => {
  it('reads the newest my-cash figure of the branch with its as-of time, and the branch boxes', async () => {
    const funds = await readFunds(await seeded(), { branchId: 'branch', role: 'EMPLOYEE' }, now);
    expect(funds.myCash).toMatchObject({ updatedAt: '2027-01-10T11:00:00Z', response: { canRecordExpense: true } });
    expect(funds.boxes.map((box) => box.id)).toEqual(['box']);
    expect(funds.vouchers.map((voucher) => voucher.id)).toEqual(['v-new']);
  });

  it('never reads admin-only records for staff', async () => {
    const staff = await readFunds(await seeded(), { branchId: 'branch', role: 'EMPLOYEE' }, now);
    expect(staff.summary).toBeNull();
    expect(staff.categories.map((category) => category.id)).toEqual(['cat']);
    const admin = await readFunds(await seeded(), { branchId: 'branch', role: 'ADMIN' }, now);
    expect(admin.summary?.response).toMatchObject({ pendingHandovers: 2 });
    expect(admin.categories.map((category) => category.id)).toEqual(['cat', 'draw']);
  });

  it('starts empty before the first figures', async () => {
    const funds = await readFunds(await memoryDb(), { branchId: 'branch', role: 'ADMIN' }, now);
    expect(funds).toEqual({ myCash: null, summary: null, boxes: [], categories: [], vouchers: [] });
  });
});
