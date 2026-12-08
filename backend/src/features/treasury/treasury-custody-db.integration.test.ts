import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DebtsService } from '../financial/debts/debts.service';
import { PaymentsService } from '../financial/payments/payments.service';
import { SupplierTransactionsService } from '../suppliers/transactions/supplier-transactions.service';
import { treasuryChecks } from '../maintenance/invariants/treasury-invariants';
import { TreasuryService } from './treasury.service';

const MIGRATION = '20261207100200_custody_counted_from_creation';

/** Review fix: personal custody boxes are counted from creation and never go below zero. */
describe.runIf(treasuryDbEnabled)('custody boxes are counted from creation', () => {
  let f: TreasuryFixture;
  let customerId: string, debtId: string, supplierId: string;
  const today = () => todayInBusinessTimezone();
  const admin = () => ({ userId: f.admin.id, role: 'ADMIN' });
  const base = () => ({ branchId: f.branch.id, userId: f.admin.id, businessDate: today(), currency: 'USD' as const, exchangeRate: '1' });
  const box = (id: string) => f.db.cashBox.findUniqueOrThrow({ where: { id } });
  const custodyOf = (userId: string) => f.db.cashBox.findFirstOrThrow({ where: { ownerUserId: userId, branchId: f.branch.id, currency: 'USD' } });
  const fundBranch = (amount: string) => runFinancialTransaction(tx => TreasuryService.receive(tx, { ...base(), amount, sourceType: 'TEST_FUNDING', sourceId: randomUUID(), method: 'OTHER', boxId: f.cashUsd.id }));
  const supplierCash = (extra: object = {}) => ({ type: 'SUPPLIER_PAYMENT' as const, amount: '500', currency: 'USD' as const, paymentMethod: 'CASH_USD' as const, transactionDate: today(), description: 'Synthetic cash payout', idempotencyKey: randomUUID(), ...extra });

  beforeEach(async () => {
    f = await treasuryFixture();
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic custody customer', phone: randomUUID(), createdBy: f.admin.id } })).id;
    debtId = (await DebtsService.createDebt(customerId, { amount: '1000', description: 'Synthetic obligation', dueDate: '2099-01-01' }, admin())).id;
    supplierId = (await f.db.supplier.create({ data: { branchId: f.branch.id, name: 'Synthetic custody supplier', phone: randomUUID(), createdById: f.admin.id } })).id;
  }, 60000);
  afterEach(async () => { await f.close(); }, 60000);

  it('opens a newly created custody box at zero, by its owner', async () => {
    const created = await runFinancialTransaction(async tx => TreasuryService.custody(tx, await tx.user.findUniqueOrThrow({ where: { id: f.accountant.id } }), f.branch.id, 'USD'));
    expect(created.balance.toFixed(2)).toBe('0.00');
    expect(created.openedAt).toBeInstanceOf(Date);
    expect(created.openedById).toBe(f.accountant.id);
    await expect(runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), boxId: created.id, countedBalance: '0' }))).rejects.toMatchObject({ code: 'TREASURY_CUSTODY_COUNTED' });
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'OPENING' } })).toBe(0);
  });

  it('refuses an admin cash supplier payment from an empty custody, then pays it from the chosen branch box', async () => {
    await fundBranch('600');
    await expect(SupplierTransactionsService.create(supplierId, supplierCash(), admin(), {}, f.scope)).rejects.toThrow(/Choose the branch cash box to pay from/);
    expect(await f.db.supplierTransaction.count({ where: { supplierId } })).toBe(0);
    const custody = await f.db.cashBox.findFirst({ where: { ownerUserId: f.admin.id, branchId: f.branch.id } });
    expect(custody?.balance.toFixed(2) ?? '0.00').toBe('0.00');
    const paid = await SupplierTransactionsService.create(supplierId, supplierCash({ treasuryBoxId: f.cashUsd.id }), admin(), {}, f.scope);
    expect((await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: paid.id, type: 'PAYMENT' } })).fromBoxId).toBe(f.cashUsd.id);
    expect((await box(f.cashUsd.id)).balance.toFixed(2)).toBe('100.00');
  });

  it('keeps a staff payment, its handover and its void at or above zero throughout', async () => {
    const balances: string[] = [];
    const snapshot = async () => { const c = await custodyOf(f.employee.id); balances.push(c.balance.toFixed(2)); return c; };
    await DebtsService.recordDebtPayment(debtId, { amount: '100', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID() }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    const custody = await snapshot();
    expect(custody.openedAt).toBeInstanceOf(Date);
    const payment = await f.db.payment.findFirstOrThrow({ where: { branchId: f.branch.id }, orderBy: { createdAt: 'desc' } });
    const handover = await runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...base(), userId: f.employee.id, fromBoxId: custody.id, toBoxId: f.cashUsd.id, amount: '100', requestId: randomUUID() }));
    await snapshot();
    await runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, { branchId: f.branch.id, userId: f.admin.id, voucherId: handover.id, decision: 'CONFIRM' }));
    await snapshot();
    await expect(PaymentsService.voidPayment(payment.id, { reason: 'Synthetic void', sourceScreen: 'API' }, admin(), f.scope)).rejects.toThrow(/Choose the branch cash box to pay from/);
    await snapshot();
    expect((await f.db.payment.findUniqueOrThrow({ where: { id: payment.id } })).voidedAt).toBeNull();
    await PaymentsService.voidPayment(payment.id, { reason: 'Synthetic void', sourceScreen: 'API', treasuryBoxId: f.cashUsd.id }, admin(), f.scope);
    await snapshot();
    expect(balances).toEqual(['100.00', '100.00', '0.00', '0.00', '0.00']);
    expect((await box(f.cashUsd.id)).balance.toFixed(2)).toBe('0.00');
    const negatives = await f.db.cashBox.count({ where: { branchId: f.branch.id, kind: { not: 'BANK' }, balance: { lt: 0 } } });
    expect(negatives).toBe(0);
  });

  it('backfills existing custody boxes, keeps a below-zero one unopened and lists it for review', async () => {
    const sql = readFileSync(join(process.cwd(), 'backend/prisma/migrations', MIGRATION, 'migration.sql'), 'utf8');
    const rollback = new Error('rollback only this backfill fixture');
    await expect(f.db.$transaction(async tx => {
      const healthy = await tx.cashBox.create({ data: { branchId: f.branch.id, ownerUserId: f.employee.id, kind: 'CUSTODY', currency: 'USD', name: 'Old custody' } });
      const negative = await tx.cashBox.create({ data: { branchId: f.branch.id, ownerUserId: f.accountant.id, kind: 'CUSTODY', currency: 'USD', name: 'Old negative custody', balance: '-5' } });
      expect([healthy.openedAt, negative.openedAt]).toEqual([null, null]);
      await tx.$executeRawUnsafe(sql);
      const opened = await tx.cashBox.findUniqueOrThrow({ where: { id: healthy.id } });
      expect(opened.openedAt?.toISOString()).toBe(healthy.createdAt.toISOString());
      expect(opened.openedById).toBe(f.employee.id);
      const stillOpen = await tx.cashBox.findUniqueOrThrow({ where: { id: negative.id } });
      expect([stillOpen.openedAt, stillOpen.openedById]).toEqual([null, null]);
      const check = (await treasuryChecks(tx, { branchIds: [f.branch.id] })).find(row => row.key === 'TREASURY_CUSTODY_BELOW_ZERO')!;
      expect(check).toMatchObject({ description: 'Custody below zero — review', kind: 'EXCEPTION_LIST', status: 'HAS_EXCEPTIONS', count: 1 });
      expect(check.rows[0]).toMatchObject({ boxId: negative.id, userId: f.accountant.id, balance: '-5.00' });
      // The below-zero exception may still be opened by count to correct it; a counted custody may not.
      await expect(TreasuryService.openBox(tx, { ...base(), boxId: healthy.id, countedBalance: '0' })).rejects.toMatchObject({ code: 'TREASURY_CUSTODY_COUNTED' });
      await TreasuryService.openBox(tx, { ...base(), boxId: negative.id, countedBalance: '0' });
      const corrected = await tx.cashBox.findUniqueOrThrow({ where: { id: negative.id } });
      expect([corrected.balance.toFixed(2), Boolean(corrected.openedAt)]).toEqual(['0.00', true]);
      expect((await treasuryChecks(tx, { branchIds: [f.branch.id] })).find(row => row.key === 'TREASURY_CUSTODY_BELOW_ZERO')!.count).toBe(0);
      throw rollback;
    }, { timeout: 60000 })).rejects.toBe(rollback);
  });

  it('lets only one of two simultaneous outflows spend the same custody cash', async () => {
    await runFinancialTransaction(tx => TreasuryService.receive(tx, { ...base(), amount: '100', sourceType: 'TEST_FUNDING', sourceId: randomUUID(), method: 'CASH' }));
    const custody = await custodyOf(f.admin.id);
    const payout = () => runFinancialTransaction(tx => TreasuryService.pay(tx, { ...base(), amount: '60', sourceType: 'TEST_PAYOUT', sourceId: randomUUID(), method: 'CASH_USD' }));
    const results = await Promise.allSettled([payout(), payout()]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await box(custody.id)).balance.toFixed(2)).toBe('40.00');
    expect(await f.db.treasuryVoucher.count({ where: { fromBoxId: custody.id, type: 'PAYMENT' } })).toBe(1);
  });
});
