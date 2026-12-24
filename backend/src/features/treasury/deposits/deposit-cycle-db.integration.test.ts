import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { CustomerMergeService } from '../../customers/customer-merge.service';
import { MonthEndService } from '../../dashboard/month-end/month-end.service';
import { CustomerStatementService } from '../../financial/customer-statement/customer-statement.service';
import { CustomerFinancialSummaryService } from '../../financial/customer-summary/customer-financial-summary.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { treasuryExtrasChecks } from '../../maintenance/invariants/treasury-extras-invariants';
import { treasuryChecks } from '../../maintenance/invariants/treasury-invariants';
import { MonthlyDebtsService } from '../../reports/monthly-debts/monthly-debts.service';
import { managementProfit } from '../../reports/rows/management-profit';
import type { ResolvedReportsPeriod } from '../../reports/shared/reports-period';
import { SalesOrdersService } from '../../sales/sales-orders/sales-orders.service';
import { TreasuryService } from '../treasury.service';
import { putDepositOnOrder, releaseDeposits } from './deposit-links';
import { cancelDeposit, cancelOldPrepaid } from './deposit-refund';

/** Everything that reads deposits, after money was moved between invoices and paid back. */
describe.runIf(treasuryDbEnabled)('readers after a full deposit cycle', () => {
  let f: DepositFixture, month: string;
  beforeEach(async () => {
    f = await depositFixture(); month = f.today.slice(0, 7);
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, countedBalance: '500', businessDate: f.today }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const refund = (advanceId: string) => runFinancialTransaction(tx => cancelDeposit(tx, { advanceId, branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, requestId: randomUUID() }));
  const release = (salesOrderId: string) => runFinancialTransaction(tx => releaseDeposits(tx, { salesOrderId, userId: f.admin.id, reason: 'Synthetic release' }));
  const ledgerFailures = async () => [...await treasuryChecks(f.db, { branchIds: [f.branch.id] }), ...await treasuryExtrasChecks(f.db, { branchIds: [f.branch.id] })]
    .filter(check => check.status !== 'OK').map(check => check.key);

  async function cycle() {
    const first = await f.order('CONFIRMED', '500'), deposit = await f.receive('200', { salesOrderId: first.id });
    await SalesOrdersService.cancel(first.id, { linkedFinancialAction: 'CANCEL_WITH_ORDER' }, { userId: f.admin.id, role: 'ADMIN' }, { branchScope: f.scope });
    const second = await f.order('CONFIRMED', '300');
    await runFinancialTransaction(tx => putDepositOnOrder(tx, { advanceId: deposit.id, salesOrderId: second.id, userId: f.admin.id, requestId: randomUUID() }));
    await f.deliver(second);
    const refunded = await f.receive('50', { salesOrderId: (await f.order('CONFIRMED', '90')).id });
    await refund(refunded.id);
    return { second };
  }

  it('keeps every ledger check clean after a deposit is moved and refunded', async () => {
    const { second } = await cycle();
    expect(await f.owed(second)).toBe('100.00');
    expect(await ledgerFailures()).toEqual([]);
  });

  it('ends the statement at what the customer owes after a deposit is released', async () => {
    const sale = await f.order('CONFIRMED', '500');
    await f.receive('200', { salesOrderId: sale.id });
    const statement = () => CustomerStatementService.get(f.customerId, { from: `${month}-01`, to: f.today });
    expect((await statement()).closingBalance).toBe('300.00');
    await release(sale.id);
    const after = await statement();
    expect([after.closingBalance, after.advanceHeld.USD, after.aging.total]).toEqual(['500.00', '200.00', '500.00']);
  });

  it('keeps the invoice link after a same-branch customer merge', async () => {
    const sale = await f.order('DRAFT', '500'), deposit = await f.receive('200', { salesOrderId: sale.id }), keep = await f.customer();
    await CustomerMergeService.merge(keep, { mergeCustomerId: f.customerId, balance: 'ADD_BOTH' }, { userId: f.admin.id, role: 'ADMIN' });
    const row = await f.db.customerAdvance.findUniqueOrThrow({ where: { id: deposit.id }, include: { salesOrder: true } });
    expect([row.customerId, row.salesOrderId, row.salesOrder?.customerId]).toEqual([keep, sale.id, keep]);
  });

  it('does not count a refunded deposit as revenue or expense in month end', async () => {
    const profit = async () => JSON.stringify((await managementProfit({ from: `${month}-01`, to: f.today } as ResolvedReportsPeriod, f.scope)));
    const before = await profit();
    await refund((await f.receive('200')).id);
    expect(await profit()).toBe(before);
    const report = await MonthEndService.get(month, f.scope);
    expect([report.advances.received.USD, report.advances.refunded.USD, report.advances.closing.USD, report.advances.reconciled]).toEqual(['200.00', '200.00', '0.00', true]);
  });

  it('reconciles month end and the monthly report after the whole cycle', async () => {
    await cycle();
    const report = await MonthEndService.get(month, f.scope);
    expect([report.customers.closing, report.customers.reconciled, report.advances.closing.USD, report.advances.reconciled]).toEqual(['190.00', true, '0.00', true]);
    const activity = await MonthlyDebtsService.getMonthlyFinancialActivity({ month, page: 1, limit: 100 }, f.scope);
    expect([activity.summary.advanceReceived, activity.summary.advancesApplied, activity.summary.advanceHeld?.USD]).toEqual(['250.00', '200.00', '0.00']);
  });

  it('stays clean and reconciled after an old prepaid purchase is refunded', async () => {
    const day = new Date(`${f.today}T00:00:00Z`);
    const old = async (imported: boolean) => {
      const debt = await f.db.debt.create({ data: { branchId: f.branch.id, customerId: f.customerId, kind: 'PREPAID_PURCHASE', description: 'Old washer', originalAmount: '900', baseOriginalAmount: '900', dueDate: day, createdById: f.admin.id } });
      const payment = await f.db.payment.create({ data: { branchId: f.branch.id, customerId: f.customerId, totalAmount: '70', baseAmount: '70', paymentDate: day, paymentMethod: 'OTHER', createdById: f.admin.id, ...(imported ? { treasuryExcludedReason: 'CUSTOMER_IMPORT' } : {}) } });
      await f.db.paymentAllocation.create({ data: { paymentId: payment.id, debtId: debt.id, amount: '70', paymentAmount: '70' } });
      if (!imported) await runFinancialTransaction(tx => TreasuryService.receivePayment(tx, payment, { boxId: f.cashUsd.id }));
      return f.db.prepaidPurchase.create({ data: { debtId: debt.id } });
    };
    for (const imported of [false, true]) {
      const prepaid = await old(imported);
      await runFinancialTransaction(tx => cancelOldPrepaid(tx, { prepaidId: prepaid.id, branchId: f.branch.id, userId: f.admin.id, boxIds: { USD: f.cashUsd.id }, requestId: randomUUID() }));
    }
    expect(await ledgerFailures()).toEqual([]);
    const report = await MonthEndService.get(month, f.scope);
    expect([report.customers.closing, report.customers.reconciled, report.advances.closing.USD, report.advances.reconciled]).toEqual(['0.00', true, '0.00', true]);
    const statement = await CustomerStatementService.get(f.customerId, { from: `${month}-01`, to: f.today });
    const summary = await CustomerFinancialSummaryService.getCustomerFinancialSummary(f.customerId, { includeCancelled: false, includePayments: true, paymentLimit: 10, debtLimit: 10, planLimit: 10 });
    expect([statement.closingBalance, summary.summary.totalOutstanding, summary.summary.advanceHeld.USD]).toEqual(['0.00', '0.00', '0.00']);
  });
});
