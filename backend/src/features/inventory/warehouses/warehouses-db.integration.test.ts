import { assertPhase2aDatabase, retirePhase2aBranches } from '../../../test/phase2a-database';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_PASSWORD } from '../../../test/return-policy-fixture';
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { branchStockChecks } from '../../maintenance/invariants/branch-stock-invariants';
import { newSaleSchema } from '../../sales/new-sale/new-sale.validator';
import { NewSaleService } from '../../sales/new-sale/new-sale.service';
import { DamagedReturnRecoveryService } from '../../sales/returns/damaged-return-recovery.service';
import { SalesReturnReversalsService } from '../../sales/returns/sales-return-reversals.service';
import { SalesReturnRequestsService } from '../../sales/returns/sales-return-requests.service';
import { SalesReturnsService } from '../../sales/returns/sales-returns.service';
import { SalesOrderInventoryService } from '../../sales/sales-orders/sales-order-inventory.service';
import { StockTransfersService } from '../../stock-transfers/stock-transfers.service';
import { SupplierPurchasesService } from '../../suppliers/purchases/supplier-purchases.service';
import { createSupplierPurchaseSchema } from '../../suppliers/purchases/supplier-purchases.validator';
import { buildSyncRecord } from '../../sync/sync-feed.service';
import { sourcePage } from '../../sync/worker/worker-source';
import { BranchStockService } from '../branch-stock.service';
import { StockReadService } from '../stock-read.service';
import { InventoryService } from '../inventory.service';
import { SupplierReceivingsService } from '../receiving/supplier-receivings.service';
import { StockExceptionsService } from '../stock-exceptions/stock-exceptions.service';
import { WarehousesService } from './warehouses.service';
import { moveHistorySchema, moveStockSchema } from './warehouses.validator';

/**
 * B04C1 warehouses against a real database: a warehouse is a place inside one
 * branch. The branch total stays the authority; the shop floor is the rest.
 */
const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
const today = todayInBusinessTimezone();
const admin = { userId: randomUUID(), role: 'ADMIN' };
const staff = { userId: randomUUID(), role: 'EMPLOYEE' };
const a = randomUUID(), b = randomUUID();
const scope = (id: string) => ({ mode: 'single' as const, branchIds: [id] });
const context = { branchScope: scope(a) };
let w1: string, w2: string, wb: string;

afterAll(async () => { try {
  await db.taxProfile.updateMany({ where: { code: `WH_ZERO_${a.slice(0, 8)}` }, data: { isDefault: false } });
  await retirePhase2aBranches(db, [admin.userId]); } finally { await db.$disconnect(); } });

async function product(stock: Record<string, number>) {
  const id = randomUUID();
  await db.product.create({ data: { id, sku: id, name: 'Made-up warehouse fridge', model: 'WH', trackStock: true, costPrice: '5.00', createdById: admin.userId } });
  for (const [branchId, quantity] of Object.entries(stock)) {
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId: id, branchId, quantity, userId: admin.userId, reason: 'Warehouse opening' }));
  }
  return id;
}
const total = async (productId: string, branchId = a) => (await db.productBranchStock.findUnique({ where: { productId_branchId: { productId, branchId } } }))?.quantity ?? 0;
const stored = async (productId: string, warehouseId: string) => (await db.warehouseStock.findUnique({ where: { warehouseId_productId: { warehouseId, productId } } }))?.quantity ?? 0;
/** [branch total, shop floor, w1, w2] */
const places = async (productId: string) => {
  const [all, one, two] = [await total(productId), await stored(productId, w1), await stored(productId, w2)];
  return [all, all - one - two, one, two];
};
const move = (productId: string, quantity: number, from: string | null, to: string | null, user = admin, idempotencyKey = `wh-${randomUUID()}`) =>
  WarehousesService.move({ productId, quantity, fromWarehouseId: from, toWarehouseId: to, idempotencyKey }, user, scope(a));
