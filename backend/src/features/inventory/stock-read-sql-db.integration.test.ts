import { assertPhase2aDatabase, retirePhase2aBranches } from '../../test/phase2a-database';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { StockReadService } from './stock-read.service';
import { ProductsService } from '../service/products/products.service';
import { InventoryService } from './inventory.service';
const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient(); afterAll(async () => { try { await retirePhase2aBranches(db, [admin]); } finally { await db.$disconnect(); } });
const admin = randomUUID(), staff = randomUUID(), a = randomUUID(), b = randomUUID(), brand = `Stock SQL ${randomUUID()}`;
const ids: string[] = [randomUUID(), randomUUID(), randomUUID()];
const scope = { mode: 'single' as const, branchIds: [a] }, viewer = { userId: staff, role: 'ACCOUNTANT' };
database('SQL stock selection, paging and summary', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.createMany({ data: [{ id: admin, username: admin, password: 'unused', fullName: 'SQL fixture admin', role: 'ADMIN' }, { id: staff, username: staff, password: 'unused', fullName: 'SQL fixture staff', role: 'ACCOUNTANT' }] });
    await db.branch.createMany({ data: [a,b].map(id => ({ id, code: id, name: id, createdById: admin })) });
    await db.userBranchAccess.create({ data: { userId: staff, branchId: a, grantedById: admin } });
    for (let i=0; i<3; i++) {
      const quantity = [0,1,13][i];
      await db.product.create({ data: { id: ids[i], sku: ids[i], name: `${brand} ${i}`, brand, model: 'Made-up SQL fixture', trackStock: true, lowStockThreshold: 2, stockQuantity: quantity + 100, createdById: admin } });
      await db.productBranchStock.createMany({ data: [{ productId: ids[i], branchId: a, quantity, openedAt: new Date(), openedById: admin }, { productId: ids[i], branchId: b, quantity: 100, openedAt: new Date(), openedById: admin }] });
    }
  });
  it('sorts and pages selected branch quantities with all catalog filters in SQL', async () => {
    const selection = await StockReadService.catalogSelection(viewer, scope, undefined, true);
    const query = { brand, isActive: true, hasBarcode: undefined, trackStock: undefined, page: 1, pageSize: 2, sortBy: 'stock' as const, sortOrder: 'desc' as const };
    const first = await ProductsService.list(query, viewer, selection);
    const second = await ProductsService.list({ ...query, page: 2 }, viewer, selection);
    expect(first.total).toBe(3); expect(first.items.map(row => row.id)).toEqual([ids[2], ids[1]]);
    expect(second.items.map(row => row.id)).toEqual([ids[0]]);
    const low = await StockReadService.catalogSelection(viewer, scope, 'LOW_STOCK');
    const filtered = await ProductsService.list({ ...query, stockStatus: 'LOW_STOCK' }, viewer, low);
    expect(filtered.total).toBe(1); expect(filtered.items.map(row => row.id)).toEqual([ids[1]]);
    expect((await ProductsService.list({ ...query, brand: 'No matching brand' }, viewer, low)).total).toBe(0);
  });
  it('separates unopened branch balances from counted zero before pagination', async () => {
    const missing = randomUUID();
    await db.product.create({ data: { id: missing, sku: missing, name: brand + ' unopened', brand, model: missing, trackStock: true, createdById: admin } });
    try {
      for (const [status, expected] of [['NOT_COUNTED', missing], ['OUT_OF_STOCK', ids[0]], ['LOW_STOCK', ids[1]]] as const) {
        const selection = await StockReadService.catalogSelection(viewer, scope, status);
        const result = await ProductsService.list({ brand, isActive: true, hasBarcode: undefined, trackStock: undefined, page: 1, pageSize: 1, sortBy: 'name', sortOrder: 'asc', stockStatus: status }, viewer, selection);
        expect(result.total).toBe(1);
        expect(result.items[0].id).toBe(expected);
      }
      await expect(StockReadService.products({}, viewer, { mode: 'all', branchIds: [a] }, false, true))
        .rejects.toMatchObject({ code: 'BRANCH_REQUIRED' });
    } finally {
      await db.product.delete({ where: { id: missing } });
    }
  });
  it('loads stock breakdowns for only the requested inventory page', async () => {
    const spy = vi.spyOn(StockReadService, 'getMany');
    try {
      const page = await StockReadService.products({ search: brand, pageSize: 1, page: 2 }, viewer, scope);
      expect(page.total).toBe(3); expect(page.items.map(row => row.id)).toEqual([ids[1]]);
      expect(page.items[0].stockQuantity).toBe(1);
      expect(spy.mock.calls.every(call => call[0].length <= 1)).toBe(true);
    } finally { spy.mockRestore(); }
  });
  it('aggregates summary without loading product lists or branch breakdowns', async () => {
    const products = vi.spyOn(StockReadService, 'products');
    const views = vi.spyOn(StockReadService, 'getMany');
    try {
      const result = await InventoryService.getInventorySummary(viewer, scope);
      expect(result.totalUnits).toBe(14); expect(result.lowStockProducts).toBe(1);
      expect(products).not.toHaveBeenCalled(); expect(views).not.toHaveBeenCalled();
      expect(result).not.toHaveProperty('unassignedUnits');
    } finally { products.mockRestore(); views.mockRestore(); }
  });
});
