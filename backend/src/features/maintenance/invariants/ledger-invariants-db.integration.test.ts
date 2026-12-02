import { branchFixture } from '../../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../../test/database';
import { PrismaClient, StockMovementType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { LedgerInvariantsService, type InvariantKey, type LedgerInvariantReport } from './ledger-invariants';

const describeDatabase = process.env.RUN_FINANCIAL_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL)
  ? describe
  : describe.skip;
const prisma = new PrismaClient();

const ids = {
  user: randomUUID(),
  customer: randomUUID(),
  driftProduct: randomUUID(),
  cleanProduct: randomUUID(),
  trackedProduct: randomUUID(),
  cancelledOrder: randomUUID(),
  unsettledOrder: randomUUID(),
  creditOrder: randomUUID(),
  deliveredOrder: randomUUID(),
  deliveredItem: randomUUID(),
  cleanOrder: randomUUID(),
  cleanItem: randomUUID(),
  cleanFulfillment: randomUUID(),
  cleanSaleMovement: randomUUID(),
  orphanDebt: randomUUID(),
  renamedOrphanDebt: randomUUID(),
  linkedDebt: randomUUID(),
  salesReturn: randomUUID(),
  customerCredit: randomUUID(),
};

function rowsOf(report: LedgerInvariantReport, key: InvariantKey) {
  const found = report.checks.find((check) => check.key === key);
  if (!found) throw new Error(`Missing check ${key}`);
  return found;
}

function order(id: string, overrides: Record<string, unknown>) {
  return {
    id, orderNumber: `SO-INV-${id}`, customerId: ids.customer, salesChannel: 'SHOP_DIRECT' as const,
    orderDate: businessDateToPrisma(todayInBusinessTimezone()), fulfillmentStatus: 'CONFIRMED' as const,
    itemsSubtotal: '50.00', totalAmount: '50.00', paidAmount: '0.00', remainingAmount: '50.00',
    baseSubtotal: '50.00', baseTotalAmount: '50.00', basePaidAmount: '0.00', baseRemainingAmount: '50.00',
    createdById: ids.user, ...overrides,
  };
}

function item(id: string, salesOrderId: string, productId: string) {
  return {
    id, salesOrderId, productId, productNameSnapshot: 'Invariant Product', quantity: 1, unitPrice: '50.00', lineTotal: '50.00',
    baseUnitPrice: '50.00', baseLineTotal: '50.00', taxRateSnapshot: '0.000', unitPriceExVat: '50.00', vatAmount: '0.00', lineTotalIncVat: '50.00',
  };
}

