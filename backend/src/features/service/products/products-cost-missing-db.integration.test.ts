import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../../lib/prisma';
import { isIsolatedTestDatabase } from '../../../test/database';
import { StockReadService } from '../../inventory/stock-read.service';
import { ProductsService } from './products.service';

const enabled = process.env.RUN_INVENTORY_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL);
const adminId = randomUUID();
const branchId = randomUUID();
const brand = `CostMissing${randomUUID().slice(0, 8)}`;
const ids = { none: randomUUID(), zero: randomUUID(), saved: randomUUID(), valued: randomUUID() };
const query = { brand, isActive: undefined, hasBarcode: undefined, trackStock: undefined, page: 1, pageSize: 25, sortBy: 'name' as const, sortOrder: 'asc' as const };
const admin = { userId: adminId, role: 'ADMIN' };
const employee = { userId: randomUUID(), role: 'EMPLOYEE' };

(enabled ? describe : describe.skip)('"Cost missing" product filter, on an isolated database', () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: adminId, username: `cost-missing-${adminId}`, fullName: 'Cost missing admin', password: 'unused', role: 'ADMIN' } });
    await prisma.branch.create({ data: { id: branchId, code: `CM-${branchId}`, name: `Cost missing ${branchId}`, createdById: adminId } });
    const product = (id: string, name: string, data: Record<string, unknown>) =>
      prisma.product.create({ data: { id, sku: id, name: `${brand} ${name}`, brand, model: name, trackStock: true, createdById: adminId, ...data } });
    await product(ids.none, 'a no cost', {});
    await product(ids.zero, 'b zero cost', { costPrice: 0 });
    await product(ids.saved, 'c saved cost', { costPrice: 12 });
    await product(ids.valued, 'd valued cost', { costBasis: 'ACTUAL', valuedQuantity: 1, inventoryValueUsd: 9, averageCostUsd: 9 });
  }, 30_000);
  afterAll(async () => {
    await prisma.branch.updateMany({ where: { id: branchId }, data: { isActive: false } });
  });

  it('lists only products with no cost price and no cost movements, for admins', async () => {
    const result = await ProductsService.list({ ...query, costMissing: true }, admin);
    expect(result.items.map((item) => item.id)).toEqual([ids.none, ids.zero]);
    expect(result.items.every((item) => (item as { costMissing?: boolean }).costMissing === true)).toBe(true);
    const all = await ProductsService.list(query, admin);
    expect(all.items.map((item) => (item as { costMissing?: boolean }).costMissing)).toEqual([true, true, false, false]);
  });

  it('applies the same rule in the branch-stock SQL path', async () => {
    const selection = await StockReadService.catalogSelection(admin, { mode: 'single', branchIds: [branchId] }, undefined, true);
    const result = await ProductsService.list({ ...query, costMissing: true }, admin, selection);
    expect(result.items.map((item) => item.id)).toEqual([ids.none, ids.zero]);
  });

  it('ignores the filter for staff and never tells them which products lack a cost', async () => {
    const result = await ProductsService.list({ ...query, costMissing: true }, employee);
    expect(result.total).toBe(4);
    expect(result.items.some((item) => 'costMissing' in item)).toBe(false);
  });
});
