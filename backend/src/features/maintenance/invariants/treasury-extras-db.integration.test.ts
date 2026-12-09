import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../../test/treasury-fixture';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { TreasuryService } from '../../treasury/treasury.service';
import { DebtsService } from '../../financial/debts/debts.service';
import { recordExpense } from '../../treasury/expenses';
import { recordCurrencyExchange } from '../../treasury/currency-exchanges';
import { applyCustomerAdvance, recordCustomerAdvance } from '../../treasury/customer-advances';
import { treasuryExtrasChecks } from './treasury-extras-invariants';

describe.runIf(treasuryDbEnabled)('treasury extras independent checks', () => {
  let f: TreasuryFixture, expenseId: string, exchangeId: string, chequeId: string, advanceId: string, walletId: string, customerId: string;
  const today = () => todayInBusinessTimezone();
  const checks = () => treasuryExtrasChecks(f.db, { branchIds: [f.branch.id] });
  const failed = async (key: string) => expect((await checks()).find(row => row.key === key)?.status).toBe('FAILED');
  beforeEach(async () => {
    f = await treasuryFixture();
    await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000', effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    for (const [boxId, countedBalance] of [[f.cashUsd.id, '1000'], [f.cashLbp.id, '0']]) await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId, countedBalance, businessDate: today() }));
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic check customer', phone: randomUUID(), createdBy: f.admin.id } })).id;
    const debt = await DebtsService.createDebt(customerId, { amount: '500', description: 'Cheque check debt', dueDate: today() }, { userId: f.admin.id, role: 'ADMIN' });
    await DebtsService.recordDebtPayment(debt.id, { amount: '500', paymentDate: today(), paymentMethod: 'CHECK', idempotencyKey: randomUUID(), cheque: { number: randomUUID(), bankName: 'Synthetic', partyName: 'Synthetic', issueDate: today(), dueDate: today() } }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    const cheque = await f.db.cheque.findFirstOrThrow({ where: { customerId } }); chequeId = cheque.id; walletId = cheque.walletBoxId!;
    expenseId = (await runFinancialTransaction(async tx => recordExpense(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, categoryId: (await tx.expenseCategory.findUniqueOrThrow({ where: { seedKey: 'rent' } })).id, amount: '100', currency: 'USD', businessDate: today(), note: 'Synthetic rent check', requestId: randomUUID() }))).id;
    exchangeId = (await runFinancialTransaction(tx => recordCurrencyExchange(tx, { branchId: f.branch.id, userId: f.admin.id, fromBoxId: f.cashUsd.id, toBoxId: f.cashLbp.id, fromAmount: '100', toAmount: '9100000', businessDate: today(), reason: 'Synthetic check', requestId: randomUUID() }))).id;
    advanceId = (await runFinancialTransaction(tx => recordCustomerAdvance(tx, { branchId: f.branch.id, userId: f.employee.id, customerId, amount: '30', currency: 'USD', paymentMethod: 'CASH', businessDate: today(), requestId: randomUUID() }))).id;
  }, 60000);
  afterEach(async () => { await f.db.exchangeRate.deleteMany({ where: { createdById: f.admin.id } }); await f.close(); }, 60000);
  it('passes on correct sources and checks posted and spendable wallet balances during a pending deposit', async () => {
    expect((await checks()).every(row => row.status === 'OK')).toBe(true);
    const { decideIncomingCheque } = await import('../../treasury/cheques.js');
    await runFinancialTransaction(tx => decideIncomingCheque(tx, { branchId: f.branch.id, userId: f.admin.id, chequeId, action: 'DEPOSIT', bankBoxId: f.bankUsd.id, businessDate: today() }));
    expect((await checks()).every(row => row.status === 'OK')).toBe(true);
  });
  it('detects expense source mismatch, cheque mismatch, and both wallet reconciliations', async () => {
    await f.db.expense.update({ where: { id: expenseId }, data: { amount: '101', baseUsd: '101' } }); await failed('TREASURY_EXPENSE_LIFECYCLE');
    await f.db.cheque.update({ where: { id: chequeId }, data: { amount: '501' } }); await failed('TREASURY_CHEQUE_LIFECYCLE'); await failed('TREASURY_CHEQUE_WALLETS');
    await f.db.cashBox.update({ where: { id: walletId }, data: { balance: '502' } }); await failed('TREASURY_CHEQUE_WALLETS');
  });
  it('detects a one-sided exchange and an altered saved gain', async () => {
    await f.db.currencyExchange.update({ where: { id: exchangeId }, data: { officialRate: '89216', gainUsd: '2' } }); await failed('TREASURY_EXCHANGE_PAIR_AND_GAIN');
    await f.db.treasuryVoucher.updateMany({ where: { sourceType: 'CURRENCY_EXCHANGE', sourceId: exchangeId, sourceDirection: 'OUT' }, data: { status: 'REVERSED' } }); await failed('TREASURY_EXCHANGE_PAIR_AND_GAIN');
  });
  it('detects advance overuse independently of service balance calculations', async () => {
    const debt = await DebtsService.createDebt(customerId, { amount: '20', description: 'Advance invariant target', dueDate: today() }, { userId: f.admin.id, role: 'ADMIN' });
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, { branchId: f.branch.id, userId: f.employee.id, customerId, advanceId, debtId: debt.id, amount: '20', requestId: randomUUID() }));
    await f.db.customerAdvance.update({ where: { id: advanceId }, data: { amountReceived: '1', baseUsd: '1' } }); await failed('TREASURY_ADVANCE_BALANCES');
  });
  it('lists overdue undeposited cheques as an exception and alerts the current admin only', async () => {
    await f.db.cheque.update({ where: { id: chequeId }, data: { issueDate: new Date('2020-01-01'), dueDate: new Date('2020-01-02') } });
    const check=(await checks()).find(row=>row.key==='TREASURY_OVERDUE_UNDEPOSITED')!;
    expect(check.status).toBe('HAS_EXCEPTIONS');expect(check.rows[0].chequeId).toBe(chequeId);
    const { badges } = await import('../../treasury/treasury-reads.js');
    const admin=await runFinancialTransaction(tx=>badges(tx,f.admin.id,f.scope));
    expect('chequesOverdue' in admin && admin.chequesOverdue).toBe(1);
    const staff=await runFinancialTransaction(tx=>badges(tx,f.employee.id,f.scope));
    expect(staff).not.toHaveProperty('chequesOverdue');
  });
});
