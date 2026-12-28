import { assertPhase2aDatabase, retirePhase2aBranches } from '../../test/phase2a-database';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BranchStockService } from '../inventory/branch-stock.service';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient(); afterAll(async () => { try { await retirePhase2aBranches(db, [admin.userId]); } finally { await db.$disconnect(); } });
const admin = { userId: randomUUID(), role: 'ADMIN' }, sender = { userId: randomUUID(), role: 'EMPLOYEE' }, receiver = { userId: randomUUID(), role: 'ACCOUNTANT' };
const a = randomUUID(), b = randomUUID();
const scope = (id: string) => ({ mode: 'single' as const, branchIds: [id] });
const service = async () => (await import('./stock-transfers.service.js')).StockTransfersService;
const quantity = async (id: string, branchId: string) => (await db.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId: id, branchId } } })).quantity;

database('stock transfers without money effects', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.createMany({ data: [admin, sender, receiver].map((user) => ({ id: user.userId, username: user.userId, password: 'unused', fullName: user.role, role: user.role as 'ADMIN' })) });
    await db.branch.createMany({ data: [a,b].map((id) => ({ id, code: id, name: `Transfer ${id}`, createdById: admin.userId })) });
    await db.userBranchAccess.createMany({ data: [{ userId: sender.userId, branchId: a, grantedById: admin.userId }, { userId: receiver.userId, branchId: b, grantedById: admin.userId }] });
  }, 30_000);
  async function draft() {
    const productId = randomUUID();
    await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up transfer product', model: 'P2A', trackStock: true, createdById: admin.userId } });
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: a, quantity: 3, userId: admin.userId, reason: 'A opening' }));
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: b, quantity: 0, userId: admin.userId, reason: 'B opening' }));
    const transfers = await service();
    const input = { fromBranchId: a, toBranchId: b, items: [{ productId, quantity: 2 }], idempotencyKey: randomUUID() };
    const document = await transfers.create(input, sender, scope(a));
    expect((await transfers.create(input, sender, scope(a))).id).toBe(document.id);
    return { document, productId, transfers };
  }
  it('sends into transit and receives once despite simultaneous repeated requests', async () => {
    const { document, productId, transfers } = await draft();
    await Promise.all([transfers.send(document.id, sender, scope(a)), transfers.send(document.id, sender, scope(a))]);
    expect(await quantity(productId,a)).toBe(1); expect(await quantity(productId,b)).toBe(0);
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity).toBe(1);
    const input = { items: [{ lineId: document.items[0].id, receivedQuantity: 2, shortQuantity: 0 }] };
    await Promise.all([transfers.receive(document.id, input, receiver, scope(b)), transfers.receive(document.id, input, receiver, scope(b))]);
    expect(await quantity(productId,b)).toBe(2);
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity).toBe(3);
    expect(await db.stockMovement.count({ where: { productId, movementType: 'TRANSFER_OUT' } })).toBe(1);
    expect(await db.stockMovement.count({ where: { productId, movementType: 'TRANSFER_IN' } })).toBe(1);
    await expect(transfers.cancel(document.id, { reason: 'Cannot edit received goods' }, admin, scope(a))).rejects.toThrow();
    expect((await (await import('../maintenance/invariants/branch-stock-invariants.js')).branchStockChecks(db, undefined, [productId])).every(check => check.count === 0)).toBe(true);
  });
  it('sends from the warehouse named by product, as a phone that queued create and send does', async () => {
    const { document, productId, transfers } = await draft();
    const warehouse = await db.warehouse.create({ data: { branchId: a, name: `Store ${randomUUID()}`, createdById: admin.userId } });
    const { WarehousesService } = await import('../inventory/warehouses/warehouses.service.js');
    await WarehousesService.move({ productId, quantity: 3, fromWarehouseId: null, toWarehouseId: warehouse.id, idempotencyKey: `move-${randomUUID()}` }, sender, scope(a));
    const held = async () => (await db.warehouseStock.findUnique({ where: { warehouseId_productId: { warehouseId: warehouse.id, productId } } }))?.quantity ?? 0;
    // Everything is stored, so the shop floor cannot send; a product that is not on the transfer is refused.
    await expect(transfers.send(document.id, sender, scope(a))).rejects.toThrow();
    await expect(transfers.send(document.id, sender, scope(a), { places: [{ productId: randomUUID(), warehouseId: warehouse.id }] })).rejects.toThrow();
    await transfers.send(document.id, sender, scope(a), { places: [{ productId, warehouseId: warehouse.id }] });
    expect(await held()).toBe(1);
    expect(await quantity(productId, a)).toBe(1);
  });
  it('receives short with no reason typed, and knows a blank retry as the same receipt', async () => {
    const { document, productId, transfers } = await draft(); await transfers.send(document.id, sender, scope(a));
    const items = [{ lineId: document.items[0].id, receivedQuantity: 1, shortQuantity: 1 }];
    expect((await transfers.receive(document.id, { items }, admin, scope(b))).shortReason).toBe('Received short');
    expect((await transfers.receive(document.id, { items, shortReason: '  ' }, admin, scope(b))).shortReason).toBe('Received short');
    expect(await quantity(productId, b)).toBe(1);
  });
  it('requires an actual admin for short goods, and keeps shortages in history', async () => {
    const { document, productId, transfers } = await draft(); await transfers.send(document.id,sender,scope(a));
    const input = { items: [{ lineId: document.items[0].id, receivedQuantity: 1, shortQuantity: 1 }], shortReason: 'One unit was missing' };
    await expect(transfers.receive(document.id,input,receiver,scope(b))).rejects.toMatchObject({ statusCode: 403 });
    const received = await transfers.receive(document.id,input,admin,scope(b));
    expect(received.items[0].shortQuantity).toBe(1); expect(received.shortReason).toBe('One unit was missing');
    expect(await quantity(productId,b)).toBe(1);
  });
  it('cancels a sent transfer once, requires admin, and rechecks demotion', async () => {
    const { document, productId, transfers } = await draft(); await transfers.send(document.id,sender,scope(a));
    await expect(transfers.cancel(document.id,{ reason: 'Return goods' },sender,scope(a))).rejects.toThrow();
    await db.user.update({ where: { id: admin.userId }, data: { role: 'EMPLOYEE' } });
    try { await expect(transfers.cancel(document.id,{ reason: 'Return goods' },admin,scope(a))).rejects.toThrow(); }
    finally { await db.user.update({ where: { id: admin.userId }, data: { role: 'ADMIN' } }); }
    await Promise.all([transfers.cancel(document.id,{ reason: 'Return goods' },admin,scope(a)), transfers.cancel(document.id,{ reason: 'Return goods' },admin,scope(a))]);
    expect(await quantity(productId,a)).toBe(3); expect(await quantity(productId,b)).toBe(0);
    expect(await db.stockMovement.count({ where: { productId, movementType: 'TRANSFER_CANCEL' } })).toBe(1);
  });
  it('rejects no-access and All writes and refuses invalid destinations and quantities', async () => {
    const { document, productId, transfers } = await draft();
    await expect(transfers.send(document.id,receiver,scope(b))).rejects.toThrow();
    await expect(transfers.send(document.id,sender,{ mode: 'all', branchIds: [a] })).rejects.toMatchObject({ statusCode: 409 });
    await expect(transfers.create({ fromBranchId: a, toBranchId: a, items: [{ productId, quantity: 1 }], idempotencyKey: randomUUID() },sender,scope(a))).rejects.toThrow();
    await expect(transfers.create({ fromBranchId: a, toBranchId: b, items: [{ productId, quantity: 4 }], idempotencyKey: randomUUID() },sender,scope(a))).rejects.toThrow();
  });
  it('refuses zero units, inactive branches, untracked goods, missing line accounting', async () => {
    const { document, productId, transfers } = await draft();
    const input = (quantity: number) => ({ fromBranchId: a, toBranchId: b, items: [{ productId, quantity }], idempotencyKey: randomUUID() });
    await expect(transfers.create(input(0), sender, scope(a))).rejects.toThrow();
    await db.branch.update({ where: { id: b }, data: { isActive: false } });
    try { await expect(transfers.create(input(1), sender, scope(a))).rejects.toThrow(); await expect(transfers.send(document.id, sender, scope(a))).rejects.toThrow(); }
    finally { await db.branch.update({ where: { id: b }, data: { isActive: true } }); }
    await db.product.update({ where: { id: productId }, data: { trackStock: false } });
    try { await expect(transfers.create(input(1), sender, scope(a))).rejects.toThrow(); }
    finally { await db.product.update({ where: { id: productId }, data: { trackStock: true } }); }
    await transfers.send(document.id, sender, scope(a));
    await expect(transfers.receive(document.id, { items: [] }, admin, scope(b))).rejects.toThrow();
    await expect(transfers.receive(document.id, { items: [{ lineId: document.items[0].id, receivedQuantity: 1, shortQuantity: 0 }] }, admin, scope(b))).rejects.toThrow();
    expect(await quantity(productId, a)).toBe(1); expect(await quantity(productId, b)).toBe(0);
  });

  it('accounts for an entirely short delivery without a prohibited zero-change movement and passes every invariant', async () => {
    const { document, productId, transfers } = await draft();
    const { branchStockChecks } = await import('../maintenance/invariants/branch-stock-invariants.js');
    const good = async () => expect((await branchStockChecks(db, undefined, [productId])).every(check => check.count === 0)).toBe(true);
    await good(); await transfers.send(document.id, sender, scope(a)); await good();
    const input = { items: [{ lineId: document.items[0].id, receivedQuantity: 0, shortQuantity: 2 }], shortReason: 'Entire package missing' };
    const received = await transfers.receive(document.id, input, admin, scope(b));
    await transfers.receive(document.id, input, admin, scope(b));
    expect(received.items[0].inMovementId).toBeNull(); expect(received.items[0].shortQuantity).toBe(2);
    expect(await quantity(productId, b)).toBe(0); await good();
  });

  it('cancels a draft without moving any goods and leaves every ledger check clean', async () => {
    const { document, productId, transfers } = await draft();
    await transfers.cancel(document.id, { reason: 'Draft not needed' }, sender, scope(a));
    await transfers.cancel(document.id, { reason: 'Draft not needed' }, sender, scope(a));
    expect(await quantity(productId,a)).toBe(3);
    expect(await db.stockMovement.count({ where: { productId, movementType: { in: ['TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_CANCEL'] } } })).toBe(0);
    const { branchStockChecks } = await import('../maintenance/invariants/branch-stock-invariants.js');
    expect((await branchStockChecks(db, undefined, [productId])).every(check => check.count === 0)).toBe(true);
  });

  it('filters the list by status and shop business day without ever showing another branch', async () => {
    const [d, e, f] = [randomUUID(), randomUUID(), randomUUID()];
    const viewer = { userId: randomUUID(), role: 'EMPLOYEE' };
    await db.user.create({ data: { id: viewer.userId, username: viewer.userId, password: 'unused', fullName: 'Viewer', role: 'EMPLOYEE' } });
    await db.branch.createMany({ data: [d, e, f].map((id) => ({ id, code: id, name: `Filter ${id}`, createdById: admin.userId })) });
    await db.userBranchAccess.create({ data: { userId: viewer.userId, branchId: d, grantedById: admin.userId } });
    const row = async (from: string, to: string, status: 'DRAFT' | 'CANCELLED', createdAt: string) => {
      const id = randomUUID();
      await db.stockTransfer.create({ data: { id, number: `ST-${id}`, idempotencyKey: id, requestFingerprint: id, fromBranchId: from, toBranchId: to, status, createdById: admin.userId, createdAt: new Date(createdAt), ...(status === 'CANCELLED' ? { cancelledAt: new Date(createdAt), cancelledById: admin.userId, cancelReason: 'Not needed' } : {}) } });
      return id;
    };
    // Beirut is UTC+2 in December: 9 December runs from 22:00 UTC on the 8th to 22:00 UTC on the 9th.
    const before = await row(d, e, 'DRAFT', '2026-12-08T21:59:59.999Z');
    const first = await row(d, e, 'DRAFT', '2026-12-08T22:00:00.000Z');
    const last = await row(e, d, 'CANCELLED', '2026-12-09T21:59:59.999Z');
    const after = await row(d, e, 'DRAFT', '2026-12-09T22:00:00.000Z');
    const hidden = await row(e, f, 'DRAFT', '2026-12-09T10:00:00.000Z');
    const transfers = await service();
    const list = async (filters?: Parameters<typeof transfers.list>[4], page = 1, pageSize = 100) => {
      const result = await transfers.list(viewer, scope(d), page, pageSize, filters);
      return { ids: result.items.map((item) => item.id), total: result.total };
    };
    expect(await list()).toEqual({ ids: [after, last, first, before], total: 4 });
    expect(await list({})).toEqual({ ids: [after, last, first, before], total: 4 });
    expect(await list({ status: 'DRAFT' })).toEqual({ ids: [after, first, before], total: 3 });
    expect(await list({ dateFrom: '2026-12-09', dateTo: '2026-12-09' })).toEqual({ ids: [last, first], total: 2 });
    expect(await list({ dateFrom: '2026-12-09' })).toEqual({ ids: [after, last, first], total: 3 });
    expect(await list({ dateTo: '2026-12-08' })).toEqual({ ids: [before], total: 1 });
    // The total is the filtered one, not the number on this page.
    expect(await list({ status: 'DRAFT' }, 2, 2)).toEqual({ ids: [before], total: 3 });
    expect(await list({ dateFrom: '2026-12-10', dateTo: '2026-12-08' })).toEqual({ ids: [], total: 0 });
    for (const filters of [{ status: 'DRAFT' as const }, { dateFrom: '2026-12-09', dateTo: '2026-12-09' }]) expect((await list(filters)).ids).not.toContain(hidden);
  });

});
