import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { TreasuryService } from './treasury.service';
import { recordExpense, reverseExpense, saveExpenseCategory, listExpenseCategories, listExpenses } from './expenses';

describe.runIf(treasuryDbEnabled)('expenses and owner cash movements', () => {
  let f: TreasuryFixture;
  beforeEach(async () => {
    f = await treasuryFixture();
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id,
      countedBalance: '1000', businessDate: todayInBusinessTimezone() }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const command = async (seedKey = 'rent') => ({ branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id,
    categoryId: (await f.db.expenseCategory.findUniqueOrThrow({ where: { seedKey } })).id, amount: '100', currency: 'USD' as const,
    businessDate: todayInBusinessTimezone(), note: 'Synthetic expense', requestId: randomUUID() });

  it('pays rent once from a branch box and reverses it with an immutable original and a reason', async () => {
    const input = await command();
    const expense = await runFinancialTransaction(tx => recordExpense(tx, input));
    const replay = await runFinancialTransaction(tx => recordExpense(tx, input));
    expect(replay.id).toBe(expense.id);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('900.00');
    const original = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceType: 'EXPENSE', sourceId: expense.id, type: 'PAYMENT' } });
    expect([original.amount.toFixed(2), original.baseUsd.toFixed(2), original.currency]).toEqual(['100.00', '100.00', 'USD']);
    await expect(runFinancialTransaction(tx => recordExpense(tx, { ...input, amount: '101' }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await expect(runFinancialTransaction(tx => reverseExpense(tx, { ...input, expenseId: expense.id, reason: ' ' }))).rejects.toThrow(/reason/i);
    await runFinancialTransaction(tx => reverseExpense(tx, { ...input, expenseId: expense.id, reason: 'Wrong bill recorded' }));
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('1000.00');
    expect((await f.db.expense.findUniqueOrThrow({ where: { id: expense.id } })).amount.toFixed(2)).toBe('100.00');
    expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: original.id } })).status).toBe('REVERSED');
    expect(await f.db.treasuryVoucher.count({ where: { reversesVoucherId: original.id, type: 'REVERSAL' } })).toBe(1);
  });

  it('lets an accountant pay today from their own custody and refuses branch money, backdating and employees', async () => {
    const receipt = await runFinancialTransaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.accountant.id,
      amount: '150', currency: 'USD', exchangeRate: '1', businessDate: todayInBusinessTimezone(), method: 'CASH', sourceType: 'TEST_FUNDS', sourceId: randomUUID() }));
    const input = { ...await command('power'), userId: f.accountant.id, boxId: receipt.toBoxId! };
    const expense = await runFinancialTransaction(tx => recordExpense(tx, input));
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: receipt.toBoxId! } })).balance.toFixed(2)).toBe('50.00');
    await expect(runFinancialTransaction(tx => recordExpense(tx, { ...input, requestId: randomUUID(), boxId: f.cashUsd.id }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(runFinancialTransaction(tx => recordExpense(tx, { ...input, requestId: randomUUID(), businessDate: '2020-01-01' }))).rejects.toThrow(/today/i);
    await expect(runFinancialTransaction(tx => recordExpense(tx, { ...input, requestId: randomUUID(), userId: f.employee.id }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(runFinancialTransaction(tx => reverseExpense(tx, { ...input, expenseId: expense.id, reason: 'Cannot reverse as staff' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(runFinancialTransaction(tx => recordExpense(tx, { ...input, requestId: randomUUID() }))).rejects.toThrow(/cash|zero/i);
  });

  it('keeps capital receipts and owner withdrawals classified separately from expenses', async () => {
    const capital = await runFinancialTransaction(async tx => recordExpense(tx, await command('capital_in')));
    const withdrawal = await runFinancialTransaction(async tx => recordExpense(tx, await command('owner_withdrawal')));
    expect([capital.categoryKind, withdrawal.categoryKind]).toEqual(['CAPITAL_IN', 'OWNER_WITHDRAWAL']);
    expect((await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: capital.id, sourceType: 'EXPENSE' } })).type).toBe('RECEIPT');
    expect((await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: withdrawal.id, sourceType: 'EXPENSE' } })).type).toBe('PAYMENT');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('1000.00');
  });

  it('refuses owner withdrawals and capital from an accountant without writing anything, and keeps ordinary expenses', async () => {
    const receipt = await runFinancialTransaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.accountant.id,
      amount: '150', currency: 'USD', exchangeRate: '1', businessDate: todayInBusinessTimezone(), method: 'CASH', sourceType: 'TEST_FUNDS', sourceId: randomUUID() }));
    const custody = receipt.toBoxId!;
    const vouchersBefore = await f.db.treasuryVoucher.count({ where: { sourceType: 'EXPENSE' } });
    for (const seedKey of ['owner_withdrawal', 'capital_in']) {
      const input = { ...await command(seedKey), userId: f.accountant.id, boxId: custody };
      await expect(runFinancialTransaction(tx => recordExpense(tx, input))).rejects.toMatchObject({
        code: 'FORBIDDEN', message: expect.stringMatching(/Only an admin may record owner withdrawals or capital.*المدير/) });
    }
    expect(await f.db.expense.count({ where: { createdById: f.accountant.id } })).toBe(0);
    expect(await f.db.treasuryVoucher.count({ where: { sourceType: 'EXPENSE' } })).toBe(vouchersBefore);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: custody } })).balance.toFixed(2)).toBe('150.00');
    // The service layer refuses too, even if a caller bypasses recordExpense.
    await expect(runFinancialTransaction(tx => TreasuryService.expenseMovement(tx, { branchId: f.branch.id, userId: f.accountant.id, boxId: custody,
      sourceType: 'EXPENSE', sourceId: randomUUID(), amount: '10', currency: 'USD', exchangeRate: '1', businessDate: todayInBusinessTimezone(),
      reason: 'Bypass attempt', capital: false, categoryKind: 'OWNER_WITHDRAWAL' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(runFinancialTransaction(tx => TreasuryService.expenseMovement(tx, { branchId: f.branch.id, userId: f.accountant.id, boxId: custody,
      sourceType: 'EXPENSE', sourceId: randomUUID(), amount: '10', currency: 'USD', exchangeRate: '1', businessDate: todayInBusinessTimezone(),
      reason: 'Bypass attempt', capital: true }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await f.db.treasuryVoucher.count({ where: { sourceType: 'EXPENSE' } })).toBe(vouchersBefore);
    const ordinary = await runFinancialTransaction(async tx => recordExpense(tx, { ...await command('power'), userId: f.accountant.id, boxId: custody }));
    expect(ordinary.categoryKind).toBe('EXPENSE');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: custody } })).balance.toFixed(2)).toBe('50.00');
  });

  it('lists only active ordinary expense categories to accountants and every category to admins', async () => {
    await runFinancialTransaction(tx => saveExpenseCategory(tx, { userId: f.admin.id, nameEn: 'Synthetic retired', nameAr: 'فئة متوقفة', kind: 'EXPENSE', isActive: false }));
    const admin = await runFinancialTransaction(tx => listExpenseCategories(tx, f.admin.id, f.scope));
    const accountant = await runFinancialTransaction(tx => listExpenseCategories(tx, f.accountant.id, f.scope));
    expect(new Set(admin.map(row => row.kind))).toEqual(new Set(['EXPENSE', 'OWNER_WITHDRAWAL', 'CAPITAL_IN']));
    expect(admin.some(row => !row.isActive)).toBe(true);
    expect(accountant.length).toBeGreaterThan(0);
    expect(accountant.every(row => row.kind === 'EXPENSE' && row.isActive)).toBe(true);
    expect(accountant.length).toBe(admin.filter(row => row.kind === 'EXPENSE' && row.isActive).length);
    await expect(runFinancialTransaction(tx => listExpenseCategories(tx, f.employee.id, f.scope))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('restricts category edits and expense reads to current roles and branch scope', async () => {
    const input = await command();
    await runFinancialTransaction(tx => recordExpense(tx, input));
    await expect(runFinancialTransaction(tx => listExpenses(tx, f.employee.id, f.scope))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await runFinancialTransaction(tx => listExpenses(tx, f.accountant.id, f.scope))).toHaveLength(0);
    expect(await runFinancialTransaction(tx => listExpenses(tx, f.admin.id, { mode: 'single', branchIds: [f.foreignBranch.id] }))).toHaveLength(0);
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'ACCOUNTANT' } });
    await expect(runFinancialTransaction(tx => saveExpenseCategory(tx, { userId: f.admin.id, id: input.categoryId, nameEn: 'No longer admin', nameAr: 'غير مسموح' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('allows category renaming and deactivation without deleting history or reclassifying money', async () => {
    const input = await command();
    await expect(runFinancialTransaction(async tx => {
      const category = await saveExpenseCategory(tx, { userId: f.admin.id, nameEn: 'Synthetic utilities', nameAr: 'خدمات تجريبية', kind: 'EXPENSE' });
      const expense = await recordExpense(tx, { ...input, categoryId: category.id });
      const renamed = await saveExpenseCategory(tx, { userId: f.admin.id, id: category.id, nameEn: 'Utilities renamed', nameAr: 'خدمات معدلة', isActive: false });
      expect([renamed.nameEn, renamed.isActive, expense.categoryKind]).toEqual(['Utilities renamed', false, 'EXPENSE']);
      await expect(recordExpense(tx, { ...input, categoryId: category.id, requestId: randomUUID() })).rejects.toThrow(/active.*category/i);
      await expect(saveExpenseCategory(tx, { userId: f.admin.id, id: category.id, kind: 'CAPITAL_IN' })).rejects.toThrow(/kind cannot/i);
      expect(await tx.expense.count({ where: { categoryId: category.id } })).toBe(1);
      throw new Error('ROLLBACK_SYNTHETIC_CATEGORY');
    })).rejects.toThrow('ROLLBACK_SYNTHETIC_CATEGORY');
  });

  it('refuses a closed business date before changing the expense or cash balance', async () => {
    const input = await command();
    await f.db.cashBox.update({ where: { id: f.cashUsd.id }, data: { closedThrough: new Date(`${input.businessDate}T00:00:00Z`) } });
    await expect(runFinancialTransaction(tx => recordExpense(tx, input))).rejects.toMatchObject({ code: 'TREASURY_DATE_CLOSED' });
    expect(await f.db.expense.count({ where: { branchId: f.branch.id } })).toBe(0);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('1000.00');
  });
});
