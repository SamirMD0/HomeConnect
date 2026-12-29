import { assertPhase2aDatabase, retirePhase2aBranches } from '../../../test/phase2a-database';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** The service runs on a client that counts its statements, so "no query per line" is measured. */
const counted = vi.hoisted(() => ({ queries: [] as string[] }));
vi.mock('../../../lib/prisma', async () => {
  const { PrismaClient: Client } = await import('@prisma/client');
  const prisma = new Client({ log: [{ emit: 'event', level: 'query' }] });
  // `SELECT 1` is the client testing a connection it just opened, not work of the service.
  prisma.$on('query', (event) => { if (event.query !== 'SELECT 1') counted.queries.push(event.query); });
  return { prisma, activityLogModel: undefined };
});

import { FIXTURE_PASSWORD } from '../../../test/return-policy-fixture';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { BranchStockService } from '../branch-stock.service';
import { WarehousesService } from './warehouses.service';
import { moveStockBatchSchema, placesQuerySchema } from './warehouses.validator';

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
const admin = { userId: randomUUID(), role: 'ADMIN' };
const staff = { userId: randomUUID(), role: 'EMPLOYEE' };
const a = randomUUID(), b = randomUUID();
const scope = (id: string) => ({ mode: 'single' as const, branchIds: [id] });
let w1: string, w2: string, wb: string;

afterAll(async () => { try { await retirePhase2aBranches(db, [admin.userId]); } finally { await db.$disconnect(); } });

async function product(stock: number, branchId = a) {
  const id = randomUUID();
  await db.product.create({ data: { id, sku: id, name: 'Made-up batch fridge', model: 'WB', trackStock: true, costPrice: '5.00', createdById: admin.userId } });
  await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId: id, branchId, quantity: stock, userId: admin.userId, reason: 'Batch opening' }));
  return id;
}
const stored = async (productId: string, warehouseId: string) => (await db.warehouseStock.findUnique({ where: { warehouseId_productId: { warehouseId, productId } } }))?.quantity ?? 0;
const total = async (productId: string) => (await db.productBranchStock.findUnique({ where: { productId_branchId: { productId, branchId: a } } }))?.quantity ?? 0;
const key = () => `batch-${randomUUID()}`;
const batch = (lines: [string, number][], from: string | null, to: string | null, idempotencyKey = key(), user = admin, branch = a) =>
  WarehousesService.moveMany(moveStockBatchSchema.parse({
    idempotencyKey, fromWarehouseId: from, toWarehouseId: to, lines: lines.map(([productId, quantity]) => ({ productId, quantity })),
  }), user, scope(branch));
const movesOf = (productIds: string[]) => db.warehouseMove.count({ where: { productId: { in: productIds } } });

