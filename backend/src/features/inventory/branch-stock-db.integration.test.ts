import { PrismaClient, StockMovementType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
afterAll(() => db.$disconnect());
const admin = randomUUID();
const employee = randomUUID();
const accountant = randomUUID();
const a = randomUUID();
const b = randomUUID();
const reason = 'Phase 2A fixture';

database('one branch stock writer', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    expect(url.pathname).toBe('/homeconnect_test_phase2a');
    await db.user.createMany({ data: [
      { id: admin, username: `p2a-admin-${admin}`, password: 'unused', fullName: 'Phase 2A admin', role: 'ADMIN' },
      { id: employee, username: `p2a-employee-${employee}`, password: 'unused', fullName: 'Phase 2A employee', role: 'EMPLOYEE' },
      { id: accountant, username: `p2a-accountant-${accountant}`, password: 'unused', fullName: 'Phase 2A accountant', role: 'ACCOUNTANT' },
    ] });
    await db.branch.createMany({ data: [
      { id: a, code: `A-${a}`, name: `Branch A ${a}`, createdById: admin },
      { id: b, code: `B-${b}`, name: `Branch B ${b}`, createdById: admin },
    ] });
    await db.userBranchAccess.createMany({ data: [employee, accountant].map((userId) => ({ userId, branchId: a, grantedById: admin })) });
    await writer();
  }, 30_000);

  async function product(unassigned = 0) {
    const id = randomUUID();
    await db.product.create({ data: { id, sku: id, name: 'Made-up stock product', model: 'P2A', trackStock: true, stockQuantity: unassigned, unassignedQuantity: unassigned, unassignedStartingQuantity: unassigned, createdById: admin } });
    return id;
  }
  async function writer() { return (await import('./branch-stock.service.js')).BranchStockService; }
  async function open(productId: string, branchId: string, quantity: number) {
    const service = await writer();
    return runFinancialTransaction((tx) => service.open(tx, { productId, branchId, quantity, userId: admin, reason }));
  }
  async function balance(productId: string) {
    const p = await db.product.findUniqueOrThrow({ where: { id: productId }, include: { branchStock: true } });
    return { total: p.stockQuantity, unassigned: p.unassignedQuantity, a: p.branchStock.find((row) => row.branchId === a)?.quantity ?? 0, b: p.branchStock.find((row) => row.branchId === b)?.quantity ?? 0 };
  }

  it('sells only A=1 while B=13 remains untouched; two simultaneous last-unit sales produce one conflict', async () => {
    const id = await product(); const service = await writer();
    await open(id, a, 1); await open(id, b, 13);
    const sell = () => runFinancialTransaction((tx) => service.change(tx, { productId: id, branchId: a, quantityChange: -1, movementType: StockMovementType.SALE_FULFILLMENT, userId: employee, reason, requireOpened: true }));
    const attempts = await Promise.allSettled([sell(), sell()]);
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(await balance(id)).toEqual({ total: 13, unassigned: 0, a: 0, b: 13 });
    await expect(sell()).rejects.toThrow(/stock|متوفر/i);
  });

  it('records first and later zero openings and rejects opening the same branch twice', async () => {
    const id = await product();
    await Promise.all([open(id, a, 0), open(id, b, 0)]);
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'OPENING_BALANCE' } })).toBe(1);
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'BRANCH_OPENING' } })).toBe(0);
    expect(await db.productBranchStock.count({ where: { productId: id, openedById: admin, openedAt: { not: null } } })).toBe(2);
    await expect(open(id, a, 0)).rejects.toThrow(/already|مسبق/i);
  });

  it('refuses double counting unassigned 14 and places 1 + 12 then writes off 1', async () => {
    const id = await product(14); const service = await writer();
    await expect(open(id, a, 13)).rejects.toThrow(/Place stock|توزيع/);
    const key = randomUUID();
    const place = (branchId: string, quantity: number, idempotencyKey = randomUUID()) => runFinancialTransaction((tx) => service.place(tx, { productId: id, branchId, quantity, reason, userId: admin, idempotencyKey }));
    await place(a, 1, key); await place(a, 1, key);
    await expect(place(b, 14)).rejects.toThrow();
    await place(b, 12);
    await runFinancialTransaction((tx) => service.writeOff(tx, { productId: id, quantity: 1, reason, userId: admin, idempotencyKey: randomUUID() }));
    expect(await balance(id)).toEqual({ total: 13, unassigned: 0, a: 1, b: 12 });
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'STOCK_PLACEMENT' } })).toBe(2);
  });

  it('serializes two placements of the last unassigned unit', async () => {
    const id = await product(1); const service = await writer();
    const place = (branchId: string) => runFinancialTransaction((tx) => service.place(tx, { productId: id, branchId, quantity: 1, reason, userId: admin, idempotencyKey: randomUUID() }));
    const results = await Promise.allSettled([place(a), place(b)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const result = await balance(id);
    expect(result.total).toBe(1); expect(result.unassigned).toBe(0); expect(result.a + result.b).toBe(1);
  });

  it('refuses inaccessible stock to both employee and accountant and rechecks demoted admin', async () => {
    const id = await product(); const service = await writer(); await open(id, b, 2);
    for (const userId of [employee, accountant]) {
      await expect(runFinancialTransaction((tx) => service.change(tx, { productId: id, branchId: b, quantityChange: -1, movementType: 'MANUAL_REMOVE', userId, reason }))).rejects.toThrow(/access|found|صلاحية/i);
    }
    await db.user.update({ where: { id: admin }, data: { role: 'EMPLOYEE' } });
    try { await expect(open(id, a, 0)).rejects.toThrow(); }
    finally { await db.user.update({ where: { id: admin }, data: { role: 'ADMIN' } }); }
  });

  it('keeps an unmigrated old receiving void in unassigned and refuses a shortfall', async () => {
    const id = await product(3); const service = await writer();
    const original = await db.stockMovement.create({ data: { productId: id, movementType: 'PURCHASE_RECEIPT', quantityChange: 3, quantityBefore: 0, quantityAfter: 3, reason, createdById: admin } });
    await runFinancialTransaction(tx => service.change(tx, { productId: id, originalMovementId: original.id, quantityChange: -2, movementType: 'PURCHASE_RECEIPT_REVERSAL', userId: admin, reason }));
    expect(await balance(id)).toEqual({ total: 1, unassigned: 1, a: 0, b: 0 });
    await expect(runFinancialTransaction(tx => service.change(tx, { productId: id, originalMovementId: original.id, quantityChange: -2, movementType: 'PURCHASE_RECEIPT_REVERSAL', userId: admin, reason }))).rejects.toThrow();
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'UNASSIGNED_REMOVE' } })).toBe(1);
  });

  it('refuses an old phone count, accepts a branch count, and replays a no-op count without applying it again', async () => {
    const id = await product(); await open(id, a, 2); await open(id, b, 13);
    const { InventoryService } = await import('./inventory.service.js');
    const context = { branchScope: { mode: 'single' as const, branchIds: [a] }, phoneAction: true };
    const user = { userId: admin, role: 'ADMIN' };
    await expect(InventoryService.correctStockCount(id, { targetTotal: 15, reason }, user, context)).rejects.toThrow('Update the phone app before counting stock.');
    const count = { targetTotal: 2, reason, stockScope: 'BRANCH' as const, idempotencyKey: randomUUID() };
    await InventoryService.correctStockCount(id, count, user, context);
    await InventoryService.addStock(id, { quantity: 1, reason, stockScope: 'BRANCH' }, user, context);
    await InventoryService.correctStockCount(id, count, user, context);
    expect(await balance(id)).toEqual({ total: 16, unassigned: 0, a: 3, b: 13 });
  });

  it('keeps old phone delta-add actions usable and repeatable even with an old total expectation', async () => {
    const id = await product(); await open(id, a, 1); await open(id, b, 13);
    const { InventoryService } = await import('./inventory.service.js');
    const input = { quantity: 1, expectedBefore: 14, reason, referenceType: 'SYNC_ACTION', referenceId: randomUUID() };
    const context = { branchScope: { mode: 'single' as const, branchIds: [a] }, phoneAction: true };
    await InventoryService.addStock(id, input, { userId: admin, role: 'ADMIN' }, context);
    await InventoryService.addStock(id, input, { userId: admin, role: 'ADMIN' }, context);
    expect(await balance(id)).toEqual({ total: 15, unassigned: 0, a: 2, b: 13 });
  });

  it.each([
    ['addStock', 12], ['removeStock', 8], ['markDamagedLost', 8], ['returnToStock', 12],
  ] as const)('manual %s changes one branch and keeps the aggregate exact', async (method, expected) => {
    const id = await product(); await open(id, a, 10); await open(id, b, 13);
    const { InventoryService } = await import('./inventory.service.js');
    await InventoryService[method](id, { quantity: 2, reason, stockScope: 'BRANCH' }, { userId: admin, role: 'ADMIN' }, { branchScope: { mode: 'single', branchIds: [a] } });
    expect(await balance(id)).toEqual({ total: expected + 13, unassigned: 0, a: expected, b: 13 });
  });
  it('requires an explicit first opening for an empty branch; a count can open an existing positive receiving balance', async () => {
    const id = await product(); const service = await writer();
    await expect(runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, targetQuantity: 2, movementType: 'STOCK_COUNT', userId: admin, reason }))).rejects.toMatchObject({ code: 'BRANCH_OPENING_REQUIRED' });
    expect(await balance(id)).toEqual({ total: 0, unassigned: 0, a: 0, b: 0 });
    await runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, quantityChange: 4, movementType: 'PURCHASE_RECEIPT', userId: admin, reason }));
    await runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, targetQuantity: 3, movementType: 'STOCK_COUNT', userId: admin, reason }));
    expect((await db.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId: id, branchId: a } } })).openedAt).not.toBeNull();
    expect(await balance(id)).toEqual({ total: 3, unassigned: 0, a: 3, b: 0 });
  });

  it('replays a pre-upgrade phone add after adding the optional marker without exposing its old global balance to staff', async () => {
    const id = await product(14), service = await writer(), actionId = randomUUID();
    await db.stockMovement.create({ data: { productId: id, movementType: 'OPENING_BALANCE', quantityChange: 13, quantityBefore: 0, quantityAfter: 13, reason, createdById: admin } });
    await db.stockMovement.create({ data: { productId: id, movementType: 'MANUAL_ADD', quantityChange: 1, quantityBefore: 13, quantityAfter: 14, reason, createdById: employee, referenceType: 'SYNC_ACTION', referenceId: actionId } });
    await runFinancialTransaction(tx => service.place(tx, { productId: id, branchId: a, quantity: 1, userId: admin, reason, idempotencyKey: randomUUID() }));
    await runFinancialTransaction(tx => service.place(tx, { productId: id, branchId: b, quantity: 13, userId: admin, reason, idempotencyKey: randomUUID() }));
    const { InventoryService } = await import('./inventory.service.js');
    const result = await InventoryService.addStock(id, { quantity: 1, expectedBefore: 13, reason, stockScope: 'BRANCH', referenceType: 'SYNC_ACTION', referenceId: actionId }, { userId: employee, role: 'EMPLOYEE' }, { phoneAction: true, branchScope: { mode: 'single', branchIds: [a] } });
    expect(result.product.stockQuantity).toBe(1); expect(result.movement).toBeNull();
    expect(await balance(id)).toEqual({ total: 14, unassigned: 0, a: 1, b: 13 });
  });

  it('accepts a legacy LAN delta against the fresh branch read and refuses its lost-reply repeat', async () => {
    const id = await product(); await open(id, a, 1); await open(id, b, 13);
    const { InventoryService } = await import('./inventory.service.js');
    const input = { quantity: 1, expectedBefore: 1, reason };
    const actor = { userId: employee, role: 'EMPLOYEE' }, context = { phoneAction: true, branchScope: { mode: 'single' as const, branchIds: [a] } };
    await InventoryService.addStock(id, input, actor, context);
    await expect(InventoryService.addStock(id, input, actor, context)).rejects.toThrow(/Stock changed/);
    expect(await balance(id)).toEqual({ total: 15, unassigned: 0, a: 2, b: 13 });
  });

});
