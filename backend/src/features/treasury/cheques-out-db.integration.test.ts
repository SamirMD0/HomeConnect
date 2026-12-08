import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { SupplierTransactionsService } from '../suppliers/transactions/supplier-transactions.service';
import { decideOutgoingCheque } from './cheques';
import { TreasuryService } from './treasury.service';
import { treasuryChecks } from '../maintenance/invariants/treasury-invariants';
import { listBoxes } from './treasury-reads';
import { treasuryReconciliation } from './treasury-reports';

describe.runIf(treasuryDbEnabled)('written cheque deferred bank payment', () => {
  let f: TreasuryFixture, supplierId: string;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => {
    f = await treasuryFixture();
    const supplier = await f.db.supplier.create({ data: { branchId: f.branch.id, name: 'Synthetic cheque supplier', phone: randomUUID(), createdById: f.admin.id } });
    supplierId = supplier.id;
    await f.db.supplierTransaction.create({ data: { branchId: f.branch.id, supplierId, type: 'SUPPLIER_DEBT', direction: 'INCREASE_OWED', amount: '1000',
      baseAmount: '1000', description: 'Synthetic opening bill', transactionDate: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.bankUsd.id,
      countedBalance: '1000', businessDate: today() }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const issueInput = () => ({ type: 'SUPPLIER_PAYMENT' as const, amount: '800', currency: 'USD' as const, paymentMethod: 'CHEQUE' as const,
    transactionDate: today(), description: 'Synthetic supplier cheque', idempotencyKey: randomUUID(), treasuryBoxId: f.bankUsd.id,
    cheque: { number: randomUUID(), bankName: 'Synthetic bank', partyName: 'Synthetic payee', issueDate: today(), dueDate: today() } });
  const issue = async () => {
    const input = issueInput();
    const transaction = await SupplierTransactionsService.create(supplierId, input, { userId: f.admin.id, role: 'ADMIN' }, { requestId: null, ipAddress: null }, f.scope);
    const cheque = await f.db.cheque.findUniqueOrThrow({ where: { supplierTransactionId: transaction.id } });
    return { cheque, transaction, input };
  };
  const owed = async () => {
    const rows = await f.db.supplierTransaction.findMany({ where: { supplierId, status: 'ACTIVE' } });
    return rows.reduce((n, row) => n + (row.direction === 'INCREASE_OWED' ? Number(row.amount) : -Number(row.amount)), 0);
  };
  const action = (chequeId: string, action: 'CLEAR' | 'BOUNCE' | 'CANCEL', extra: object = {}) => runFinancialTransaction(tx => decideOutgoingCheque(tx,
    { branchId: f.branch.id, userId: f.admin.id, chequeId, action, businessDate: today(), ...extra }));

  it('reduces the supplier balance at issue with no voucher, then pays the bank exactly once on clearing', async () => {
    const { cheque, input } = await issue();
    await SupplierTransactionsService.create(supplierId, input, { userId: f.admin.id, role: 'ADMIN' }, { requestId: null, ipAddress: null }, f.scope);
    expect(await owed()).toBe(200);
    expect(await f.db.treasuryVoucher.count({ where: { sourceType: 'CHEQUE_OUT', sourceId: cheque.id } })).toBe(0);
    expect(await f.db.treasuryVoucher.count({ where: { sourceType: 'SUPPLIER_PAYMENT', sourceId: cheque.supplierTransactionId! } })).toBe(0);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('1000.00');
    const bank = (await runFinancialTransaction(tx => listBoxes(tx, f.admin.id, f.scope))).find(box => box.id === f.bankUsd.id)!;
    expect([bank.chequesWrittenNotCleared, bank.expectedBankBalanceAfterAssignedCheques]).toEqual(['800.00', '200.00']);
    expect((await runFinancialTransaction(tx => treasuryReconciliation(tx, f.admin.id, f.scope, { from: today(), to: today() }))).unmatchedCount).toBe(0);
    expect((await treasuryChecks(f.db, { branchIds: [f.branch.id] })).find(check => check.key === 'TREASURY_SUPPLIER_PAYMENT_LIFECYCLE')?.status).toBe('OK');
    const cleared = await action(cheque.id, 'CLEAR', { bankBoxId: f.bankUsd.id });
    expect(cleared.status).toBe('CLEARED');
    const voucher = await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: cleared.clearingVoucherId! } });
    expect([voucher.sourceType, voucher.sourceId, voucher.type, voucher.amount.toFixed(2), voucher.businessDate.toISOString().slice(0, 10)])
      .toEqual(['CHEQUE_OUT', cheque.id, 'PAYMENT', '800.00', today()]);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('200.00');
    expect(await owed()).toBe(200);
    expect((await runFinancialTransaction(tx => treasuryReconciliation(tx, f.admin.id, f.scope, { from: today(), to: today() }))).unmatchedCount).toBe(0);
    expect((await treasuryChecks(f.db, { branchIds: [f.branch.id] })).find(check => check.key === 'TREASURY_SUPPLIER_PAYMENT_LIFECYCLE')?.status).toBe('OK');
  });

  it.each(['CANCEL', 'BOUNCE'] as const)('restores the supplier payable for %s before clearing without any voucher reversal', async kind => {
    const { cheque } = await issue();
    await expect(action(cheque.id, kind, { reason: ' ' })).rejects.toThrow(/reason/i);
    await action(cheque.id, kind, { reason: 'Synthetic bank instruction' });
    expect(await owed()).toBe(1000);
    const source = await f.db.supplierTransaction.findUniqueOrThrow({ where: { id: cheque.supplierTransactionId! } });
    expect([source.status, source.removedReason]).toEqual(['REMOVED', 'Synthetic bank instruction']);
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: { in: [cheque.id, source.id] } } })).toBe(0);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('1000.00');
    expect((await treasuryChecks(f.db, { branchIds: [f.branch.id] })).find(check => check.key === 'TREASURY_SUPPLIER_PAYMENT_LIFECYCLE')?.status).toBe('OK');
  });

  it('refuses a missing cheque, wrong bank currency, stale admin and ordinary supplier remove/restore bypasses', async () => {
    const { cheque, transaction } = await issue();
    await expect(runFinancialTransaction(tx => decideOutgoingCheque(tx, { branchId: f.foreignBranch.id, userId: f.admin.id, chequeId: cheque.id,
      action: 'CLEAR', bankBoxId: f.bankUsd.id, businessDate: today() }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(action(cheque.id, 'CLEAR', { bankBoxId: f.cashLbp.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(SupplierTransactionsService.remove(transaction.id, { reason: 'Bypass register' }, { userId: f.admin.id, role: 'ADMIN' },
      { requestId: null, ipAddress: null }, f.scope)).rejects.toThrow(/cheque register/i);
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'ACCOUNTANT' } });
    await f.db.userBranchAccess.create({ data: { userId: f.admin.id, branchId: f.branch.id, grantedById: f.admin.id } });
    await expect(action(cheque.id, 'CLEAR', { bankBoxId: f.bankUsd.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('clears only once under concurrency and refuses cancellation after clearing', async () => {
    const { cheque } = await issue();
    const results = await Promise.allSettled([action(cheque.id, 'CLEAR', { bankBoxId: f.bankUsd.id }), action(cheque.id, 'CLEAR', { bankBoxId: f.bankUsd.id })]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await f.db.treasuryVoucher.count({ where: { sourceType: 'CHEQUE_OUT', sourceId: cheque.id, type: 'PAYMENT' } })).toBe(1);
    await expect(action(cheque.id, 'CANCEL', { reason: 'Too late' })).rejects.toMatchObject({ code: 'CHEQUE_STATE_CONFLICT' });
  });
});
