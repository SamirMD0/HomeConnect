import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DebtsService } from '../financial/debts/debts.service';
import { DebtsRepository } from '../financial/debts/debts.repository';
import { SupplierTransactionsService } from '../suppliers/transactions/supplier-transactions.service';
import { TreasuryService } from './treasury.service';
import { treasuryChecks } from '../maintenance/invariants/treasury-invariants';
import { treasuryBalances, treasuryMovements, treasuryReconciliation } from './treasury-reports';

describe.runIf(treasuryDbEnabled)('treasury reports and independent invariant diagnostics', () => {
  let f: TreasuryFixture;
  let customerId: string, paymentId: string, paymentVoucherId: string, employeeBox: string, supplierId: string, supplierPaymentId: string;
  const today = () => todayInBusinessTimezone();
  const actor = () => ({ userId: f.admin.id, role: 'ADMIN' });
  const period = () => ({ from: today(), to: today() });
  const checks = () => treasuryChecks(f.db, { branchIds: f.ownedBranchIds });
  beforeEach(async () => {
    f = await treasuryFixture();
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic report customer', phone: randomUUID(), createdBy: f.admin.id } })).id;
    const debt = await DebtsService.createDebt(customerId, { amount: '1000', description: 'Synthetic report obligation', dueDate: '2099-01-01' }, actor());
    await DebtsService.recordDebtPayment(debt.id, { amount: '100', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID() }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { branchId: f.branch.id } });
    employeeBox = voucher.toBoxId!; paymentId = voucher.sourceId; paymentVoucherId = voucher.id;
    supplierId = (await f.db.supplier.create({ data: { branchId: f.branch.id, name: 'Synthetic report supplier', phone: randomUUID(), createdById: f.admin.id } })).id;
    supplierPaymentId = (await SupplierTransactionsService.create(supplierId, { type: 'SUPPLIER_PAYMENT', amount: '30', currency: 'USD', paymentMethod: 'CASH_USD', transactionDate: today(), description: 'Synthetic payout' }, actor(), {}, f.scope)).id;
  }, 60000);
  afterEach(async () => { await f.close(); }, 60000);

  async function refund(post = false) {
    const date = new Date(`${today()}T00:00:00Z`);
    return runFinancialTransaction(async tx => {
      const sale = await tx.salesOrder.create({ data: { branchId: f.branch.id, customerId, orderNumber: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: date, totalAmount: '20', itemsSubtotal: '20', paidAmount: '20', remainingAmount: '0', baseSubtotal: '20', baseTotalAmount: '20', basePaidAmount: '20', baseRemainingAmount: '0', createdById: f.admin.id } });
      const header = await tx.salesReturn.create({ data: { branchId: f.branch.id, customerId, salesOrderId: sale.id, returnNumber: randomUUID(), sequence: 1, returnDate: date, reason: 'Synthetic report refund', windowDaysSnapshot: 14, returnDeadlineSnapshot: date,
        currency: 'USD', exchangeRate: '1', subtotalExVat: '20', vatAmount: '0', totalIncVat: '20', baseSubtotalExVat: '20', baseVatAmount: '0', baseTotalIncVat: '20', receivableReliefAmount: '0', baseReceivableReliefAmount: '0', refundableAmount: '20', baseRefundableAmount: '20', refundMethod: 'CASH_OUT', idempotencyKey: randomUUID(), requestFingerprint: randomUUID(), processedById: f.employee.id, processedByName: 'Synthetic employee', processedByUsername: 'Synthetic employee' } });
      const row = await tx.cashRefund.create({ data: { branchId: f.branch.id, customerId, salesReturnId: header.id, amount: '20', currency: 'USD', exchangeRate: '1', baseAmount: '20', processedById: f.employee.id, processedByName: 'Synthetic employee', processedByUsername: 'Synthetic employee', reason: 'Synthetic refund' } });
      if (post) await TreasuryService.refund(tx, row, today());
      return row;
    });
  }

  it('passes all eight checks on correct source, voucher and entry data without changing rows', async () => {
    await refund(true);
    const before = [await f.db.treasuryVoucher.count(), await f.db.treasuryEntry.count(), await f.db.adminVerificationLog.count()];
    const report = await checks();
    expect(report).toHaveLength(8); expect(report.every(check => check.status === 'OK')).toBe(true);
    const reconciliation = await runFinancialTransaction(tx => treasuryReconciliation(tx, f.admin.id, f.scope, period()));
    expect(reconciliation.unmatchedCount).toBe(0); expect(reconciliation.trackedSourceCount).toBe(3);
    expect(reconciliation.documentNetUsd).toBe('50.00');
    expect([await f.db.treasuryVoucher.count(), await f.db.treasuryEntry.count(), await f.db.adminVerificationLog.count()]).toEqual(before);
  });

  it('finds a corrupted cached box balance independently of entries', async () => {
    await f.db.cashBox.update({ where: { id: employeeBox }, data: { balance: { increment: 1 } } });
    expect((await checks()).find(check => check.key === 'TREASURY_BOX_EQUALS_ENTRIES')!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ boxId: employeeBox })]));
  });

  it('finds a missing voucher entry even when the cached balance has been made consistent with it', async () => {
    await f.db.treasuryEntry.deleteMany({ where: { voucherId: paymentVoucherId } });
    await f.db.cashBox.update({ where: { id: employeeBox }, data: { balance: '0' } });
    const report = await checks();
    expect(report.find(check => check.key === 'TREASURY_BOX_EQUALS_ENTRIES')!.count).toBe(0);
    expect(report.find(check => check.key === 'TREASURY_VOUCHER_ENTRIES')!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ voucherId: paymentVoucherId })]));
  });

  it('finds duplicate live customer vouchers and a missing customer voucher', async () => {
    await runFinancialTransaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.employee.id, businessDate: today(), sourceType: 'CUSTOMER_PAYMENT', sourceId: paymentId, sourceRevision: 999, amount: '100', currency: 'USD', exchangeRate: '1', method: 'CASH' }));
    const missing = await f.db.payment.create({ data: { branchId: f.branch.id, customerId, totalAmount: '1', baseAmount: '1', paymentDate: new Date(`${today()}T00:00:00Z`), paymentMethod: 'CASH', createdById: f.admin.id } });
    const bad = (await checks()).find(check => check.key === 'TREASURY_CUSTOMER_PAYMENT_LIFECYCLE')!;
    expect(bad.rows).toEqual(expect.arrayContaining([expect.objectContaining({ paymentId }), expect.objectContaining({ paymentId: missing.id })]));
    expect((await runFinancialTransaction(tx => treasuryReconciliation(tx, f.admin.id, f.scope, period()))).unmatchedCount).toBe(2);
  });

  it('finds a voucher whose business source does not exist', async () => {
    const orphan = await runFinancialTransaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.employee.id, businessDate: today(), sourceType: 'CUSTOMER_PAYMENT', sourceId: randomUUID(), amount: '1', currency: 'USD', exchangeRate: '1', method: 'CASH' }));
    expect((await checks()).find(check => check.key === 'TREASURY_VOUCHER_ENTRIES')!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ voucherId: orphan.id })]));
  });

  it('finds source snapshots changed without replacing their vouchers', async () => {
    await f.db.payment.update({ where: { id: paymentId }, data: { totalAmount: '101', baseAmount: '101' } });
    await f.db.supplierTransaction.update({ where: { id: supplierPaymentId }, data: { amount: '31', baseAmount: '31' } });
    const report = await checks();
    expect(report.find(check => check.key === 'TREASURY_CUSTOMER_PAYMENT_LIFECYCLE')!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ paymentId })]));
    expect(report.find(check => check.key === 'TREASURY_SUPPLIER_PAYMENT_LIFECYCLE')!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ transactionId: supplierPaymentId })]));
  });

  it('finds missing refund/payout vouchers and a removed supplier payout without its reversal', async () => {
    const missingRefund = await refund();
    const missingSupplier = await f.db.supplierTransaction.create({ data: { branchId: f.branch.id, supplierId, type: 'SUPPLIER_PAYMENT', direction: 'DECREASE_OWED', paymentMethod: 'CASH_USD', amount: '1', baseAmount: '1', transactionDate: new Date(`${today()}T00:00:00Z`), description: 'Synthetic missing voucher', createdById: f.admin.id } });
    await f.db.supplierTransaction.update({ where: { id: supplierPaymentId }, data: { status: 'REMOVED' } });
    const report = await checks();
    expect(report.find(check => check.key === 'TREASURY_CASH_REFUND_VOUCHERS')!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ refundId: missingRefund.id })]));
    expect(report.find(check => check.key === 'TREASURY_SUPPLIER_PAYMENT_LIFECYCLE')!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ transactionId: missingSupplier.id }), expect.objectContaining({ transactionId: supplierPaymentId })]));
  });

  it('rejects an impossible opened negative balance and lists pending ages and open shortages', async () => {
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: employeeBox, businessDate: today(), countedBalance: '100' }));
    await expect(f.db.cashBox.update({ where: { id: employeeBox }, data: { balance: '-1' } })).rejects.toThrow();
    await runFinancialTransaction(tx => TreasuryService.transfer(tx, { branchId: f.branch.id, userId: f.employee.id, fromBoxId: employeeBox, toBoxId: f.cashUsd.id, amount: '10', businessDate: today(), requestId: randomUUID() }));
    await runFinancialTransaction(tx => TreasuryService.closeDay(tx, { branchId: f.branch.id, userId: f.employee.id, boxId: employeeBox, businessDate: today(), countedBalance: '90', reason: 'Synthetic shortage' }));
    const report = await checks();
    expect(report.find(check => check.key === 'TREASURY_OPENED_NEGATIVE_BOXES')!.count).toBe(0);
    const pending = report.find(check => check.key === 'TREASURY_PENDING_HANDOVERS')!;
    expect(pending.status).toBe('HAS_EXCEPTIONS'); expect(Number(pending.rows[0].ageHours)).toBeGreaterThanOrEqual(0);
    expect(report.find(check => check.key === 'TREASURY_OPEN_SHORTAGES')!.rows[0].userId).toBe(f.employee.id);
  });

  it('values native balances at today rate while preserving each voucher USD snapshot', async () => {
    const rates: string[] = [];
    try {
      rates.push((await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000', effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } })).id);
      const receipt = await runFinancialTransaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.employee.id, businessDate: today(), sourceType: 'TEST_FX', sourceId: randomUUID(), amount: '9000000', currency: 'LBP', exchangeRate: '90000', method: 'CASH' }));
      rates.push((await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '180000', effectiveFrom: new Date(Date.now() - 1000), createdById: f.admin.id } })).id);
      const result = await runFinancialTransaction(tx => treasuryBalances(tx, f.admin.id, f.scope));
      expect(result.nativeTotals).toEqual({ USD: '70.00', LBP: '9000000' });
      expect(result.usdTotalAtTodaysRate).toBe('120.00'); expect(result.valuationLabel).toMatch(/today/i);
      expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: receipt.id } })).baseUsd.toFixed(2)).toBe('100.00');
    } finally { await f.db.exchangeRate.deleteMany({ where: { id: { in: rates } } }); }
  });

  it('shows historical and import exclusions rather than fabricating matching vouchers', async () => {
    for (const exclusion of ['HISTORICAL', 'CUSTOMER_IMPORT']) await runFinancialTransaction(tx => DebtsRepository.createPayment(tx, { customerId, totalAmount: new Prisma.Decimal('10'), paymentDate: new Date(`${today()}T00:00:00Z`), paymentMethod: 'CASH', createdById: f.admin.id, treasuryExcludedReason: exclusion }));
    await f.db.supplierTransaction.create({ data: { branchId: f.branch.id, supplierId, type: 'SUPPLIER_PAYMENT', direction: 'DECREASE_OWED', amount: '5', baseAmount: '5', transactionDate: new Date(`${today()}T00:00:00Z`), description: 'Synthetic historical payout', createdById: f.admin.id, treasuryExcludedReason: 'HISTORICAL' } });
    const result = await runFinancialTransaction(tx => treasuryReconciliation(tx, f.admin.id, f.scope, period()));
    expect(result.excludedSourceCount).toBe(3); expect(result.unmatchedCount).toBe(0); expect(result.trackedSourceCount).toBe(2);
    expect((await checks()).every(check => check.status === 'OK')).toBe(true);
  });

  it('does not count both transfer entries as external cash flow and scopes staff reports', async () => {
    const pending = await runFinancialTransaction(tx => TreasuryService.transfer(tx, { branchId: f.branch.id, userId: f.employee.id, fromBoxId: employeeBox, toBoxId: f.cashUsd.id, amount: '80', businessDate: today(), requestId: randomUUID() }));
    await runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, { branchId: f.branch.id, userId: f.admin.id, voucherId: pending.id, decision: 'CONFIRM' }));
    const report = await runFinancialTransaction(tx => treasuryMovements(tx, f.admin.id, f.scope, period()));
    expect(report.groups.find(row => row.type === 'TRANSFER' && row.currency === 'USD')).toMatchObject({ moneyIn: '80.00', moneyOut: '80.00', net: '0.00', voucherCount: 1 });
    expect(report.nativeTotals.USD.net).toBe('70.00');
    const staff = await runFinancialTransaction(tx => treasuryBalances(tx, f.employee.id, f.scope));
    expect(staff.boxes.map(box => box.id)).toEqual([employeeBox]); expect(staff.nativeTotals.USD).toBe('20.00');
    await expect(runFinancialTransaction(tx => treasuryReconciliation(tx, f.employee.id, f.scope, period()))).rejects.toMatchObject({ statusCode: 403 });
  });
});
