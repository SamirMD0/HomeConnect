import { assertPhase2aDatabase, retirePhase2aBranches } from '../../test/phase2a-database';
import { PrismaClient, StockMovementType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
afterAll(async () => { try { await retirePhase2aBranches(db, [admin]); } finally { await db.$disconnect(); } });
const admin = randomUUID();
const employee = randomUUID();
const accountant = randomUUID();
const a = randomUUID();
const b = randomUUID();
const reason = 'Phase 2A fixture';

database('one branch stock writer', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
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

  async function product(unassigned = 0): Promise<string> {
    const id = randomUUID();
    await db.product.create({ data: { id, sku: id, name: 'Made-up stock product', model: 'P2A', trackStock: true, stockQuantity: unassigned, valuedQuantity: unassigned, averageCostUsd: unassigned ? 0 : null, unassignedQuantity: unassigned, unassignedStartingQuantity: unassigned, createdById: admin } });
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
  it.each(['MANUAL_REMOVE', 'STOCK_COUNT', 'DAMAGE_LOSS'] as const)('refuses employee and accountant %s after checking the current database role', async movementType => {
    const id = await product(); await open(id, a, 3); const service = await writer();
    for (const userId of [employee, accountant]) await expect(runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, movementType, userId, reason, quantityChange: -1 }))).rejects.toMatchObject({ statusCode: 403 });
    expect((await balance(id)).a).toBe(3);
  });
  it('refuses over-removal using the selected branch, and refuses untracked products', async () => {
    const id = await product(); await open(id, a, 1); await open(id, b, 13); const service = await writer();
    await expect(runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, movementType: 'MANUAL_REMOVE', userId: admin, reason, quantityChange: -2 }))).rejects.toMatchObject({ code: 'INSUFFICIENT_BRANCH_STOCK' });
    expect(await balance(id)).toEqual({ total: 14, unassigned: 0, a: 1, b: 13 });
    await db.product.update({ where: { id }, data: { trackStock: false } });
    await expect(runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, movementType: 'MANUAL_ADD', userId: employee, reason, quantityChange: 1 }))).rejects.toThrow(/tracking is disabled/);
  });
  it('audits a PIN-confirmed phone count as paired-phone', async () => {
    const id = await product(); await open(id, a, 3);
    const { InventoryService } = await import('./inventory.service.js');
    await InventoryService.correctStockCount(id, { targetTotal: 2, reason, stockScope: 'BRANCH' }, { userId: admin, role: 'ADMIN', pinConfirmed: true }, { branchScope: { mode: 'single', branchIds: [a] }, phoneAction: true });
    const audit = await db.adminVerificationLog.findFirst({ where: { userId: admin, action: 'STOCK_COUNT' }, orderBy: { attemptedAt: 'desc' } });
    expect(audit?.ipAddress).toBe('paired-phone');
  });
  it('serializes overlapping batch openings and writes each product once', async () => {
    const ids = await Promise.all([product(), product(), product()]);
    const { InventoryService } = await import('./inventory.service.js');
    const batch = (productIds: string[]) => InventoryService.batchVerifyOpeningCount({ items: productIds.map(productId => ({ productId, openingCount: 2 })) }, { userId: admin, role: 'ADMIN' }, { branchScope: { mode: 'single', branchIds: [a] } });
    const results = await Promise.all([batch(ids.slice(0, 2)), batch(ids.slice(1))]);
    expect(results.reduce((sum, result) => sum + ('written' in result ? result.written.length : 0), 0)).toBe(3);
    expect(await db.stockMovement.count({ where: { productId: { in: ids }, movementType: 'OPENING_BALANCE' } })).toBe(3);
    expect(await db.productBranchStock.count({ where: { productId: { in: ids }, branchId: a, quantity: 2 } })).toBe(3);
  });
  it('keeps batch opening movement values, fixed reason and shared batch reference', async () => {
    const ids = await Promise.all([product(), product()]);
    const { InventoryService } = await import('./inventory.service.js');
    const result = await InventoryService.batchVerifyOpeningCount({ items: ids.map((productId, i) => ({ productId, openingCount: i + 2, note: 'Shelf' })) }, { userId: admin, role: 'ADMIN' }, { branchScope: { mode: 'single', branchIds: [a] } });
    expect(result.dryRun).toBe(false);
    const movements = await db.stockMovement.findMany({ where: { productId: { in: ids } } });
    expect(movements).toHaveLength(2);
    for (const movement of movements) expect(movement).toMatchObject({ branchId: a, movementType: 'OPENING_BALANCE', quantityBefore: 0, quantityChange: ids.indexOf(movement.productId) + 2, quantityAfter: ids.indexOf(movement.productId) + 2, reason: 'Initial shop-floor stock count / جرد افتتاحي', note: 'Shelf', referenceType: 'MANUAL_BATCH', referenceId: result.batchId, createdById: admin });
  });
  it('batch dry runs and skips preserve already-open, archived and missing rows', async () => {
    const ids = await Promise.all([product(), product(), product()]); await open(ids[0], a, 4);
    await db.product.update({ where: { id: ids[1] }, data: { isActive: false } });
    const { InventoryService } = await import('./inventory.service.js');
    const items = [...ids, randomUUID()].map(productId => ({ productId, openingCount: 2 }));
    const context = { branchScope: { mode: 'single' as const, branchIds: [a] } };
    const dry = await InventoryService.batchVerifyOpeningCount({ items, dryRun: true }, { userId: admin, role: 'ADMIN' }, context);
    expect(dry.counts).toEqual({ valid: 1, skipped: 3 });
    expect(await db.stockMovement.count({ where: { productId: { in: ids } } })).toBe(1);
    const result = await InventoryService.batchVerifyOpeningCount({ items }, { userId: admin, role: 'ADMIN' }, context);
    expect(result.counts).toEqual({ written: 1, skipped: 3 });
    expect((await balance(ids[0])).a).toBe(4);
    for (const dryRun of [false, true]) await expect(InventoryService.batchVerifyOpeningCount({ items, dryRun }, { userId: employee, role: 'ADMIN' }, context)).rejects.toMatchObject({ statusCode: 403 });
  });
  it('preserves exact count deltas, bilingual equal-count response, damage and employee returns', async () => {
    const id = await product(); await open(id, a, 5); const { InventoryService } = await import('./inventory.service.js');
    const actor = { userId: admin, role: 'ADMIN' }; const context = { branchScope: { mode: 'single' as const, branchIds: [a] } };
    const equal = await InventoryService.correctStockCount(id, { targetTotal: 5, reason }, actor, context);
    expect(equal).toMatchObject({ changed: false, movement: null }); expect(equal.message).toMatch(/الجرد/);
    for (const [targetTotal, delta] of [[7, 2], [3, -4], [0, -3]]) {
      const result = await InventoryService.correctStockCount(id, { targetTotal, reason }, actor, context);
      expect(result.movement).toMatchObject({ movementType: 'STOCK_COUNT', quantityChange: delta, quantityAfter: targetTotal });
    }
    await InventoryService.returnToStock(id, { quantity: 3, reason }, { userId: employee, role: 'EMPLOYEE' }, context);
    const damaged = await InventoryService.markDamagedLost(id, { quantity: 1, reason }, actor, context);
    expect(damaged.movement).toMatchObject({ movementType: 'DAMAGE_LOSS', quantityChange: -1, quantityBefore: 3, quantityAfter: 2 });
    expect(await db.stockMovement.count({ where: { productId: id, movementType: 'RETURN_TO_STOCK', quantityChange: 3 } })).toBe(1);
  });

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
  it('requires an explicit first opening for an empty branch; a count can open an existing positive unverified balance', async () => {
    const id = await product(); const service = await writer();
    await expect(runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, targetQuantity: 2, movementType: 'STOCK_COUNT', userId: admin, reason }))).rejects.toMatchObject({ code: 'BRANCH_OPENING_REQUIRED' });
    expect(await balance(id)).toEqual({ total: 0, unassigned: 0, a: 0, b: 0 });
    await runFinancialTransaction(tx => service.change(tx, { productId: id, branchId: a, quantityChange: 4, movementType: 'MANUAL_ADD', userId: admin, reason }));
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
