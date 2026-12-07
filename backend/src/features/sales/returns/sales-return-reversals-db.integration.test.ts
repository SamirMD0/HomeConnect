import { PrismaClient, SalesReturnRefundMethod, SalesReturnStockDisposition, StockMovementType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { branchFixture } from '../../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../../test/database';
import { daysAgo, ReturnPolicyFixture } from '../../../test/return-policy-fixture';
import { CustomerStatementService } from '../../financial/customer-statement/customer-statement.service';
import { DebtsService } from '../../financial/debts/debts.service';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { LedgerInvariantsService } from '../../maintenance/invariants/ledger-invariants';
import { ReportsMetricsRepository } from '../../reports/metrics/reports-metrics.repository';
import { SalesOrdersService } from '../sales-orders/sales-orders.service';
import { SalesReturnRequestsService } from './sales-return-requests.service';
import { SalesReturnReversalsService, type ReverseReturnInput } from './sales-return-reversals.service';

const describeDb = process.env.RUN_SALES_RETURN_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const db = new PrismaClient();
let fx: ReturnPolicyFixture;
type Sale = Awaited<ReturnType<ReturnPolicyFixture['sale']>>;

const stock = async (productId: string) => (await db.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;
const orderStatus = async (id: string) => (await db.salesOrder.findUniqueOrThrow({ where: { id } })).fulfillmentStatus;
async function post(sale: Sale, overrides: Parameters<ReturnPolicyFixture['input']>[1] = {}, user = fx.accountant) {
  const result = await SalesReturnRequestsService.submit(sale.orderId, fx.input(sale.itemId, overrides), user, {}, await fx.scope());
  if (result.outcome !== 'POSTED') throw new Error('expected a posted return');
  return result.salesReturn;
}
const reverse = async (id: string, overrides: Partial<ReverseReturnInput> = {}, user: { userId: string; role: string } = fx.admin) =>
  SalesReturnReversalsService.reverse(id, { reason: 'Accountant posted it by mistake', ...overrides }, user, {}, await fx.scope());
const debtRemaining = async (debtId: string) => (await DebtsService.getDebt(debtId)).remainingBalance;
async function move(productId: string, type: StockMovementType, change: number) {
  const branchId = (await fx.scope()).branchIds[0];
  const before = await stock(productId);
  await db.product.update({ where: { id: productId }, data: { stockQuantity: before + change } });
  await db.productBranchStock.update({ where: { productId_branchId: { productId, branchId } }, data: { quantity: before + change } });
  await db.stockMovement.create({ data: { productId, branchId, movementType: type, quantityChange: change, quantityBefore: before, quantityAfter: before + change, reason: 'Later movement', createdById: fx.admin.userId, createdAt: new Date(Date.now() + 1000) } });
}

describeDb('sales return review and reversal (section 12.3)', () => {
  beforeEach(async () => { fx = new ReturnPolicyFixture(db); await fx.setup({ perReturn: '1000', daily: '5000' }); });
  afterEach(async () => fx.cleanup(), 30_000);
  afterAll(() => db.$disconnect());

  it('restores stock, debt, order and report totals exactly, and keeps both documents', async () => {
    const sale = await fx.sale({ quantity: 2, unitPrice: 100, debt: 150 });
    const today = todayInBusinessTimezone();
    const reportNet = async () => {
      const { returns } = await ReportsMetricsRepository.load({ from: today, to: today } as never, await fx.scope());
      const sum = (pick: (row: (typeof returns)[number]) => unknown, rows = returns) => rows.reduce((total, row) => total + Number(pick(row)), 0);
      return { returned: sum((row) => row.baseTotalIncVat), cash: sum((row) => row.baseRefundableAmount, returns.filter((row) => row.refundMethod === 'CASH_OUT')) };
    };
    const reportBefore = await reportNet();
    const posted = await post(sale, { quantity: 2 });
    expect(await debtRemaining(sale.debtId!)).toBe('0.00');
    expect(await reportNet()).toEqual({ returned: reportBefore.returned + 200, cash: reportBefore.cash + 50 });

    const reversal = await reverse(posted.id, { cashRefundRecovered: true });
    expect(reversal).toMatchObject({
      returnNumber: `${posted.returnNumber}-REV`, totalIncVat: '-200.00', receivableReliefAmount: '-150.00', refundableAmount: '-50.00',
      refundMethod: 'CASH_OUT', cashRefundRecovered: true, reversesReturn: { id: posted.id },
    });
    expect(await stock(sale.productId)).toBe(0);
    expect(await debtRemaining(sale.debtId!)).toBe('150.00');
    expect((await db.debt.findUniqueOrThrow({ where: { id: sale.debtId! } })).status).toBe('UNPAID');
    expect(await orderStatus(sale.orderId)).toBe('DELIVERED');
    expect(await reportNet()).toEqual(reportBefore);
    expect((await CustomerStatementService.get(fx.customerId, { from: todayInBusinessTimezone(), to: todayInBusinessTimezone() })).closingBalance).toBe('150.00');

    const documents = await db.salesReturn.findMany({ where: { salesOrderId: sale.orderId }, orderBy: { sequence: 'asc' } });
    expect(documents.map((row) => row.returnNumber)).toEqual([posted.returnNumber, reversal.returnNumber]);
    expect(documents[0].totalIncVat.toFixed(2)).toBe('200.00');
    expect(documents[0]).toMatchObject({ reviewStatus: 'REVIEWED', reviewedById: fx.admin.userId });
    expect(await db.salesAudit.count({ where: { salesOrderId: sale.orderId, action: 'REVERSE_RETURN' } })).toBe(1);

    const order = await SalesOrdersService.get(sale.orderId);
    expect(order.items[0]).toMatchObject({ returnedQuantity: 0, remainingReturnableQuantity: 2 });
    const report = await LedgerInvariantsService.getReport(db);
    const flagged = JSON.stringify(report.checks.map((check) => check.rows));
    for (const id of [sale.productId, fx.customerId, sale.orderId, sale.debtId!]) expect(flagged).not.toContain(id);
  }, 60_000);

  it('lets the same units be returned again after a reversal', async () => {
    const sale = await fx.sale({ quantity: 3, unitPrice: 33 });
    const first = await post(sale, { quantity: 2 });
    await reverse(first.id, { cashRefundRecovered: true });
    expect((await post(sale, { quantity: 3 })).totalIncVat).toBe('99.00');
    expect(await orderStatus(sale.orderId)).toBe('RETURNED');
    expect(await stock(sale.productId)).toBe(3);
  }, 30_000);

  it('reverses one of two partial returns and leaves the order partially returned', async () => {
    const sale = await fx.sale({ quantity: 3, unitPrice: 50, debt: 150 });
    const first = await post(sale, { refundMethod: SalesReturnRefundMethod.NONE });
    await post(sale, { refundMethod: SalesReturnRefundMethod.NONE });
    await reverse(first.id);
    expect(await orderStatus(sale.orderId)).toBe('PARTIALLY_RETURNED');
    expect(await debtRemaining(sale.debtId!)).toBe('100.00');
    expect((await db.debt.findUniqueOrThrow({ where: { id: sale.debtId! } })).status).toBe('PARTIALLY_PAID');
  }, 30_000);

  it('restores installment relief on the same installments', async () => {
    const sale = await fx.sale({ unitPrice: 100, debt: 100 });
    const branchId = await branchFixture(db);
    const planId = randomUUID();
    await db.salesOrder.update({ where: { id: sale.orderId }, data: { debtId: null, settlement: 'INSTALLMENT' } });
    await db.installmentPlan.create({ data: {
      branchId, id: planId, customerId: fx.customerId, description: 'Policy plan', totalAmount: '100', baseTotalAmount: '100', startDate: daysAgo(0), installmentCount: 2, createdById: fx.admin.userId,
      installments: { create: [1, 2].map((installmentNumber) => ({ installmentNumber, dueDate: daysAgo(-30 * installmentNumber), amountDue: '50', baseAmountDue: '50' })) },
    } });
    await db.salesOrder.update({ where: { id: sale.orderId }, data: { installmentPlanId: planId } });
    const posted = await post(sale, { refundMethod: SalesReturnRefundMethod.NONE });
    expect((await db.installmentPlan.findUniqueOrThrow({ where: { id: planId } })).status).toBe('COMPLETED');
    await reverse(posted.id);
    const plan = await db.installmentPlan.findUniqueOrThrow({ where: { id: planId }, include: { installments: { include: { returnAllocations: true } } } });
    expect(plan.status).toBe('ACTIVE');
    for (const installment of plan.installments) {
      expect(installment).toMatchObject({ status: 'PENDING', paidDate: null });
      expect(installment.returnAllocations.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(0);
    }
  }, 30_000);

  it('blocks a reversal when the returned unit was sold again, even after a new delivery', async () => {
    const sale = await fx.sale();
    const posted = await post(sale);
    await move(sale.productId, StockMovementType.SALE_FULFILLMENT, -1);
    await expect(reverse(posted.id, { cashRefundRecovered: true })).rejects.toThrow('already sold again');
    await move(sale.productId, StockMovementType.MANUAL_ADD, 5);
    await expect(reverse(posted.id, { cashRefundRecovered: true })).rejects.toMatchObject({ statusCode: 409 });
    expect(await orderStatus(sale.orderId)).toBe('RETURNED');
    expect(await db.salesReturn.count({ where: { salesOrderId: sale.orderId } })).toBe(1);
  }, 30_000);

  it('allows a reversal when only older stock was sold, or the later sale was cancelled', async () => {
    const older = await fx.sale({ stockAfterSale: 4 });
    const first = await post(older);
    await move(older.productId, StockMovementType.SALE_FULFILLMENT, -3);
    await reverse(first.id, { cashRefundRecovered: true });
    expect(await stock(older.productId)).toBe(1);

    const cancelled = await fx.sale();
    const second = await post(cancelled);
    await move(cancelled.productId, StockMovementType.SALE_FULFILLMENT, -1);
    await move(cancelled.productId, StockMovementType.SALE_CANCEL_RESTORE, 1);
    await reverse(second.id, { cashRefundRecovered: true });
    expect(await stock(cancelled.productId)).toBe(0);
  }, 30_000);

  it('moves no stock for a damaged line', async () => {
    const sale = await fx.sale();
    const posted = await post(sale, { stockDisposition: SalesReturnStockDisposition.DAMAGED }, fx.admin);
    await reverse(posted.id, { cashRefundRecovered: true });
    expect(await stock(sale.productId)).toBe(0);
    expect(await db.stockMovement.count({ where: { productId: sale.productId, movementType: StockMovementType.SALE_RETURN_REVERSAL } })).toBe(0);
  }, 30_000);

  it('asks about refunded cash, and keeps unrecovered cash counted as paid out', async () => {
    const sale = await fx.sale();
    const posted = await post(sale);
    await expect(reverse(posted.id)).rejects.toMatchObject({ statusCode: 400 });
    await expect(reverse(posted.id, { cashRefundRecovered: false })).rejects.toMatchObject({ statusCode: 400 });
    const reversal = await reverse(posted.id, { cashRefundRecovered: false, cashRefundNote: 'Customer kept the cash' });
    expect(reversal).toMatchObject({ refundMethod: 'NONE', cashRefundRecovered: false, cashRefundNote: 'Customer kept the cash' });
    const cashOut = await db.salesReturn.aggregate({ where: { salesOrderId: sale.orderId, refundMethod: 'CASH_OUT' }, _sum: { baseRefundableAmount: true } });
    expect(cashOut._sum.baseRefundableAmount?.toFixed(2)).toBe('100.00');
    expect(await db.cashRefund.count({ where: { salesReturnId: posted.id } })).toBe(1);
  }, 30_000);

  it('cancels unspent store credit and then refuses to spend it', async () => {
    const sale = await fx.sale();
    const posted = await post(sale, { refundMethod: SalesReturnRefundMethod.STORE_CREDIT });
    await reverse(posted.id);
    const credit = await db.customerCredit.findFirstOrThrow({ where: { salesReturnId: posted.id } });
    expect(credit).toMatchObject({ cancelledById: fx.admin.userId });
    const target = await fx.sale({ debt: 100 });
    await expect(applyCredit(credit.id, target)).rejects.toThrow('cancelled by a return reversal');
  }, 30_000);

  it('blocks a reversal once the store credit was spent', async () => {
    const sale = await fx.sale();
    const posted = await post(sale, { refundMethod: SalesReturnRefundMethod.STORE_CREDIT });
    await applyCredit(posted.customerCredit!.id, await fx.sale({ debt: 100 }));
    await expect(reverse(posted.id)).rejects.toThrow('already spent');
    expect(await stock(sale.productId)).toBe(1);
  }, 30_000);

  it('reverses once only, and only by an admin', async () => {
    const sale = await fx.sale();
    const posted = await post(sale);
    await expect(reverse(posted.id, { cashRefundRecovered: true }, fx.accountant)).rejects.toMatchObject({ statusCode: 403 });
    await expect(reverse(posted.id, { cashRefundRecovered: true }, { ...fx.accountant, role: 'ADMIN' })).rejects.toMatchObject({ statusCode: 403 });
    const results = await Promise.allSettled([1, 2].map(() => reverse(posted.id, { cashRefundRecovered: true })));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await stock(sale.productId)).toBe(0);
    const reversal = await db.salesReturn.findFirstOrThrow({ where: { reversesReturnId: posted.id } });
    await expect(reverse(reversal.id, { cashRefundRecovered: true })).rejects.toThrow('cannot be reversed');
  }, 30_000);

  it('lists accountant returns for review, and marks them reviewed', async () => {
    const sale = await fx.sale();
    const posted = await post(sale);
    await post(await fx.sale(), {}, fx.admin);
    const mine = async (status?: 'PENDING_REVIEW' | 'REVIEWED') =>
      (await SalesReturnReversalsService.reviewList(status, await fx.scope())).filter((row) => row.customer?.id === fx.customerId);
    expect(await mine('PENDING_REVIEW')).toEqual([expect.objectContaining({ id: posted.id, processedByName: 'Policy ACCOUNTANT', totalIncVat: '100.00' })]);
    await SalesReturnReversalsService.markReviewed(posted.id, fx.admin, await fx.scope());
    expect(await mine('PENDING_REVIEW')).toEqual([]);
    expect(await mine('REVIEWED')).toEqual([expect.objectContaining({ id: posted.id, reviewedByName: 'Policy ADMIN', reversal: null })]);
    await expect(SalesReturnReversalsService.markReviewed(posted.id, fx.admin, await fx.scope())).rejects.toMatchObject({ statusCode: 409 });
  }, 30_000);

  it('refuses in the database a negative line on a normal return', async () => {
    const posted = await post(await fx.sale());
    await expect(db.salesReturnItem.updateMany({ where: { salesReturnId: posted.id }, data: { quantity: -1, totalIncVat: '-100', subtotalExVat: '-100', baseTotalIncVat: '-100', baseSubtotalExVat: '-100' } })).rejects.toThrow('must be positive');
  }, 30_000);
});

async function applyCredit(customerCreditId: string, target: Sale) {
  return db.customerCreditApplication.create({ data: {
    customerCreditId, customerId: fx.customerId, salesOrderId: target.orderId, debtId: target.debtId, amount: '10', baseAmount: '10', exchangeRate: '1',
    idempotencyKey: randomUUID(), requestFingerprint: 'x', appliedById: fx.admin.userId, appliedByName: 'Policy ADMIN', appliedByUsername: 'x', reason: 'Spend credit',
  } });
}