database('moving several products at once', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    const password = await bcrypt.hash(FIXTURE_PASSWORD, 4);
    await db.user.createMany({ data: [admin, staff].map((user) => ({ id: user.userId, username: user.userId, password, fullName: `WB ${user.role}`, role: user.role as 'ADMIN' })) });
    await db.branch.createMany({ data: [a, b].map((id, index) => ({ id, code: id, name: `WB branch ${index} ${id.slice(0, 6)}`, createdById: admin.userId })) });
    await db.userBranchAccess.create({ data: { userId: staff.userId, branchId: a, grantedById: admin.userId } });
    w1 = (await WarehousesService.create({ name: 'Batch back store' }, admin, scope(a))).id;
    w2 = (await WarehousesService.create({ name: 'Batch roof store' }, admin, scope(a))).id;
    wb = (await WarehousesService.create({ name: 'Batch other store' }, admin, scope(b))).id;
  }, 60_000);

  it('moves every line and leaves each branch total as it was', async () => {
    const [one, two] = [await product(5), await product(7)];
    const result = await batch([[one, 2], [two, 7]], null, w1);
    expect(result.pieces).toBe(9);
    expect(result.moves.map((row) => row.quantity).sort()).toEqual([2, 7]);
    expect([await stored(one, w1), await stored(two, w1), await total(one), await total(two)]).toEqual([2, 7, 5, 7]);
    await batch([[one, 2], [two, 3]], w1, w2);
    expect([await stored(one, w1), await stored(one, w2), await stored(two, w1), await stored(two, w2)]).toEqual([0, 2, 4, 3]);
    await batch([[two, 3]], w2, null, key(), staff);
    expect([await stored(two, w2), await total(two)]).toEqual([0, 7]);
  });

  it('saves nothing when one line has too much, and names that line', async () => {
    const [one, two, three] = [await product(5), await product(2), await product(0)];
    const failed = await batch([[one, 1], [two, 3], [three, 1]], null, w1).catch((error) => error);
    expect(failed.code).toBe('INSUFFICIENT_PLACE_STOCK');
    expect(failed.message).toContain('Made-up batch fridge');
    expect(failed.details.lines).toEqual(expect.arrayContaining([{ productId: two, available: 2 }, { productId: three, available: 0 }]));
    expect(failed.details.lines).toHaveLength(2);
    expect([await stored(one, w1), await stored(two, w1), await movesOf([one, two, three])]).toEqual([0, 0, 0]);
  });

  it('returns the first result on a repeat, and refuses the same key with another body', async () => {
    const [one, two] = [await product(5), await product(5)];
    const k = key();
    const first = await batch([[one, 2], [two, 1]], null, w1, k);
    // The same lines in another order are the same request.
    const again = await batch([[two, 1], [one, 2]], null, w1, k);
    expect(again).toEqual(first);
    expect([await stored(one, w1), await movesOf([one, two])]).toEqual([2, 2]);
    for (const other of [() => batch([[one, 2]], null, w1, k), () => batch([[one, 2], [two, 2]], null, w1, k), () => batch([[one, 2], [two, 1]], null, w2, k)]) {
      await expect(other()).rejects.toMatchObject({ statusCode: 409 });
    }
    expect(await movesOf([one, two])).toBe(2);
  });

  it('moves once when the same request arrives twice together', async () => {
    const one = await product(5);
    const k = key();
    const [first, second] = await Promise.all([batch([[one, 2]], null, w1, k), batch([[one, 2]], null, w1, k)]);
    expect(second).toEqual(first);
    expect([await stored(one, w1), await movesOf([one])]).toEqual([2, 1]);
  });

  it('gives two people moving the same pieces one success and one clear refusal', async () => {
    const [one, two] = [await product(5), await product(5)];
    const results = await Promise.allSettled([
      batch([[one, 4], [two, 1]], null, w1),
      batch([[two, 1], [one, 4]], null, w2, key(), staff),
    ]);
    expect(results.map((row) => row.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((results.find((row) => row.status === 'rejected') as PromiseRejectedResult).reason.code).toBe('INSUFFICIENT_PLACE_STOCK');
    expect((await stored(one, w1)) + (await stored(one, w2))).toBe(4);
    expect((await stored(two, w1)) + (await stored(two, w2))).toBe(1);
  });

  it('refuses a product twice, the same place, no lines, too many lines and a bad quantity', async () => {
    const one = await product(5);
    await expect(batch([[one, 1], [one, 1]], null, w1)).rejects.toThrow(/only once/);
    await expect(batch([[one, 1]], w1, w1)).rejects.toThrow(/two different places/);
    const line = { productId: one, quantity: 1 };
    const body = { idempotencyKey: key(), fromWarehouseId: null, toWarehouseId: w1 };
    for (const lines of [[], Array.from({ length: 201 }, () => ({ ...line, productId: randomUUID() })), [{ ...line, quantity: 0 }], [{ ...line, quantity: 1.5 }]]) {
      expect(moveStockBatchSchema.safeParse({ ...body, lines }).success).toBe(false);
    }
  });

  it('keeps to the branch: another warehouse, an unknown product and a stranger are refused', async () => {
    const one = await product(5);
    await expect(batch([[one, 1]], null, wb)).rejects.toThrow(/not found/i);
    await expect(batch([[randomUUID(), 1]], null, w1)).rejects.toThrow(/not found/i);
    await expect(batch([[one, 1]], null, wb, key(), staff, b)).rejects.toThrow(/access/i);
    await WarehousesService.update(w2, { isActive: true }, admin, scope(a));
    const off = (await WarehousesService.create({ name: 'Batch switched off', isActive: false }, admin, scope(a))).id;
    await expect(batch([[one, 1]], null, off)).rejects.toMatchObject({ code: 'WAREHOUSE_INACTIVE' });
    expect(await movesOf([one])).toBe(0);
  });

  it('reads both places for many products at once, without cost', async () => {
    const [one, two] = [await product(5), await product(3)];
    await batch([[one, 2]], null, w1);
    const read = await WarehousesService.places(placesQuerySchema.parse({ productIds: `${one},${two},${randomUUID()}` }), staff, scope(a));
    expect(read.items.map((row) => [row.productId, row.total, row.shopFloor, row.warehouses])).toEqual(expect.arrayContaining([
      [one, 5, 3, [{ id: w1, quantity: 2 }]], [two, 3, 3, []],
    ]));
    expect(read.items).toHaveLength(2);
    expect(JSON.stringify(read).toLowerCase()).not.toContain('cost');
  });

  it('uses the same number of queries for 1 line and for 50', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 101; index += 1) ids.push(await product(4));
    const measure = async (work: () => Promise<unknown>) => { counted.queries.length = 0; await work(); return counted.queries.length; };
    const lines = (from: number, count: number) => ids.slice(from, from + count).map((id) => [id, 1] as [string, number]);
    // The first move into a place creates its rows; the second changes them.
    const oneNew = await measure(() => batch(lines(0, 1), null, w1));
    const manyNew = await measure(() => batch(lines(1, 50), null, w1));
    const oneChange = await measure(() => batch(lines(0, 1), w1, w2));
    const manyChange = await measure(() => batch(lines(1, 50), w1, w2));
    const oneRead = await measure(() => WarehousesService.places({ productIds: ids.slice(0, 1) }, admin, scope(a)));
    const manyRead = await measure(() => WarehousesService.places({ productIds: ids.slice(0, 50) }, admin, scope(a)));
    expect({ manyNew, manyChange, manyRead }).toEqual({ manyNew: oneNew, manyChange: oneChange, manyRead: oneRead });
    console.info(`warehouse batch queries: new ${oneNew}/${manyNew}, change ${oneChange}/${manyChange}, read ${oneRead}/${manyRead}`);
  }, 240_000);
});
