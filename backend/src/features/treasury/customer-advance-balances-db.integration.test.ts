import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { DebtsService } from '../financial/debts/debts.service';
import { CustomerStatementService } from '../financial/customer-statement/customer-statement.service';
import { CustomerFinancialSummaryService } from '../financial/customer-summary/customer-financial-summary.service';
import { ReceivablesService } from '../financial/receivables/receivables.service';
import { MonthEndService } from '../dashboard/month-end/month-end.service';
import { MonthlyDebtsService } from '../reports/monthly-debts/monthly-debts.service';
import { ReportRowsService } from '../reports/rows/report-rows.service';
import { applyCustomerAdvance, customerAdvanceTargets } from './customer-advances';

describe.runIf(treasuryDbEnabled)('advance balances across customer readers', () => {
  let f: TreasuryFixture, customerId: string;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => {
    f = await treasuryFixture();
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic advance balance customer', phone: randomUUID(), createdBy: f.admin.id } })).id;
    const user = { userId: f.admin.id, role: 'ADMIN' };
    const first = await DebtsService.createDebt(customerId, { amount: '70', description: 'Advance balance original', dueDate: today() }, user);
    await DebtsService.recordDebtPayment(first.id, { amount: '100', currency: 'USD', paymentDate: today(), paymentMethod: 'CASH',
      keepExtraAsAdvance: true, idempotencyKey: randomUUID() }, user, f.scope);
    const next = await DebtsService.createDebt(customerId, { amount: '30', description: 'Advance balance next debt', dueDate: today() }, user);
    const advance = await f.db.customerAdvance.findFirstOrThrow({ where: { customerId } });
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.employee.id,
      debtId: next.id, amount: '10', requestId: randomUUID() }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);

  it('shows $20 owed and $20 advance held separately in summary, projection and statement', async () => {
    const targets=await runFinancialTransaction(tx=>customerAdvanceTargets(tx,customerId,f.employee.id,f.scope));
    expect(targets.map(row=>row.remainingAmount)).toEqual(['20.00']);
    const { loadCustomerBalances }=await import('../customers/customer-import-balance.js');
    const imported=await runFinancialTransaction(tx=>loadCustomerBalances([customerId],tx));
    expect(imported.get(customerId)?.obligations.map(row=>row.remaining.toFixed(2))).toEqual(['20.00']);
    const summary = await CustomerFinancialSummaryService.getCustomerFinancialSummary(customerId,
      { includeCancelled: false, includePayments: true, paymentLimit: 10, debtLimit: 10, planLimit: 10 });
    expect([summary.summary.totalOutstanding, summary.summary.advanceHeld.USD]).toEqual(['20.00', '20.00']);
    const projection = (await ReceivablesService.computeReceivableProjections({ customerIds: [customerId], scope: f.scope })).get(customerId)!;
    expect([projection.outstanding, projection.advanceHeld?.USD]).toEqual(['20.00', '20.00']);
    const statement = await CustomerStatementService.get(customerId, { from: `${today().slice(0, 7)}-01`, to: today() });
    expect([statement.closingBalance, statement.advanceHeld.USD, statement.aging.total]).toEqual(['20.00', '20.00', '20.00']);
    expect(statement.entries.some(row => row.type === 'ADVANCE_APPLICATION' && row.balanceEffect === '-10.00')).toBe(true);
  });

  it('reconciles the month-end advance bridge and independently verifies the receivable', async () => {
    const report = await MonthEndService.get(today().slice(0, 7), f.scope);
    expect([report.customers.closing, report.customers.adjustments, report.customers.advanceReceived, report.customers.advancesApplied])
      .toEqual(['20.00', '0.00', '30.00', '10.00']);
    expect(report.advances.closing.USD).toBe('20.00');
    const integrity = await ReportRowsService.get('customers-financial-integrity', { period: 'thisMonth' }, undefined, f.scope);
    const row = (integrity.data.rows as Array<{ customer: { id: string }; status: string }>).find(row => row.customer.id === customerId)!;
    expect(row.status).toBe('OK');
  });

  it('names advance receipts and applications in monthly activity instead of treating them as new debt', async () => {
    const activity = await MonthlyDebtsService.getMonthlyFinancialActivity({ month: today().slice(0, 7), page: 1, limit: 100 }, f.scope);
    expect([activity.summary.netFinancialChange, activity.summary.advanceReceived, activity.summary.advancesApplied, activity.summary.advanceHeld?.USD])
      .toEqual(['20.00', '30.00', '10.00', '20.00']);
  });
  it('keeps branch treasury history in place and moves advances with a same-branch customer merge', async () => {
    const { CustomerBranchTransferService }=await import('../customers/customer-branch-transfer.service.js');
    expect((await CustomerBranchTransferService.preview(customerId,f.foreignBranch.id)).blocker?.code).toBe('CUSTOMER_TREASURY_HISTORY');
    const source=await f.db.customer.findUniqueOrThrow({where:{id:customerId}});
    const keep=await f.db.customer.create({data:{branchId:f.branch.id,name:source.name,phone:randomUUID(),createdBy:f.admin.id}});
    const { CustomerMergeService }=await import('../customers/customer-merge.service.js');
    await CustomerMergeService.merge(keep.id,{mergeCustomerId:customerId,balance:'ADD_BOTH'},{userId:f.admin.id,role:'ADMIN'});
    const summary=await CustomerFinancialSummaryService.getCustomerFinancialSummary(keep.id,{includeCancelled:false,includePayments:false,paymentLimit:10,debtLimit:10,planLimit:10});
    expect([summary.summary.totalOutstanding,summary.summary.advanceHeld.USD]).toEqual(['20.00','20.00']);
  },60000);
});
