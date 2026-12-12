import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { DebtsService } from '../financial/debts/debts.service';
import { CustomerFinancialSummaryService } from '../financial/customer-summary/customer-financial-summary.service';
import { CustomerStatementService } from '../financial/customer-statement/customer-statement.service';
import { SupplierTransactionsRepository } from '../suppliers/transactions/supplier-transactions.repository';
import { SuppliersService } from '../suppliers/suppliers/suppliers.service';
import { SupplierStatementService } from '../suppliers/statement/supplier-statement.service';
import { SupplierPayablesService } from '../suppliers/payables/supplier-payables.service';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { ReportRowsService } from '../reports/rows/report-rows.service';

describe.runIf(treasuryDbEnabled)('FX book relief and supplier native balances', () => {
  let f: TreasuryFixture;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => { f = await treasuryFixture();
    await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '100000', effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
  });
  afterEach(async () => { await f.db.exchangeRate.deleteMany({ where: { createdById: f.admin.id } }); await f.close(); });
  it('stores new payment FX, clears native debt and USD readers, and leaves historical snapshots NULL', async () => {
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'FX synthetic', phone: randomUUID(), createdBy: f.admin.id } });
    const debt = await f.db.debt.create({ data: { branchId: f.branch.id, customerId: customer.id, description: 'Old LBP book debt', originalAmount: '9000000',
      currency: 'LBP', exchangeRate: '90000', baseOriginalAmount: '100', dueDate: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    await DebtsService.recordDebtPayment(debt.id, { amount: '9000000', currency: 'LBP', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID() }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    const allocation = await f.db.paymentAllocation.findFirstOrThrow({ where: { debtId: debt.id } });
    expect(allocation.fxDifferenceUsd?.toFixed(2)).toBe('-10.00');
    const summary = await CustomerFinancialSummaryService.getCustomerFinancialSummary(customer.id, { includeCancelled: false, includePayments: false, paymentLimit: 10, debtLimit: 10, planLimit: 10 });
    expect(summary.summary.totalOutstanding).toBe('0.00');
    const statement = await CustomerStatementService.get(customer.id, { from: '2020-01-01', to: today() });
    expect([statement.closingBalance, statement.aging.total]).toEqual(['0.00', '0.00']);
    await f.db.paymentAllocation.update({ where: { id: allocation.id }, data: { fxDifferenceUsd: null } });
    expect((await f.db.paymentAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).fxDifferenceUsd).toBeNull();
  });
  it('saves supplier opening FX and shows zero LBP and zero USD across readers', async () => {
    const supplier = await f.db.supplier.create({ data: { branchId: f.branch.id, name: 'FX supplier', phone: randomUUID(), createdById: f.admin.id } });
    await f.db.supplierTransaction.create({ data: { branchId: f.branch.id, supplierId: supplier.id, type: 'SUPPLIER_DEBT', direction: 'INCREASE_OWED', amount: '9000000',
      currency: 'LBP', exchangeRate: '90000', baseAmount: '100', transactionDate: new Date('2020-01-01'), description: 'Old debt', createdById: f.admin.id } });
    const payment = await runFinancialTransaction(tx => SupplierTransactionsRepository.create({ supplierId: supplier.id, type: 'SUPPLIER_PAYMENT', direction: 'DECREASE_OWED',
      paymentMethod: 'BANK_TRANSFER', treasuryBoxId: undefined, treasuryExcludedReason: 'Synthetic historical FX fixture', amount: '9000000', currency: 'LBP', exchangeRate: '100000', baseAmount: '90',
      transactionDate: new Date(`${today()}T00:00:00Z`), description: 'New rate payment', createdById: f.admin.id }, tx));
    expect([payment.fxOpeningRate?.toFixed(6), payment.fxDifferenceUsd?.toFixed(2)]).toEqual(['90000.000000', '-10.00']);
    const summary = await SuppliersService.summary(supplier.id, f.scope);
    expect([summary.balance, summary.balanceByCurrency.LBP]).toEqual(['0.00', '0']);
    const statement = await SupplierStatementService.get(supplier.id, { from: '2019-01-01', to: today() }, f.scope);
    expect([statement.closingBalance, statement.closingBalanceByCurrency.LBP]).toEqual(['0.00', '0']);
    expect((await SupplierPayablesService.get(today(), f.scope)).summary.totalPayables).toBe('0.00');
    const integrity = await ReportRowsService.get('suppliers-financial-integrity', { period: 'thisMonth' }, undefined, f.scope);
    expect((integrity.data.rows as Array<{ status: string }>)[0].status).toBe('OK');
  });
});
