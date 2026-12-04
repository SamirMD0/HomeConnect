import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { postSupplierReceiving, SupplierReceivingsService } from '../../inventory/receiving/supplier-receivings.service';
import { SalesOrderInventoryService } from '../sales-orders/sales-order-inventory.service';
import { returnSalesOrderSchema } from '../sales-orders/sales-orders.validator';
import { SalesReturnsService } from './sales-returns.service';
import { SalesReturnReversalsService } from './sales-return-reversals.service';

const db = new PrismaClient();
const admin = {userId: randomUUID(), role: 'ADMIN'};
const branchId = randomUUID();
const scope = {mode: 'single' as const, branchIds: [branchId]};
const context = {branchScope: scope};
const reason = 'Made-up saved cost acceptance fixture';
const balance = async (id: string) => {
  const row = await db.product.findUniqueOrThrow({where: {id}});
  return [row.valuedQuantity, row.inventoryValueUsd.toFixed(6), row.averageCostUsd?.toFixed(6) ?? null];
};
async function buy(productId: string, quantity: number, costUsd: string) {
  return runFinancialTransaction(tx => BranchStockService.change(tx, {productId, branchId, quantityChange: quantity,
    valuation: {kind: 'PURCHASE', costUsd}, movementType: 'PURCHASE_RECEIPT', userId: admin.userId, reason}));
}
async function sale(quantity = 3, value = '1000') {
  const productId = randomUUID(), orderId = randomUUID(), itemId = randomUUID();
  await db.product.create({data: {id: productId, sku: productId, name: 'Made-up saved cost fridge', model: 'SAVED', trackStock: true, createdById: admin.userId}});
  await buy(productId, quantity, value);
  const today = businessDateToPrisma(todayInBusinessTimezone());
  const total = (quantity * 500).toFixed(2);
  await db.salesOrder.create({data: {id: orderId, branchId, orderNumber: orderId, salesChannel: 'SHOP_DIRECT', orderDate: today,
    deliveredAt: today, fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', settlement: 'NONE',
    itemsSubtotal: total, totalAmount: total, paidAmount: total, remainingAmount: '0', currency: 'USD', exchangeRate: '1',
    baseSubtotal: total, baseTotalAmount: total, basePaidAmount: total, baseRemainingAmount: '0', createdById: admin.userId}});
  await db.salesOrderItem.create({data: {id: itemId, salesOrderId: orderId, productId, productNameSnapshot: 'Made-up fridge',
    quantity, unitPrice: '500', lineTotal: total, baseUnitPrice: '500', baseLineTotal: total,
    taxRateSnapshot: '0', taxCodeSnapshot: 'ZERO', unitPriceExVat: '500', vatAmount: '0', lineTotalIncVat: total}});
  await SalesOrderInventoryService.deductStock(orderId, {itemIds: [itemId]}, admin, context);
  const fulfillment = await db.salesOrderStockFulfillment.findFirstOrThrow({where: {salesOrderId: orderId}});
  return {productId, orderId, itemId, fulfillment};
}
function post(fixture: Awaited<ReturnType<typeof sale>>, quantity = 1, disposition = 'SELLABLE') {
  return SalesReturnsService.create(fixture.orderId, returnSalesOrderSchema.parse({idempotencyKey: randomUUID(),
    items: [{salesOrderItemId: fixture.itemId, quantity, stockDisposition: disposition}], refundMethod: 'CASH_OUT', reason}), admin, context, scope);
}

