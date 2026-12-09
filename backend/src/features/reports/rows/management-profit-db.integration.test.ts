import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../app';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../../test/treasury-fixture';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { TreasuryService } from '../../treasury/treasury.service';
import { recordExpense, reverseExpense } from '../../treasury/expenses';
import { recordCurrencyExchange } from '../../treasury/currency-exchanges';
import { ReportRowsService } from './report-rows.service';
import { getPeriodProfit } from '../shared/period-profit';
import { resolveReportsPeriod } from '../shared/reports-period';

vi.unmock('../../../lib/user-session-status');
describe.runIf(treasuryDbEnabled)('management profit and loss', () => {
  let f: TreasuryFixture;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => { f = await treasuryFixture();
    await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000', effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    for (const [boxId, countedBalance] of [[f.cashUsd.id, '1000'], [f.cashLbp.id, '0']]) await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId, countedBalance, businessDate: today() }));
  }, 60000);
  afterEach(async () => {
    if (!f) return;
    await f.db.salesOrderStockFulfillment.deleteMany({ where: { createdById: f.admin.id } });
    await f.db.stockMovement.deleteMany({ where: { createdById: f.admin.id } });
    await f.db.salesReturnItem.updateMany({ where: { salesReturn: { branchId: f.branch.id } }, data: { productId: null } });
    await f.db.salesOrderItem.updateMany({ where: { salesOrder: { branchId: f.branch.id } }, data: { productId: null } });
    await f.db.product.deleteMany({ where: { createdById: f.admin.id } });
    await f.db.exchangeRate.deleteMany({ where: { createdById: f.admin.id } }); await f.close();
  }, 60000);
  const expense = async (seedKey: string, amount = '100') => runFinancialTransaction(async tx => recordExpense(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id,
    categoryId: (await tx.expenseCategory.findUniqueOrThrow({ where: { seedKey } })).id, amount, currency: 'USD', businessDate: today(), note: 'Synthetic management expense', requestId: randomUUID() }));

  it('reuses sales and saved-cost totals, subtracts damaged return loss and rent, adds FX, and excludes owner cash', async () => {
    const order = await f.db.salesOrder.create({ data: { branchId: f.branch.id, orderNumber: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: new Date(`${today()}T00:00:00Z`),
      fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', settlement: 'NONE', itemsSubtotal: '1000', totalAmount: '1000', paidAmount: '1000', remainingAmount: '0',
      currency: 'USD', exchangeRate: '1', baseSubtotal: '1000', baseTotalAmount: '1000', basePaidAmount: '1000', baseRemainingAmount: '0', createdById: f.admin.id } });
    const item = await f.db.salesOrderItem.create({ data: { salesOrderId: order.id, productNameSnapshot: 'Synthetic appliance', quantity: 2, unitPrice: '500', lineTotal: '1000',
      baseUnitPrice: '500', baseLineTotal: '1000', taxRateSnapshot: '0', unitPriceExVat: '500', vatAmount: '0', lineTotalIncVat: '1000' } });
    const product = await f.db.product.create({ data: { sku: randomUUID(), model: 'TEST', name: 'Synthetic appliance', createdById: f.admin.id } });
    await f.db.salesOrderItem.update({ where: { id: item.id }, data: { productId: product.id } });
    const movement = await f.db.stockMovement.create({ data: { branchId: f.branch.id, productId: product.id, movementType: 'SALE_FULFILLMENT', quantityChange: -2, quantityBefore: 2, quantityAfter: 0,
      costUsd: '-400', unitCostUsd: '200', costBasis: 'ACTUAL', createdById: f.admin.id, reason: 'Synthetic saved sale cost' } });
    await f.db.salesOrderStockFulfillment.create({ data: { salesOrderId: order.id, salesOrderItemId: item.id, productId: product.id, quantity: 2, stockMovementId: movement.id,
      costUsd: '400', unitCostUsd: '200', costBasis: 'ACTUAL', createdById: f.admin.id } });
    const returned = await f.db.salesReturn.create({ data: { branchId: f.branch.id, returnNumber: randomUUID(), salesOrderId: order.id, sequence: 1, returnDate: new Date(`${today()}T00:00:00Z`), reason: 'Synthetic damaged return',
      windowDaysSnapshot: 14, returnDeadlineSnapshot: new Date(`${today()}T00:00:00Z`), currency: 'USD', exchangeRate: '1', subtotalExVat: '500', vatAmount: '0', totalIncVat: '500',
      baseSubtotalExVat: '500', baseVatAmount: '0', baseTotalIncVat: '500', receivableReliefAmount: '0', baseReceivableReliefAmount: '0', refundableAmount: '500', baseRefundableAmount: '500',
      refundMethod: 'CASH_OUT', idempotencyKey: randomUUID(), requestFingerprint: 'synthetic', processedById: f.admin.id, processedByName: f.admin.fullName, processedByUsername: f.admin.username } });
    await f.db.salesReturnItem.create({ data: { salesReturnId: returned.id, salesOrderItemId: item.id, quantity: 1, productNameSnapshot: 'Synthetic appliance', soldQuantitySnapshot: 2,
      unitPriceSnapshot: '500', discountAmount: '0', subtotalExVat: '500', vatAmount: '0', totalIncVat: '500', baseSubtotalExVat: '500', baseVatAmount: '0', baseTotalIncVat: '500',
      taxRateSnapshot: '0', stockDisposition: 'DAMAGED', costUsd: '200', unitCostUsd: '200', costBasis: 'ACTUAL', damagedLossUsd: '200' } });
    await expense('rent'); await expense('owner_withdrawal', '50'); await expense('capital_in', '25');
    await runFinancialTransaction(tx => recordCurrencyExchange(tx, { branchId: f.branch.id, userId: f.admin.id, fromBoxId: f.cashUsd.id, toBoxId: f.cashLbp.id,
      fromAmount: '100', toAmount: '9100000', businessDate: today(), reason: 'Synthetic FX gain', requestId: randomUUID() }));
    const report = await ReportRowsService.get('management-profit-loss', { period: 'today' }, undefined, f.scope);
    const summary = report.data.summary as Record<string, string>;
    const profit = await getPeriodProfit(resolveReportsPeriod({ period: 'today' }, today()), f.scope);
    expect([summary.netSales, summary.costOfGoods]).toEqual([profit.netSales, profit.costOfGoods]);
    expect([summary.losses, summary.expenses, summary.exchangeDifferences, summary.ownerWithdrawals, summary.capitalIn]).toEqual(['200.00', '100.00', '1.11', '50.00', '25.00']);
    expect(summary.netProfit).toBe('1.11'); // 500 net sales - 200 net COGS - 200 damage - 100 rent + 1.11 FX
    expect((report.data as { label: string }).label).toBe('Management report — not the official accounts');
    const csv = await ReportRowsService.exportCsv('management-profit-loss', { period: 'today' }, undefined, f.scope);
    expect(csv.csv).toContain('Management report');
    expect(csv.csv).toContain('Net profit');
  }, 60000);
  it('accounts for a reversal in its own period and restricts reads and export using the current admin role', async () => {
    const rent = await expense('rent');
    await runFinancialTransaction(tx => reverseExpense(tx, { branchId: f.branch.id, userId: f.admin.id, expenseId: rent.id, reason: 'Wrong bill' }));
    const report = await ReportRowsService.get('management-profit-loss', { period: 'today' }, undefined, f.scope);
    expect((report.data.summary as Record<string, string>).expenses).toBe('0.00');
    const token = jwt.sign({ userId: f.admin.id, role: 'ADMIN' }, process.env.JWT_SECRET!);
    const get = (suffix = '') => request(app).get(`/api/v1/reports/finance/profit-loss${suffix}`).set('Authorization', `Bearer ${token}`).set('X-Branch-Scope', f.branch.id);
    expect((await get()).status).toBe(200);
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'EMPLOYEE' } });
    expect((await get()).status).toBe(403); expect((await get('/export.csv')).status).toBe(403);
  }, 60000);
  it('includes an explicit staff shortage write-off once without moving cash again', async () => {
    const shortage = await f.db.staffShortage.create({ data: { branchId: f.branch.id, userId: f.employee.id, amount: '20', currency: 'USD', source: 'DAILY_CLOSE', sourceId: randomUUID(), reason: 'Synthetic shortage', createdById: f.admin.id } });
    const input = { branchId: f.branch.id, userId: f.admin.id, shortageId: shortage.id, businessDate: today(), reason: 'Admin accepts the loss' };
    const before = await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } });
    await runFinancialTransaction(tx => TreasuryService.writeOffShortage(tx, input));
    await runFinancialTransaction(tx => TreasuryService.writeOffShortage(tx, input));
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(before);
    const report = await ReportRowsService.get('management-profit-loss', { period: 'today' }, undefined, f.scope);
    expect((report.data.summary as Record<string, string>).losses).toBe('20.00');
    await expect(runFinancialTransaction(tx => TreasuryService.settleShortage(tx, { ...input, method: 'CASH' }))).rejects.toThrow(/written off/i);
  }, 60000);
});
