import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma as db } from '../../../lib/prisma';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { BranchStockService } from '../../inventory/branch-stock.service';
import * as ledger from './ledger-invariants';

const userId = randomUUID(), branchId = randomUUID(), productId = randomUUID();
const reason = 'Made-up inventory check fixture';
const keys = ['INVENTORY_VALUE_EQUALS_LEDGER', 'INVENTORY_AVERAGE_EQUALS_VALUE', 'INVENTORY_VALUE_REQUIRES_QUANTITY',
  'VALUED_QUANTITY_EQUALS_STOCK', 'NEW_FULFILLMENTS_HAVE_COST', 'NEW_SELLABLE_RETURNS_HAVE_COST', 'MISSING_COST_STOCK'];
type Client = Prisma.TransactionClient | typeof db;
async function checks(client: Client = db) {
  expect(ledger.inventoryCostChecks).toBeTypeOf('function');
  return ledger.inventoryCostChecks(client, [productId]);
}
async function planted(change: (tx: Prisma.TransactionClient) => Promise<unknown>, expected: string[]) {
  const rollback = new Error('only this fixture rolls back');
  await expect(db.$transaction(async tx => {
    await change(tx);
    const result = await checks(tx);
    for (const key of expected) {
      const check = result.find(row => row.key === key);
      expect(check?.count, key).toBeGreaterThan(0);
      expect(check?.status).toBe(key === 'MISSING_COST_STOCK' ? 'HAS_EXCEPTIONS' : 'FAILED');
      expect(check?.kind).toBe(key === 'MISSING_COST_STOCK' ? 'EXCEPTION_LIST' : 'INVARIANT');
    }
    throw rollback;
  }, {timeout: 30000})).rejects.toBe(rollback);
}

