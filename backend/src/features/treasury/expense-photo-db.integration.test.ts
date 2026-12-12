import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { TreasuryService } from './treasury.service';
import { recordExpense } from './expenses';
import { getExpensePhoto, storeExpensePhoto } from './expense-photo';

describe.runIf(treasuryDbEnabled)('expense bill photo storage and access', () => {
  let f: TreasuryFixture;
  beforeEach(async () => { f = await treasuryFixture(); vi.stubEnv('RECEIPT_STORAGE', 'db'); }, 60000);
  afterEach(async () => { await f?.close(); vi.unstubAllEnvs(); }, 60000);
  it('stores a photo once, returns its bytes, and refuses employees and another branch', async () => {
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id,
      countedBalance: '100', businessDate: todayInBusinessTimezone() }));
    const expense = await runFinancialTransaction(async tx => recordExpense(tx, { userId: f.admin.id, branchId: f.branch.id,
      categoryId: (await tx.expenseCategory.findUniqueOrThrow({ where: { seedKey: 'rent' } })).id,
      amount: '10', currency: 'USD', boxId: f.cashUsd.id, businessDate: todayInBusinessTimezone(), note: 'Synthetic bill', requestId: randomUUID() }));
    const input = { expenseId: expense.id, userId: f.admin.id, mime: 'image/png', bytes: Buffer.from('synthetic image bytes') };
    const photo = await storeExpensePhoto(input, f.scope);
    const read = await getExpensePhoto(expense.id, f.admin.id, f.scope);
    expect([read.photo.id, read.photo.mime, read.bytes.toString()]).toEqual([photo.id, 'image/png', 'synthetic image bytes']);
    await expect(storeExpensePhoto(input, f.scope)).rejects.toThrow(/already|attached/i);
    await expect(getExpensePhoto(expense.id, f.employee.id, f.scope)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(getExpensePhoto(expense.id, f.admin.id, { mode: 'single', branchIds: [f.foreignBranch.id] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(storeExpensePhoto({ ...input, mime: 'text/html' }, f.scope)).rejects.toThrow(/image|JPEG/i);
    expect(await f.db.expensePhoto.count({ where: { expenseId: expense.id } })).toBe(1);
  });
});
