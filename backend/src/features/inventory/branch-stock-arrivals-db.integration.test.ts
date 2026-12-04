import { assertPhase2aDatabase, retirePhase2aBranches } from '../../test/phase2a-database';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BranchStockService } from './branch-stock.service';
import { SupplierReceivingsService } from './receiving/supplier-receivings.service';
import { StockTransfersService } from '../stock-transfers/stock-transfers.service';
import { SalesOrderInventoryService } from '../sales/sales-orders/sales-order-inventory.service';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone, timestampToBusinessDate, getBusinessTimezone } from '../financial/domain/business-date';

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient(); afterAll(async () => { try { await retirePhase2aBranches(db, [admin.userId]); } finally { await db.$disconnect(); } });
const admin = { userId: randomUUID(), role: 'ADMIN' }, employee = { userId: randomUUID(), role: 'EMPLOYEE' };
const a = randomUUID(), b = randomUUID();
const scope = (id: string) => ({ mode: 'single' as const, branchIds: [id] });
const day = (offset = 0) => { const value = new Date(todayInBusinessTimezone() + 'T12:00:00Z'); value.setUTCDate(value.getUTCDate() + offset); return value.toISOString().slice(0,10); };

database('authorized arrivals open an empty branch', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.createMany({ data: [admin,employee].map(actor => ({ id: actor.userId, username: actor.userId, fullName: actor.role, role: actor.role as 'ADMIN', password: 'unused' })) });
    await db.branch.createMany({ data: [a,b].map(id => ({ id, code: id, name: 'Arrival fixture ' + id, createdById: admin.userId })) });
    await db.userBranchAccess.createMany({ data: [a,b].map(branchId => ({ branchId, userId: employee.userId, grantedById: admin.userId })) });
  }, 30000);

  async function product(unassigned = 0) {
    const id = randomUUID();
    await db.product.create({ data: { id, sku: id, name: 'Made-up arriving stock', model: 'P2A', trackStock: true, stockQuantity: unassigned, unassignedQuantity: unassigned, unassignedStartingQuantity: unassigned, createdById: admin.userId } });
    return id;
  }
  const row = (productId: string, branchId: string) => db.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId, branchId } } });
  const receive = (productId: string, branchId: string, quantity: number, receivedOn = day()) => SupplierReceivingsService.create({ receivedOn, items: [{ productId, quantity }], idempotencyKey: randomUUID() }, employee, scope(branchId));
  async function sell(productId: string, branchId: string, orderDate = day()) {
    const id = randomUUID(), itemId = randomUUID();
    await db.salesOrder.create({ data: { id, branchId, orderNumber: id, orderDate: orderDate + 'T00:00:00Z', salesChannel: 'SHOP_DIRECT', fulfillmentStatus: 'CONFIRMED', paymentStatus: 'PAID', itemsSubtotal: '1', totalAmount: '1', paidAmount: '1', remainingAmount: '0', baseSubtotal: '1', baseTotalAmount: '1', basePaidAmount: '1', baseRemainingAmount: '0', createdById: admin.userId, items: { create: { id: itemId, productId, productNameSnapshot: 'Arriving fixture', quantity: 1, unitPrice: '1', lineTotal: '1', baseUnitPrice: '1', baseLineTotal: '1', taxRateSnapshot: '0', taxCodeSnapshot: 'ZERO', unitPriceExVat: '1', vatAmount: '0', lineTotalIncVat: '1' } } } });
    return SalesOrderInventoryService.deductStock(id, { itemIds: [itemId] }, employee, { branchScope: scope(branchId) });
  }

  it('receives backdated goods, records one zero first opening at receivedOn, and allows a later staff sale', async () => {
    const id = await product(); await receive(id, b, 2, day(-3));
    const balance = await row(id,b); expect(balance.openedById).toBe(employee.userId); expect(balance.openedAt).not.toBeNull();
    expect(timestampToBusinessDate(getBusinessTimezone(), balance.openedAt!)).toBe(day(-3));
    const openings = await db.stockMovement.findMany({ where: { productId: id, movementType: 'OPENING_BALANCE' } });
    expect(openings).toHaveLength(1); expect(openings[0]).toMatchObject({ branchId: b, quantityBefore: 0, quantityAfter: 0, quantityChange: 0 });
    await expect(sell(id,b,day(-4))).rejects.toThrow(/predates/);
    await sell(id,b,day(-2)); expect((await row(id,b)).quantity).toBe(1);
  });

  it('receives a transfer into an unopened branch and lets staff sell it', async () => {
    const id = await product();
    await runFinancialTransaction(tx => BranchStockService.open(tx, { productId: id, branchId: a, quantity: 2, userId: admin.userId, reason: 'Source opening' }));
    const transfer = await StockTransfersService.create({ fromBranchId: a, toBranchId: b, items: [{ productId: id, quantity: 1 }], idempotencyKey: randomUUID() }, employee, scope(a));
    await StockTransfersService.send(transfer.id, employee, scope(a));
    await StockTransfersService.receive(transfer.id, { items: [{ lineId: transfer.items[0].id, receivedQuantity: 1, shortQuantity: 0 }] }, employee, scope(b));
    expect((await row(id,b)).openedById).toBe(employee.userId);
    await sell(id,b); expect((await row(id,b)).quantity).toBe(0); expect((await row(id,a)).quantity).toBe(1);
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'OPENING_BALANCE' } })).toBe(1);
  });

  it('opens an empty handling branch on a sellable return without requiring an admin opening count', async () => {
    const id = await product();
    const original = await db.stockMovement.create({ data: { productId: id, movementType: 'SALE_FULFILLMENT', quantityChange: -1, quantityBefore: 1, quantityAfter: 0, reason: 'Legacy sale', createdById: admin.userId } });
    await runFinancialTransaction(tx => BranchStockService.change(tx, { productId: id, branchId: b, originalMovementId: original.id, movementType: 'SALE_RETURN_SELLABLE', quantityChange: 1, userId: employee.userId, reason: 'Authorized return' }));
    expect((await row(id,b)).openedAt).not.toBeNull();
    await sell(id,b); expect((await row(id,b)).quantity).toBe(0);
  });

  it.each([false,true])('serializes two first arrivals (different branches=%s), creating one first-opening record', async different => {
    const id = await product(); await Promise.all([receive(id,a,2), receive(id,different ? b : a,3)]);
    expect((await row(id,a)).quantity).toBe(different ? 2 : 5);
    if (different) expect((await row(id,b)).quantity).toBe(3);
    expect((await db.product.findUniqueOrThrow({ where: { id } })).stockQuantity).toBe(5);
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'OPENING_BALANCE' } })).toBe(1);
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'BRANCH_OPENING' } })).toBe(0);
  });

  it('does not open a receiving branch while unassigned goods remain', async () => {
    const id = await product(4); await receive(id,b,2);
    expect((await row(id,b)).openedAt).toBeNull();
    expect((await db.product.findUniqueOrThrow({ where: { id } })).unassignedQuantity).toBe(4);
    await expect(sell(id,b)).rejects.toThrow(/opening count/);
  });

  it('does not silently open an already-positive branch', async () => {
    const id = await product();
    await runFinancialTransaction(tx => BranchStockService.change(tx, { productId: id, branchId: b, quantityChange: 3, movementType: 'MANUAL_ADD', userId: admin.userId, reason: 'Unverified existing goods' }));
    await receive(id,b,2); expect((await row(id,b)).quantity).toBe(5); expect((await row(id,b)).openedAt).toBeNull();
  });

  it('refuses a future receiving before creating opening metadata or movements', async () => {
    const id = await product(); await expect(receive(id,b,2,day(1))).rejects.toThrow(/future/);
    expect(await db.stockMovement.count({ where: { productId: id } })).toBe(0);
  });
});