describeDatabase('ledger invariant maintenance report', () => {
  let branchId: string;

  beforeAll(async () => {
    branchId = await branchFixture(prisma);
    const today = businessDateToPrisma(todayInBusinessTimezone());
    const yesterday = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await prisma.user.create({ data: { id: ids.user, username: `invariants-${ids.user}`, password: 'unused', fullName: 'Invariant Admin', role: 'ADMIN' } });
    await prisma.customer.create({ data: { branchId, id: ids.customer, name: 'Invariant Customer', phone: `inv-${ids.customer}`, createdBy: ids.user } });
    await prisma.product.createMany({ data: [
      { id: ids.driftProduct, sku: `INV-D-${ids.driftProduct}`, name: 'Drifted product', model: 'INV', trackStock: true, stockQuantity: 5, createdById: ids.user },
      { id: ids.cleanProduct, sku: `INV-C-${ids.cleanProduct}`, name: 'Clean product', model: 'INV', trackStock: true, stockQuantity: 9, createdById: ids.user },
      { id: ids.trackedProduct, sku: `INV-T-${ids.trackedProduct}`, name: 'Tracked product', model: 'INV', trackStock: true, stockQuantity: 4, createdById: ids.user },
    ] });
    await prisma.stockMovement.createMany({ data: [
      { productId: ids.driftProduct, movementType: StockMovementType.OPENING_BALANCE, quantityChange: 3, quantityBefore: 0, quantityAfter: 3, reason: 'Opening', createdById: ids.user, createdAt: yesterday },
      { productId: ids.cleanProduct, movementType: StockMovementType.OPENING_BALANCE, quantityChange: 10, quantityBefore: 0, quantityAfter: 10, reason: 'Opening', createdById: ids.user, createdAt: yesterday },
      { id: ids.cleanSaleMovement, productId: ids.cleanProduct, movementType: StockMovementType.SALE_FULFILLMENT, quantityChange: -1, quantityBefore: 10, quantityAfter: 9, reason: 'Sale', createdById: ids.user },
      { productId: ids.trackedProduct, movementType: StockMovementType.OPENING_BALANCE, quantityChange: 4, quantityBefore: 0, quantityAfter: 4, reason: 'Opening', createdById: ids.user, createdAt: yesterday },
    ] });
    await prisma.debt.createMany({ data: [
      { branchId, id: ids.orphanDebt, customerId: ids.customer, description: `Sales order SO-INV-${ids.unsettledOrder}`, originalAmount: '50.00', baseOriginalAmount: '50.00', dueDate: today, createdById: ids.user },
      { branchId, id: ids.linkedDebt, customerId: ids.customer, description: `Sales order SO-INV-${ids.cleanOrder}`, originalAmount: '50.00', baseOriginalAmount: '50.00', dueDate: today, createdById: ids.user },
    ] });
    await prisma.salesOrder.createMany({ data: [
      { branchId, ...order(ids.cancelledOrder, { fulfillmentStatus: 'CANCELLED' }) },
      { branchId, ...order(ids.unsettledOrder, {}) },
      { branchId, ...order(ids.creditOrder, { fulfillmentStatus: 'DELIVERED', remainingAmount: '0.00', baseRemainingAmount: '0.00', paidAmount: '50.00', basePaidAmount: '50.00' }) },
      { branchId, ...order(ids.deliveredOrder, { fulfillmentStatus: 'DELIVERED', remainingAmount: '0.00', baseRemainingAmount: '0.00', paidAmount: '50.00', basePaidAmount: '50.00', deliveredAt: today }) },
      { branchId, ...order(ids.cleanOrder, { fulfillmentStatus: 'DELIVERED', deliveredAt: today, debtId: ids.linkedDebt, settlement: 'DEBT' }) },
    ] });
    await prisma.debt.update({ where: { id: ids.linkedDebt }, data: { sourceSalesOrderId: ids.cleanOrder } });
    // Billed cleanOrder once, was unlinked, and its description was edited away.
    await prisma.debt.create({ data: {
      branchId, id: ids.renamedOrphanDebt, customerId: ids.customer, description: 'Fridge balance', sourceSalesOrderId: ids.cleanOrder,
      originalAmount: '50.00', baseOriginalAmount: '50.00', dueDate: today, createdById: ids.user,
    } });
    await prisma.salesOrderItem.createMany({ data: [
      item(ids.deliveredItem, ids.deliveredOrder, ids.trackedProduct),
      item(ids.cleanItem, ids.cleanOrder, ids.cleanProduct),
    ] });
    await prisma.salesOrderStockFulfillment.create({ data: { id: ids.cleanFulfillment, salesOrderId: ids.cleanOrder, salesOrderItemId: ids.cleanItem, productId: ids.cleanProduct, quantity: 1, stockMovementId: ids.cleanSaleMovement, createdById: ids.user } });
    await prisma.salesReturn.create({ data: {
      branchId, id: ids.salesReturn, returnNumber: `SO-INV-${ids.creditOrder}-R1`, salesOrderId: ids.creditOrder, sequence: 1, customerId: ids.customer,
      returnDate: today, reason: 'Invariant credit', windowDaysSnapshot: 14, returnDeadlineSnapshot: today, currency: 'USD', exchangeRate: '1',
      subtotalExVat: '10.00', vatAmount: '0.00', totalIncVat: '10.00', baseSubtotalExVat: '10.00', baseVatAmount: '0.00', baseTotalIncVat: '10.00',
      receivableReliefAmount: '0.00', baseReceivableReliefAmount: '0.00', refundableAmount: '10.00', baseRefundableAmount: '10.00', refundMethod: 'STORE_CREDIT',
      idempotencyKey: `inv-${ids.salesReturn}`, requestFingerprint: 'x', processedById: ids.user, processedByName: 'Invariant Admin', processedByUsername: 'inv',
    } });
    await prisma.customerCredit.create({ data: {
      branchId, id: ids.customerCredit, salesReturnId: ids.salesReturn, customerId: ids.customer, issuedAmount: '10.00', currency: 'USD', exchangeRate: '1', baseAmount: '10.00',
      issuedById: ids.user, issuedByName: 'Invariant Admin', issuedByUsername: 'inv', reason: 'Invariant credit',
    } });
    await prisma.customerCreditApplication.create({ data: {
      customerCreditId: ids.customerCredit, customerId: ids.customer, salesOrderId: ids.cleanOrder, debtId: ids.linkedDebt, amount: '15.00', baseAmount: '15.00', exchangeRate: '1',
      idempotencyKey: `inv-apply-${ids.customerCredit}`, requestFingerprint: 'x', appliedById: ids.user, appliedByName: 'Invariant Admin', appliedByUsername: 'inv', reason: 'Over-applied on purpose',
    } });
  }, 60_000);

  afterAll(async () => {
    await prisma.customerCreditApplication.deleteMany({ where: { customerId: ids.customer } });
    await prisma.customerCredit.deleteMany({ where: { customerId: ids.customer } });
    await prisma.salesReturn.deleteMany({ where: { customerId: ids.customer } });
    await prisma.salesOrderStockFulfillment.deleteMany({ where: { createdById: ids.user } });
    await prisma.salesOrderItem.deleteMany({ where: { salesOrder: { createdById: ids.user } } });
    await prisma.salesOrder.deleteMany({ where: { createdById: ids.user } });
    await prisma.debt.deleteMany({ where: { customerId: ids.customer } });
    await prisma.stockMovement.deleteMany({ where: { createdById: ids.user } });
    await prisma.product.deleteMany({ where: { createdById: ids.user } });
    await prisma.customer.deleteMany({ where: { id: ids.customer } });
    await prisma.user.deleteMany({ where: { id: ids.user } });
    await prisma.$disconnect();
  }, 60_000);

  it('flags each broken invariant by the offending row and leaves clean rows alone', async () => {
    const report = await LedgerInvariantsService.getReport(prisma);
    const has = (key: InvariantKey, field: string, value: string) =>
      rowsOf(report, key).rows.some((row) => row[field] === value);

    expect(has('STOCK_EQUALS_MOVEMENTS', 'productId', ids.driftProduct)).toBe(true);
    expect(has('STOCK_EQUALS_MOVEMENTS', 'productId', ids.cleanProduct)).toBe(false);

    expect(has('CANCELLED_ORDER_HAS_CANCELLED_AT', 'orderId', ids.cancelledOrder)).toBe(true);
    expect(has('OPEN_REMAINDER_HAS_SETTLEMENT', 'orderId', ids.unsettledOrder)).toBe(true);
    expect(has('OPEN_REMAINDER_HAS_SETTLEMENT', 'orderId', ids.cleanOrder)).toBe(false);
    expect(has('OPEN_REMAINDER_HAS_SETTLEMENT', 'orderId', ids.cancelledOrder)).toBe(false);

    expect(has('ONE_ACTIVE_RECEIVABLE_PER_ORDER', 'recordId', ids.orphanDebt)).toBe(true);
    expect(has('ONE_ACTIVE_RECEIVABLE_PER_ORDER', 'recordId', ids.linkedDebt)).toBe(false);
    const renamed = rowsOf(report, 'ONE_ACTIVE_RECEIVABLE_PER_ORDER').rows.find((row) => row.recordId === ids.renamedOrphanDebt);
    expect(renamed).toMatchObject({ issue: 'UNLINKED_SALES_DEBT', orderId: ids.cleanOrder, matchedBy: 'REFERENCE' });
    expect(rowsOf(report, 'ONE_ACTIVE_RECEIVABLE_PER_ORDER').rows.find((row) => row.recordId === ids.orphanDebt)).toMatchObject({ matchedBy: 'DESCRIPTION_FALLBACK', customerId: ids.customer });

    expect(has('STORE_CREDIT_APPLIED_WITHIN_ISSUED', 'customerCreditId', ids.customerCredit)).toBe(true);

    const delivered = rowsOf(report, 'DELIVERED_TRACKED_LINES_DEDUCTED');
    expect(delivered.kind).toBe('EXCEPTION_LIST');
    expect(delivered.rows.some((row) => row.itemId === ids.deliveredItem)).toBe(true);
    expect(delivered.rows.some((row) => row.itemId === ids.cleanItem)).toBe(false);

    for (const key of ['STOCK_EQUALS_MOVEMENTS', 'CANCELLED_ORDER_HAS_CANCELLED_AT', 'OPEN_REMAINDER_HAS_SETTLEMENT', 'ONE_ACTIVE_RECEIVABLE_PER_ORDER', 'STORE_CREDIT_APPLIED_WITHIN_ISSUED'] as const) {
      expect(rowsOf(report, key).status).toBe('FAILED');
    }
    expect(delivered.status).toBe('HAS_EXCEPTIONS');
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  }, 60_000);

  it('backfills the sale reference from the live links, as the migration does', async () => {
    await prisma.debt.update({ where: { id: ids.linkedDebt }, data: { sourceSalesOrderId: null } });
    const sql = readFileSync(join(process.cwd(), 'backend/prisma/migrations/20261202090000_receivable_source_sales_order/migration.sql'), 'utf8');
    for (const statement of sql.replace(/--.*$/gm, '').split(';').map((part) => part.trim()).filter((part) => part.startsWith('UPDATE'))) {
      await prisma.$executeRawUnsafe(statement);
    }
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: ids.linkedDebt } })).sourceSalesOrderId).toBe(ids.cleanOrder);
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: ids.orphanDebt } })).sourceSalesOrderId).toBeNull();
  }, 60_000);

  it('reports the customer balance check and clears an orphan once it is cancelled', async () => {
    await prisma.debt.update({ where: { id: ids.orphanDebt }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: ids.user, cancelReason: 'Orphan cleanup' } });
    const report = await LedgerInvariantsService.getReport(prisma);
    expect(rowsOf(report, 'ONE_ACTIVE_RECEIVABLE_PER_ORDER').rows.some((row) => row.recordId === ids.orphanDebt)).toBe(false);
    const balance = rowsOf(report, 'CUSTOMER_BALANCE_EQUALS_DOCUMENTS');
    expect(balance.kind).toBe('INVARIANT');
    expect(balance.rows.some((row) => (row.customer as { id: string }).id === ids.customer)).toBe(false);
  }, 60_000);
});