const sale = (productId: string, quantity: number, line: Record<string, unknown> = {}) => newSaleSchema.parse({
  idempotencyKey: `wh-${randomUUID()}`, mode: 'QUICK', orderDate: today,
  items: [{ productId, quantity, unitPrice: '10.00', ...line }],
  payments: [{ method: 'CASH', currency: 'USD', amount: (quantity * 10).toFixed(2) }],
});
const sell = (input: ReturnType<typeof sale>) => NewSaleService.checkout(input, admin, {}, scope(a));
const addStock = (productId: string, quantity: number, warehouseId?: string) =>
  InventoryService.addStock(productId, { quantity, reason: 'Warehouse test', warehouseId }, admin, context);
const removeStock = (productId: string, quantity: number, warehouseId?: string) =>
  InventoryService.removeStock(productId, { quantity, reason: 'Warehouse test', warehouseId }, admin, context);
const count = (productId: string, targetTotal: number, warehouseId?: string) =>
  InventoryService.correctStockCount(productId, { targetTotal, reason: 'Warehouse count', warehouseId }, admin, context);

database('B04C1 warehouses', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    const password = await bcrypt.hash(FIXTURE_PASSWORD, 4);
    await db.user.createMany({ data: [admin, staff].map((user) => ({ id: user.userId, username: user.userId, password, fullName: `WH ${user.role}`, role: user.role as 'ADMIN' })) });
    await db.branch.createMany({ data: [a, b].map((id, index) => ({ id, code: id, name: `WH branch ${index} ${id.slice(0, 6)}`, createdById: admin.userId })) });
    await db.userBranchAccess.create({ data: { userId: staff.userId, branchId: a, grantedById: admin.userId } });
    await db.businessSettings.upsert({ where: { id: 'primary' }, create: { id: 'primary', returnWindowDays: 14 }, update: {} });
    if (!await db.exchangeRate.findFirst({ where: { fromCurrency: 'USD', toCurrency: 'LBP', effectiveFrom: { lte: businessDateToPrisma(today) } } })) {
      await db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89500', effectiveFrom: new Date('2020-01-01T00:00:00Z'), createdById: admin.userId } });
    }
    if (!await db.taxProfile.findFirst({ where: { isDefault: true, isActive: true } })) {
      const rate = await db.taxRate.create({ data: { code: `WH_ZERO_${a.slice(0, 8)}`, name: 'WH zero', nameAr: 'صفر', ratePercent: '0.000', effectiveFrom: new Date('2020-01-01'), createdById: admin.userId } });
      await db.taxProfile.create({ data: { code: `WH_ZERO_${a.slice(0, 8)}`, name: 'WH zero', nameAr: 'صفر', taxRateId: rate.id, isDefault: true } });
    }
    w1 = (await WarehousesService.create({ name: 'Back store', capacity: 100 }, admin, scope(a))).id;
    w2 = (await WarehousesService.create({ name: 'Roof store' }, admin, scope(a))).id;
    wb = (await WarehousesService.create({ name: 'Other branch store' }, admin, scope(b))).id;
  }, 60_000);

  it('splits a branch of ten as six and four, and rejects six and five', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 6, null, w1);
    await expect(move(productId, 5, null, w2)).rejects.toThrow(/Only 4 on the shop floor/);
    expect(await places(productId)).toEqual([10, 4, 6, 0]);
    await move(productId, 4, null, w2);
    expect(await places(productId)).toEqual([10, 0, 6, 4]);
    // The database itself refuses a split above the branch total.
    await expect(db.warehouseStock.update({ where: { warehouseId_productId: { warehouseId: w2, productId } }, data: { quantity: 5 } })).rejects.toThrow(/exceed the branch total/);
    await expect(db.warehouseStock.update({ where: { warehouseId_productId: { warehouseId: w2, productId } }, data: { quantity: -1 } })).rejects.toThrow();
    await expect(db.productBranchStock.update({ where: { productId_branchId: { productId, branchId: a } }, data: { quantity: 9 } })).rejects.toThrow(/exceed the branch total/);
    await expect(db.warehouse.update({ where: { id: w1 }, data: { branchId: b } })).rejects.toThrow(/branch of a warehouse cannot change/);
    await expect(db.warehouse.delete({ where: { id: w1 } })).rejects.toThrow();
  });

  it('moves between places without changing the branch total, cost, average or history of stock', async () => {
    const productId = await product({ [a]: 10 });
    const before = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true, valuedQuantity: true, inventoryValueUsd: true, averageCostUsd: true } });
    const movements = await db.stockMovement.count({ where: { productId } });
    await move(productId, 3, null, w1);
    await move(productId, 1, w1, w2);
    expect(await places(productId)).toEqual([10, 7, 2, 1]);
    await move(productId, 1, w2, null);
    expect(await places(productId)).toEqual([10, 8, 2, 0]);
    expect(await db.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true, valuedQuantity: true, inventoryValueUsd: true, averageCostUsd: true } })).toEqual(before);
    expect(await db.stockMovement.count({ where: { productId } })).toBe(movements);
    const history = await WarehousesService.moves({ productId }, staff, scope(a));
    expect(history.items.map((row) => [row.quantity, row.from, row.to, row.byName])).toEqual(expect.arrayContaining([
      [3, 'Shop floor', 'Back store', 'WH ADMIN'], [1, 'Back store', 'Roof store', 'WH ADMIN'], [1, 'Roof store', 'Shop floor', 'WH ADMIN'],
    ]));
    expect(history.total).toBe(3);
    expect((await branchStockChecks(db, undefined, [productId])).filter((check) => check.count > 0)).toEqual([]);
  });

  it('gives a retried move no second effect and refuses a reused key', async () => {
    const productId = await product({ [a]: 5 });
    const key = `wh-${randomUUID()}`;
    const first = await move(productId, 2, null, w1, admin, key);
    const second = await move(productId, 2, null, w1, admin, key);
    expect(second.id).toBe(first.id);
    expect(await places(productId)).toEqual([5, 3, 2, 0]);
    await expect(move(productId, 1, null, w1, admin, key)).rejects.toThrow(/already used|different/i);
    expect(await db.warehouseMove.count({ where: { productId } })).toBe(1);
  });

  it('keeps two simultaneous actions on one product within the total', async () => {
    const productId = await product({ [a]: 10 });
    const moves = await Promise.allSettled([move(productId, 6, null, w1), move(productId, 6, null, w2)]);
    expect(moves.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [all, floor, one, two] = await places(productId);
    expect([all, floor, one + two]).toEqual([10, 4, 6]);
    // A sale and a move fighting over the last four on the floor.
    const race = await Promise.allSettled([sell(sale(productId, 4)), move(productId, 4, null, w2)]);
    expect(race.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const after = await places(productId);
    expect(after[1]).toBe(0);
    expect(after[0]).toBe(after[2]! + after[3]!);
  }, 30_000);

  it('refuses a sale from a short place with nothing half saved, and says what each place holds', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 8, null, w1);
    const input = sale(productId, 3);
    await expect(sell(input)).rejects.toThrow(/Only 2 on the shop floor.*Back store: 8/);
    expect(await db.salesOrder.count({ where: { idempotencyKey: input.idempotencyKey } })).toBe(0);
    expect(await db.payment.count({ where: { idempotencyKey: { contains: input.idempotencyKey } } })).toBe(0);
    await expect(sell(sale(productId, 9, { warehouseId: w1 }))).rejects.toThrow(/Only 8 in Back store/);
    // More than the whole branch holds: refused as today, now with the places.
    await expect(sell(sale(productId, 11))).rejects.toThrow(/only 10 units are in stock.*Shop floor: 2.*Back store: 8/);
    await expect(sell(sale(productId, 1, { warehouseId: wb }))).rejects.toThrow(/Warehouse not found/);
    expect(await places(productId)).toEqual([10, 2, 8, 0]);
  });

  it('gives a cancelled sale back to its warehouse, and a return to the shop floor unless a place is named', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 6, null, w1);
    const cancelled = await sell(sale(productId, 2, { warehouseId: w1 }));
    expect(await places(productId)).toEqual([8, 4, 4, 0]);
    const fulfillment = await db.salesOrderStockFulfillment.findFirstOrThrow({ where: { salesOrderId: cancelled.id }, include: { stockMovement: true } });
    expect(fulfillment.stockMovement.warehouseId).toBe(w1);
    await SalesOrderInventoryService.restoreStock(cancelled.id, { fulfillmentIds: [fulfillment.id], reason: 'Cancelled' }, admin, context);
    expect(await places(productId)).toEqual([10, 4, 6, 0]);

    const sold = await sell(sale(productId, 3, { warehouseId: w1 }));
    const line = await db.salesOrderItem.findFirstOrThrow({ where: { salesOrderId: sold.id } });
    const giveBack = (quantity: number, warehouseId?: string, stockDisposition: 'SELLABLE' | 'DAMAGED' = 'SELLABLE') => SalesReturnsService.create(sold.id, {
      idempotencyKey: `wh-${randomUUID()}`, items: [{ salesOrderItemId: line.id, quantity, stockDisposition, conditionNote: 'Unopened', warehouseId }],
      returnDeliveryFee: false, refundMethod: 'CASH_OUT', reason: 'Customer changed their mind', overrideReturnWindow: false, windowOverrideReason: null, accountPassword: FIXTURE_PASSWORD,
    }, admin, context, scope(a));
    const floorReturn = await giveBack(1);
    expect(await places(productId)).toEqual([8, 5, 3, 0]);
    const storeReturn = await giveBack(1, w2);
    expect(await places(productId)).toEqual([9, 5, 3, 1]);
    // Reversing each return takes the unit back from where that return put it.
    await SalesReturnReversalsService.reverse(storeReturn.id, { reason: 'Undo this return', cashRefundRecovered: true }, admin, context, scope(a));
    expect(await places(productId)).toEqual([8, 5, 3, 0]);
    await SalesReturnReversalsService.reverse(floorReturn.id, { reason: 'Undo this return', cashRefundRecovered: true }, admin, context, scope(a));
    expect(await places(productId)).toEqual([7, 4, 3, 0]);
    // A damaged unit put back on the shelf later goes to the chosen place.
    const damaged = await giveBack(1, undefined, 'DAMAGED');
    const item = await db.salesReturnItem.findFirstOrThrow({ where: { salesReturnId: damaged.id } });
    await DamagedReturnRecoveryService.recover(damaged.id, item.id, 'Repaired', admin, {}, scope(a), w2);
    expect(await places(productId)).toEqual([8, 4, 3, 1]);
  }, 30_000);

  it('receives into a warehouse and voids from the same place', async () => {
    const productId = await product({ [a]: 1 });
    const receive = () => SupplierReceivingsService.create({ idempotencyKey: `wh-${randomUUID()}`, items: [{ productId, quantity: 5, warehouseId: w1 }] }, admin, scope(a));
    const first = await receive();
    expect(await places(productId)).toEqual([6, 1, 5, 0]);
    await move(productId, 1, w1, null);
    await expect(SupplierReceivingsService.void(first.id, { reason: 'Wrong delivery', password: 'x' } as never, admin, context)).rejects.toThrow(/Back store/);
    await move(productId, 1, null, w1);
    await SupplierReceivingsService.void(first.id, { reason: 'Wrong delivery', password: 'x' } as never, admin, context);
    expect(await places(productId)).toEqual([1, 1, 0, 0]);
    const supplier = await db.supplier.create({ data: { branchId: a, name: `WH supplier ${randomUUID()}`, phone: '00000000', createdById: admin.userId } });
    await SupplierPurchasesService.create(supplier.id, createSupplierPurchaseSchema.parse({
      idempotencyKey: `wh-${randomUUID()}`, currency: 'USD', transactionDate: today, description: 'Warehouse delivery', lines: [{ kind: 'EXISTING_PRODUCT', productId, quantity: 2, unitPrice: '3.00', warehouseId: w2 }],
    }), admin, {}, scope(a));
    expect(await places(productId)).toEqual([3, 1, 0, 2]);
  });

  it('lets staff move in their own branch only, and only an admin manage warehouses', async () => {
    const productId = await product({ [a]: 3, [b]: 3 });
    await move(productId, 1, null, w1, staff);
    await expect(WarehousesService.move({ productId, quantity: 1, fromWarehouseId: null, toWarehouseId: wb, idempotencyKey: `wh-${randomUUID()}` }, staff, scope(b))).rejects.toThrow(/no access/);
    // A warehouse of another branch cannot be named from this one.
    await expect(move(productId, 1, null, wb, staff)).rejects.toThrow(/Warehouse not found/);
    await expect(WarehousesService.create({ name: 'Staff store' }, staff, scope(a))).rejects.toThrow(/administrator/i);
    await expect(WarehousesService.update(w1, { name: 'Renamed' }, staff, scope(a))).rejects.toThrow(/administrator/i);
    await expect(WarehousesService.list(staff, scope(b))).rejects.toThrow();
    const listed = await WarehousesService.list(staff, scope(a));
    expect(listed.map((row) => row.name).sort()).toEqual(['Back store', 'Roof store']);
  });

  it('reads places, used pieces and utilization without any cost', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 6, null, w1);
    const listed = await WarehousesService.list(admin, scope(a));
    const back = listed.find((row) => row.id === w1)!;
    const used = (await db.warehouseStock.aggregate({ where: { warehouseId: w1 }, _sum: { quantity: true } }))._sum.quantity!;
    expect(back).toMatchObject({ capacity: 100, used, utilization: used, isActive: true });
    expect(listed.find((row) => row.id === w2)!.utilization).toBeNull();
    const view = await WarehousesService.productPlaces(productId, staff, scope(a));
    expect(view.branches).toEqual([expect.objectContaining({ branchId: a, total: 10, shopFloor: 4, warehouses: expect.arrayContaining([expect.objectContaining({ id: w1, quantity: 6 })]) })]);
    const stockedIn = await WarehousesService.products(w1, { search: 'warehouse fridge' }, staff, scope(a));
    expect(stockedIn.items).toEqual(expect.arrayContaining([expect.objectContaining({ productId, quantity: 6 })]));
    // Arabic spelling differences and words in another order still find it.
    await db.product.update({ where: { id: productId }, data: { name: 'مروحة أرضية' } });
    for (const search of ['مروحه ارضيه', 'ارضية مروحة', productId]) {
      expect((await WarehousesService.products(w1, { search }, staff, scope(a))).items.map((row) => row.productId)).toContain(productId);
    }
    expect((await WarehousesService.products(w1, { search: 'zz-nothing' }, staff, scope(a))).total).toBe(0);
    expect(JSON.stringify([listed, view, stockedIn])).not.toMatch(/cost/i);
    await expect(WarehousesService.products(wb, {}, staff, scope(a))).rejects.toThrow(/Warehouse not found/);
    const [selling] = await NewSaleService.stock([productId]);
    expect(selling!.branches.find((branch) => branch.id === a)).toMatchObject({ quantity: 10, shopFloor: 4, warehouses: expect.arrayContaining([{ id: w1, name: 'Back store', quantity: 6 }]) });
  });

  it('refuses to deactivate a warehouse that holds stock, and gives an undo to the floor once it is off', async () => {
    const extra = (await WarehousesService.create({ name: `Temporary ${randomUUID().slice(0, 6)}` }, admin, scope(a))).id;
    const productId = await product({ [a]: 4 });
    await move(productId, 2, null, extra);
    const sold = await sell(sale(productId, 1, { warehouseId: extra }));
    await expect(WarehousesService.update(extra, { isActive: false }, admin, scope(a))).rejects.toThrow(/holds stock/);
    await move(productId, 1, extra, null);
    await WarehousesService.update(extra, { isActive: false }, admin, scope(a));
    await expect(move(productId, 1, null, extra)).rejects.toThrow(/not active/);
    await expect(addStock(productId, 1, extra)).rejects.toThrow(/not active/);
    const fulfillment = await db.salesOrderStockFulfillment.findFirstOrThrow({ where: { salesOrderId: sold.id } });
    await SalesOrderInventoryService.restoreStock(sold.id, { fulfillmentIds: [fulfillment.id], reason: 'Cancelled' }, admin, context);
    expect([await total(productId), await stored(productId, extra)]).toEqual([4, 0]);
  });

  it('refuses the same name in other capital letters, in this branch only', async () => {
    const name = `Shed ${randomUUID().slice(0, 6)}`;
    const first = await WarehousesService.create({ name }, admin, scope(a));
    await expect(WarehousesService.create({ name: name.toUpperCase() }, admin, scope(a))).rejects.toMatchObject({ code: 'WAREHOUSE_NAME_TAKEN' });
    await expect(WarehousesService.update(w2, { name: name.toUpperCase() }, admin, scope(a))).rejects.toMatchObject({ code: 'WAREHOUSE_NAME_TAKEN' });
    expect((await WarehousesService.update(first.id, { name: name.toUpperCase() }, admin, scope(a))).name).toBe(name.toUpperCase());
    await WarehousesService.create({ name }, admin, scope(b));
  });

  it('moves an older imported product whose id is not a strict UUID', async () => {
    // Version and variant digits outside the RFC values, as in old product imports.
    const id = randomUUID(), productId = `${id.slice(0, 14)}0${id.slice(15, 19)}1${id.slice(20)}`;
    expect(moveHistorySchema.safeParse({ productId }).success).toBe(true);
    await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up old import', model: 'WH', trackStock: true, costPrice: '5.00', createdById: admin.userId } });
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: a, quantity: 3, userId: admin.userId, reason: 'Warehouse opening' }));
    await WarehousesService.move(moveStockSchema.parse({ productId, quantity: 2, fromWarehouseId: null, toWarehouseId: w1, idempotencyKey: `wh-${randomUUID()}` }), staff, scope(a));
    expect(await places(productId)).toEqual([3, 1, 2, 0]);
  });

  it('leaves a branch without a warehouse, and requests that name no place, as before', async () => {
    const plain = await product({ [b]: 5 });
    await expect(InventoryService.removeStock(plain, { quantity: 6, reason: 'Too many' }, admin, { branchScope: scope(b) })).rejects.toThrow(/Insufficient stock in this location; 5 units available\. \/ /);
    await InventoryService.correctStockCount(plain, { targetTotal: 0, reason: 'Empty' }, admin, { branchScope: scope(b) });
    expect(await total(plain, b)).toBe(0);
    expect(await db.stockMovement.count({ where: { productId: plain, warehouseId: { not: null } } })).toBe(0);
    // An older phone or the PC page today sends no place at all.
    const old = newSaleSchema.parse({ idempotencyKey: `wh-${randomUUID()}`, mode: 'QUICK', orderDate: today, items: [{ productId: plain, quantity: 1, unitPrice: '10.00' }], payments: [{ method: 'CASH', currency: 'USD', amount: '10.00' }] });
    expect(old.items[0]).not.toHaveProperty('warehouseId');
  });

  it('a change on the shop floor is checked against the branch total', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 6, null, w1);
    const add = (expectedBefore: number) => InventoryService.addStock(productId, { quantity: 1, reason: 'Phone add', expectedBefore }, admin, context);
    await expect(add(4)).rejects.toThrow(/Stock changed/);
    await add(10);
    expect(await places(productId)).toEqual([11, 5, 6, 0]);
  });
  it('says to count the warehouse when a whole-branch count is below what it holds', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 6, null, w1);
    await expect(count(productId, 5)).rejects.toThrow(/warehouses of this branch hold 6, so the whole branch cannot be 5.*Count the warehouse itself first/);
    expect(await places(productId)).toEqual([10, 4, 6, 0]);
    await count(productId, 1, w1);
    await count(productId, 5);
    expect(await places(productId)).toEqual([5, 4, 1, 0]);
  });

  it('names the warehouse a return request asks for, and says when it no longer takes goods', async () => {
    const productId = await product({ [a]: 5 });
    const later = await WarehousesService.create({ name: `Request store ${randomUUID().slice(0, 6)}` }, admin, scope(a));
    const sold = await sell(sale(productId, 2));
    const line = await db.salesOrderItem.findFirstOrThrow({ where: { salesOrderId: sold.id } });
    await SalesReturnRequestsService.submit(sold.id, {
      idempotencyKey: `wh-${randomUUID()}`, items: [{ salesOrderItemId: line.id, quantity: 1, stockDisposition: 'SELLABLE', conditionNote: null, warehouseId: later.id }],
      returnDeliveryFee: false, refundMethod: 'CASH_OUT', reason: 'Customer changed their mind', overrideReturnWindow: false, windowOverrideReason: null, accountPassword: FIXTURE_PASSWORD,
    }, staff, context, scope(a));
    const asked = async () => (await SalesReturnRequestsService.list('PENDING', admin, scope(a))).find((row) => row.salesOrderId === sold.id)!.lines;
    expect(await asked()).toEqual([expect.objectContaining({ quantity: 1, warehouse: { name: later.name, isActive: true } })]);
    await WarehousesService.update(later.id, { isActive: false }, admin, scope(a));
    expect(await asked()).toEqual([expect.objectContaining({ warehouse: { name: later.name, isActive: false } })]);
  }, 30_000);

  it('never takes from a warehouse by itself when a change names no place', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 6, null, w1);
    await expect(removeStock(productId, 5)).rejects.toThrow(/Only 4 on the shop floor/);
    await expect(count(productId, 5)).rejects.toThrow(/warehouse/i);
    await count(productId, 8);
    expect(await places(productId)).toEqual([8, 2, 6, 0]);
    await count(productId, 5, w1);
    expect(await places(productId)).toEqual([7, 2, 5, 0]);
    await removeStock(productId, 2, w1);
    await addStock(productId, 4, w2);
    expect(await places(productId)).toEqual([9, 2, 3, 4]);
    expect((await branchStockChecks(db, undefined, [productId])).filter((check) => check.count > 0)).toEqual([]);
  });

  it('holds a Missing report against its warehouse and releases it there', async () => {
    const productId = await product({ [a]: 5 });
    await move(productId, 3, null, w1);
    const entry = await StockExceptionsService.report({ kind: 'MISSING', productId, quantity: 2, reason: 'Not on the shelf', warehouseId: w1 }, admin, scope(a));
    expect(await places(productId)).toEqual([3, 2, 1, 0]);
    await StockExceptionsService.closeMissing(entry.id, { reason: 'FOUND' }, admin, scope(a));
    expect(await places(productId)).toEqual([5, 2, 3, 0]);
    const broken = await StockExceptionsService.report({ kind: 'NOT_SELLABLE', productId, quantity: 1, reason: 'Dented', warehouseId: w1 }, admin, scope(a));
    await StockExceptionsService.changeStatus(broken.id, { status: 'WRITTEN_OFF' }, admin, scope(a));
    expect(await places(productId)).toEqual([4, 2, 2, 0]);
  });

  it('transfers four of ten from a warehouse, leaving six and four with cost unchanged, once', async () => {
    const productId = await product({ [a]: 10 });
    await move(productId, 6, null, w1);
    const cost = () => db.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true, valuedQuantity: true, inventoryValueUsd: true, averageCostUsd: true } });
    const before = await cost();
    const draft = await StockTransfersService.create({ fromBranchId: a, toBranchId: b, items: [{ productId, quantity: 4 }], idempotencyKey: `wh-${randomUUID()}` }, admin, scope(a));
    const lineId = draft.items[0]!.id;
    // Four on the floor: sending from the floor is allowed, from the empty roof store it is not.
    await expect(StockTransfersService.send(draft.id, admin, scope(a), { places: [{ lineId, warehouseId: w2 }] })).rejects.toThrow(/Only 0 in Roof store/);
    await StockTransfersService.send(draft.id, admin, scope(a), { places: [{ lineId, warehouseId: w1 }] });
    await StockTransfersService.send(draft.id, admin, scope(a), { places: [{ lineId, warehouseId: w1 }] });
    expect(await places(productId)).toEqual([6, 4, 2, 0]);
    const receipt = { items: [{ lineId, receivedQuantity: 4, shortQuantity: 0, warehouseId: wb }] };
    await StockTransfersService.receive(draft.id, receipt, admin, scope(b));
    await StockTransfersService.receive(draft.id, receipt, admin, scope(b));
    expect([await total(productId, a), await total(productId, b), await stored(productId, wb)]).toEqual([6, 4, 4]);
    expect(await cost()).toEqual(before);
    const again = await StockTransfersService.create({ fromBranchId: a, toBranchId: b, items: [{ productId, quantity: 2 }], idempotencyKey: `wh-${randomUUID()}` }, admin, scope(a));
    await StockTransfersService.send(again.id, admin, scope(a), { places: [{ lineId: again.items[0]!.id, warehouseId: w1 }] });
    await StockTransfersService.cancel(again.id, { reason: 'Not needed' }, admin, scope(a));
    expect(await places(productId)).toEqual([6, 4, 2, 0]);
  }, 30_000);

  it('sells from another branch\'s warehouse when the seller names it', async () => {
    const productId = await product({ [a]: 0, [b]: 4 });
    await WarehousesService.move({ productId, quantity: 4, fromWarehouseId: null, toWarehouseId: wb, idempotencyKey: `wh-${randomUUID()}` }, admin, scope(b));
    await expect(sell(sale(productId, 1, { stockSource: 'FROM_BRANCH', stockBranchId: b }))).rejects.toThrow(/Only 0 on the shop floor.*Other branch store: 4/);
    await sell(sale(productId, 1, { stockSource: 'FROM_BRANCH', stockBranchId: b, warehouseId: wb }));
    expect([await total(productId, a), await total(productId, b), await stored(productId, wb)]).toEqual([0, 3, 3]);
  });

  it('sends warehouses, quantities and moves to the phones as records of their branch', async () => {
    const productId = await product({ [a]: 3 });
    const done = await move(productId, 2, null, w1);
    const row = await db.warehouseStock.findUniqueOrThrow({ where: { warehouseId_productId: { warehouseId: w1, productId } } });
    for (const [entity, id] of [['warehouse', w1], ['warehouse_stock', row.id], ['warehouse_move', done.id]] as const) {
      expect(await db.syncChange.count({ where: { entity, entityId: id, branchId: a } }), entity).toBeGreaterThan(0);
      const record = await buildSyncRecord({ entity, entityId: id, branchId: a }, scope(a));
      expect(record).toMatchObject({ entity, id, branchId: a, op: 'upsert', minRole: null });
      expect(JSON.stringify(record)).not.toMatch(/cost/i);
      expect(await buildSyncRecord({ entity, entityId: id, branchId: a }, scope(b)), entity).toBeNull();
      expect((await sourcePage(entity, '', '1970-01-01', scope(a))).records.length, entity).toBeGreaterThan(0);
    }
    // The product record older phones read still carries the branch total.
    const product_ = await buildSyncRecord({ entity: 'product', entityId: productId, branchId: null }, scope(a));
    expect(product_).toMatchObject({ data: { branchQuantities: [expect.objectContaining({ branchId: a, quantity: 3 })] } });
    await move(productId, 2, w1, null);
    expect(await buildSyncRecord({ entity: 'warehouse_stock', entityId: row.id, branchId: a }, scope(a))).toBeNull();
  });

  it('names the place on stock history, receiving documents, transfers and reports, and can create a warehouse switched off', async () => {
    const productId = await product({ [a]: 6, [b]: 0 });
    await move(productId, 4, null, w1);
    const name = (await db.warehouse.findUniqueOrThrow({ where: { id: w1 } })).name;
    await addStock(productId, 1, w1);
    const history = await StockReadService.movements({ productId }, admin, scope(a));
    expect(history.items[0]).toMatchObject({ warehouse: { id: w1, name } });
    expect((await InventoryService.getProductInventory(productId, admin, scope(a))).recentMovements[0]).toMatchObject({ warehouse: { name } });
    const supplierId = (await db.supplier.create({ data: { name: `Made-up supplier ${randomUUID()}`, phone: '70000000', branchId: a, createdById: admin.userId } })).id;
    const receipt = await SupplierReceivingsService.create({ idempotencyKey: `wh-${randomUUID()}`, supplierId, receivedOn: today, items: [{ productId, quantity: 1, warehouseId: w1 }] }, admin, scope(a));
    expect((await SupplierReceivingsService.get(receipt.id, admin)).items[0]!.stockMovement).toMatchObject({ warehouse: { name } });
    const draft = await StockTransfersService.create({ fromBranchId: a, toBranchId: b, items: [{ productId, quantity: 1 }], idempotencyKey: `wh-${randomUUID()}` }, admin, scope(a));
    await StockTransfersService.send(draft.id, admin, scope(a), { places: [{ lineId: draft.items[0]!.id, warehouseId: w1 }] });
    expect((await StockTransfersService.get(draft.id, admin, scope(a))).items[0]).toMatchObject({ outMovement: { warehouse: { name } }, inMovement: null });
    const report = await StockExceptionsService.report({ productId, kind: 'MISSING', quantity: 1, reason: 'Made-up report', warehouseId: w1 }, admin, scope(a));
    expect(report).toMatchObject({ warehouseName: name });
    const off = await WarehousesService.create({ name: `Off ${randomUUID().slice(0, 8)}`, isActive: false }, admin, scope(a));
    expect(off.isActive).toBe(false);
  }, 30_000);
});