describe.runIf(process.env.RUN_AVERAGE_COST_DB_TESTS === '1')('saved sale and return costs in real transactions', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    expect(['/homeconnect_test_phase2b', '/homeconnect_ci_phase4_phase5_phase6']).toContain(url.pathname);
    await db.user.create({data: {id: admin.userId, username: admin.userId, password: 'unused', fullName: 'Saved cost test admin', role: 'ADMIN'}});
    await db.branch.create({data: {id: branchId, code: branchId, name: 'Saved cost test branch ' + branchId, createdById: admin.userId}});
    await db.businessSettings.upsert({where: {id: 'primary'}, create: {id: 'primary', returnWindowDays: 14}, update: {}});
  });
  afterAll(async () => {
    await db.branch.updateMany({where: {id: branchId, createdById: admin.userId}, data: {isActive: false}});
    await db.$disconnect();
  });

  it('saves the exact fulfillment total and returns three units one at a time without dust', async () => {
    const fx = await sale();
    expect(fx.fulfillment.costUsd?.toFixed(6)).toBe('1000.000000');
    expect(fx.fulfillment.unitCostUsd?.toFixed(6)).toBe('333.333333');
    expect(fx.fulfillment.costBasis).toBe('ACTUAL');
    await buy(fx.productId, 1, '600');
    const totals: string[] = [];
    for (let i = 0; i < 3; i++) {
      const returned = await post(fx);
      const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
      totals.push(item.costUsd!.toFixed(6));
      expect((await db.stockMovement.findUniqueOrThrow({where: {id: item.stockMovementId!}})).costUsd?.toFixed(6)).toBe(item.costUsd?.toFixed(6));
    }
    expect(totals).toEqual(['333.333333', '333.333333', '333.333334']);
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
  });

  it('reverses the saved return cost after a later purchase and lets the last return consume the exact remaining cost', async () => {
    const fx = await sale();
    const first = await post(fx);
    await buy(fx.productId, 1, '600');
    const reversed = await SalesReturnReversalsService.reverse(first.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.costUsd?.toFixed(6)).toBe('-333.333333');
    expect(await balance(fx.productId)).toEqual([1, '600.000000', '600.000000']);
    await post(fx, 3);
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
  });

  it('restores the full saved fulfillment total instead of the later average', async () => {
    const fx = await sale();
    await buy(fx.productId, 1, '600');
    await SalesOrderInventoryService.restoreStock(fx.orderId, {fulfillmentIds: [fx.fulfillment.id], reason}, admin, context);
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
    const restored = await db.stockMovement.findFirstOrThrow({where: {productId: fx.productId, movementType: 'SALE_CANCEL_RESTORE'}});
    expect(restored.costUsd?.toFixed(6)).toBe('1000.000000');
  });

  it('marks old null-cost history as estimated and saves the current value share', async () => {
    const fx = await sale();
    await db.salesOrderStockFulfillment.update({where: {id: fx.fulfillment.id}, data: {costUsd: null, unitCostUsd: null, costBasis: null}});
    await buy(fx.productId, 1, '600');
    const returned = await post(fx);
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    expect(item.costUsd?.toFixed(6)).toBe('600.000000');
    expect(item.costBasis).toBe('ESTIMATED');
    expect(await balance(fx.productId)).toEqual([2, '1200.000000', '600.000000']);
  });

  it('voids receiving at its incoming saved total after the average changes', async () => {
    const fx = await sale();
    await buy(fx.productId, 1, '600');
    const received = await runFinancialTransaction(tx => postSupplierReceiving({supplier: null, referenceNumber: null, note: null,
      receivedOn: todayInBusinessTimezone(), items: [{productId: fx.productId, quantity: 2}], userId: admin.userId}, tx, scope));
    await buy(fx.productId, 1, '900');
    await SupplierReceivingsService.void(received.receivingId, {reason}, admin, context);
    expect(await balance(fx.productId)).toEqual([2, '1500.000000', '750.000000']);
    const movement = await db.stockMovement.findFirstOrThrow({where: {productId: fx.productId, movementType: 'PURCHASE_RECEIPT_REVERSAL'}});
    expect(movement.costUsd?.toFixed(6)).toBe('-1200.000000');
  });

  it('cancellation restores the full fulfillment cost in the caller transaction', async () => {
    const fx = await sale();
    await buy(fx.productId, 1, '600');
    await runFinancialTransaction(tx => SalesOrderInventoryService.restoreAllActiveInTransaction(fx.orderId, reason, admin, context, tx));
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
  });

  it('saves an estimated reversal cost when the original return is old null-cost history', async () => {
    const fx = await sale();
    const first = await post(fx);
    await db.salesReturnItem.updateMany({where: {salesReturnId: first.id}, data: {costUsd: null, unitCostUsd: null, costBasis: null}});
    const reversed = await SalesReturnReversalsService.reverse(first.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.costUsd?.toFixed(6)).toBe('-333.333333');
    expect(mirror.costBasis).toBe('ESTIMATED');
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
  });

  it.each(['DAMAGED', 'QUARANTINE'])('%s records a loss without stock, recovers once, and reverses recovered stock at its saved cost', async disposition => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, disposition);
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    expect(item.damagedLossUsd.toFixed(6)).toBe('100.000000');
    expect(item.stockMovementId).toBeNull();
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
    const {app} = await import('../../../app.js');
    const recover = () => request(app).post(`/api/v1/sales-returns/${returned.id}/items/${item.id}/return-to-stock`)
      .set('Authorization', 'Bearer ' + jwt.sign(admin, process.env.JWT_SECRET!)).set('X-Branch-Scope', branchId).send({reason});
    expect((await recover()).status).toBe(201);
    const recovered = await db.salesReturnItem.findUniqueOrThrow({where: {id: item.id}});
    expect(recovered.damagedLossUsd.toFixed(6)).toBe('0.000000');
    expect(recovered.recoveredById).toBe(admin.userId);
    expect(recovered.recoveryReason).toBe(reason);
    expect(recovered.recoveryStockMovementId).toBeTruthy();
    expect(await balance(fx.productId)).toEqual([1, '100.000000', '100.000000']);
    expect((await recover()).status).toBe(409);
    expect(await balance(fx.productId)).toEqual([1, '100.000000', '100.000000']);
    const reversed = await SalesReturnReversalsService.reverse(returned.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.costUsd?.toFixed(6)).toBe('-100.000000');
    expect(mirror.damagedLossUsd.toFixed(6)).toBe('0.000000');
  }, 90000);

  it('reverses an unrecovered damaged-return loss without adding or removing stock', async () => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, 'DAMAGED');
    const reversed = await SalesReturnReversalsService.reverse(returned.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.damagedLossUsd.toFixed(6)).toBe('-100.000000');
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
  });

  it('refuses recovery without a reason and for a demoted admin using a stale token', async () => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, 'DAMAGED');
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    const {app} = await import('../../../app.js');
    const path = `/api/v1/sales-returns/${returned.id}/items/${item.id}/return-to-stock`;
    const token = jwt.sign(admin, process.env.JWT_SECRET!);
    const recover = (body: object) => request(app).post(path).set('Authorization', 'Bearer ' + token).set('X-Branch-Scope', branchId).send(body);
    expect((await recover({})).status).toBe(400);
    await db.user.update({where: {id: admin.userId}, data: {role: 'EMPLOYEE'}});
    try { expect((await recover({reason})).status).toBe(403); }
    finally { await db.user.update({where: {id: admin.userId}, data: {role: 'ADMIN'}}); }
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
    expect((await db.salesReturnItem.findUniqueOrThrow({where: {id: item.id}})).recoveredAt).toBeNull();
  }, 90000);

  it('allows only one concurrent recovery and refuses recovery of a reversed return', async () => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, 'DAMAGED');
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    const {app} = await import('../../../app.js');
    const path = `/api/v1/sales-returns/${returned.id}/items/${item.id}/return-to-stock`;
    const recover = () => request(app).post(path).set('Authorization', 'Bearer ' + jwt.sign(admin, process.env.JWT_SECRET!))
      .set('X-Branch-Scope', branchId).send({reason});
    expect((await Promise.all([recover(), recover()])).map(row => row.status).sort()).toEqual([201, 409]);
    expect(await balance(fx.productId)).toEqual([1, '100.000000', '100.000000']);
    await SalesReturnReversalsService.reverse(returned.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    expect((await recover()).status).toBe(409);
    expect(await db.stockMovement.count({where: {referenceType: 'DAMAGED_RETURN_RECOVERY', referenceId: item.id}})).toBe(1);
  }, 90000);
});