describe.runIf(process.env.RUN_AVERAGE_COST_DB_TESTS === '1')('inventory cost checks on real data', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    expect(['/homeconnect_test_phase2b', '/homeconnect_ci_phase4_phase5_phase6']).toContain(url.pathname);
    await db.user.create({data: {id: userId, username: userId, password: 'unused', fullName: 'Inventory check admin', role: 'ADMIN'}});
    await db.branch.create({data: {id: branchId, code: branchId, name: branchId, createdById: userId}});
    await db.product.create({data: {id: productId, sku: productId, name: 'Inventory check product', model: 'CHECK', trackStock: true, createdById: userId}});
    await runFinancialTransaction(tx => BranchStockService.change(tx, {productId, branchId, quantityChange: 3, valuation: {kind: 'PURCHASE', costUsd: '1000'},
      movementType: 'PURCHASE_RECEIPT', reason, userId}));
  }, 30000);
  afterAll(async () => {
    await db.branch.updateMany({where: {id: branchId, createdById: userId}, data: {isActive: false}});
    await db.$disconnect();
  });

  it('includes every new check and accepts the authoritative rounded average', async () => {
    const result = await checks();
    expect(result.map(row => row.key)).toEqual(keys);
    expect(result.every(row => row.status === 'OK' && row.count === 0)).toBe(true);
  });
  it('detects ledger drift without hiding a one-micro-dollar difference', async () => {
    await planted(tx => tx.product.update({where: {id: productId}, data: {inventoryValueUsd: '1000.000001'}}), ['INVENTORY_VALUE_EQUALS_LEDGER']);
    expect((await checks()).every(row => row.count === 0)).toBe(true);
  });
  it('detects an incorrect rounded average and a null positive-quantity average', async () => {
    for (const averageCostUsd of ['333.333334', null]) await planted(tx => tx.product.update({where: {id: productId}, data: {averageCostUsd}}), ['INVENTORY_AVERAGE_EQUALS_VALUE']);
  });
  it('detects value without units and valued quantity that disagrees with on-hand plus transit', async () => {
    await planted(tx => tx.product.update({where: {id: productId}, data: {valuedQuantity: 0, averageCostUsd: null}}),
      ['INVENTORY_VALUE_REQUIRES_QUANTITY', 'VALUED_QUANTITY_EQUALS_STOCK']);
  });
  it('lists missing-cost units as an exception rather than claiming an actual zero purchase price', async () => {
    await planted(tx => tx.product.update({where: {id: productId}, data: {inventoryValueUsd: 0, averageCostUsd: 0, costBasis: 'MISSING'}}), ['MISSING_COST_STOCK']);
  });
  it('detects new fulfillment and sellable-return snapshots with null costs but exempts old history', async () => {
    const orderId = randomUUID(), itemId = randomUUID(), fulfillmentId = randomUUID(), returnId = randomUUID();
    const date = new Date('2026-12-04T00:00:00Z');
    const movement = await db.stockMovement.findFirstOrThrow({where: {productId, movementType: 'PURCHASE_RECEIPT'}});
    const rollback = new Error('only document fixtures roll back');
    await expect(db.$transaction(async tx => {
      await tx.salesOrder.create({data: {id: orderId, branchId, orderNumber: orderId, salesChannel: 'SHOP_DIRECT', orderDate: date,
        itemsSubtotal: '300', totalAmount: '300', paidAmount: '300', remainingAmount: 0, baseSubtotal: '300', baseTotalAmount: '300', basePaidAmount: '300', baseRemainingAmount: 0, createdById: userId}});
      await tx.salesOrderItem.create({data: {id: itemId, salesOrderId: orderId, productId, productNameSnapshot: 'Check fixture', quantity: 3,
        unitPrice: '100', lineTotal: '300', baseUnitPrice: '100', baseLineTotal: '300', taxRateSnapshot: 0,
        taxCodeSnapshot: 'ZERO', unitPriceExVat: '100', vatAmount: 0, lineTotalIncVat: '300'}});
      await tx.salesOrderStockFulfillment.create({data: {id: fulfillmentId, salesOrderId: orderId, salesOrderItemId: itemId, productId,
        quantity: 3, stockMovementId: movement.id, createdById: userId}});
      await tx.salesReturn.create({data: {id: returnId, branchId, salesOrderId: orderId, returnNumber: returnId, sequence: 1, returnDate: date,
        reason, windowDaysSnapshot: 14, returnDeadlineSnapshot: date, currency: 'USD', exchangeRate: 1,
        subtotalExVat: '100', vatAmount: 0, totalIncVat: '100', baseSubtotalExVat: '100', baseVatAmount: 0, baseTotalIncVat: '100',
        receivableReliefAmount: 0, baseReceivableReliefAmount: 0, refundableAmount: '100', baseRefundableAmount: '100', refundMethod: 'CASH_OUT',
        idempotencyKey: randomUUID(), requestFingerprint: randomUUID(), processedById: userId, processedByName: 'Check admin', processedByUsername: userId, processedByRole: 'ADMIN'}});
      await tx.salesReturnItem.create({data: {salesReturnId: returnId, salesOrderItemId: itemId, salesOrderStockFulfillmentId: fulfillmentId, productId,
        quantity: 1, productNameSnapshot: 'Check fixture', soldQuantitySnapshot: 3, unitPriceSnapshot: '100', discountAmount: 0,
        subtotalExVat: '100', vatAmount: 0, totalIncVat: '100', baseSubtotalExVat: '100', baseVatAmount: 0, baseTotalIncVat: '100', taxRateSnapshot: 0, stockDisposition: 'SELLABLE'}});
      const missing = await checks(tx);
      expect(missing.find(row => row.key === 'NEW_FULFILLMENTS_HAVE_COST')?.count).toBe(1);
      expect(missing.find(row => row.key === 'NEW_SELLABLE_RETURNS_HAVE_COST')?.count).toBe(1);
      await tx.salesOrderStockFulfillment.update({where: {id: fulfillmentId}, data: {createdAt: new Date('2000-01-01')}});
      await tx.salesReturnItem.updateMany({where: {salesReturnId: returnId}, data: {createdAt: new Date('2000-01-01')}});
      const old = await checks(tx);
      expect(old.find(row => row.key === 'NEW_FULFILLMENTS_HAVE_COST')?.count).toBe(0);
      expect(old.find(row => row.key === 'NEW_SELLABLE_RETURNS_HAVE_COST')?.count).toBe(0);
      throw rollback;
    }, {timeout: 30000})).rejects.toBe(rollback);
  });
});
