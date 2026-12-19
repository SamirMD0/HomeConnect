import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../../lib/prisma';
import { isIsolatedTestDatabase } from '../../../test/database';
import { ProductCostFillService } from './product-cost-fill.service';

const enabled = process.env.RUN_INVENTORY_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL);
const marker = randomUUID().slice(0, 8).toUpperCase();
const adminId = randomUUID();
const user = { userId: adminId, role: 'ADMIN' };
const context = { requestId: null, ipAddress: '127.0.0.1' };
const ids = { dryer: randomUUID(), twin: randomUUID(), oven: randomUUID(), priced: randomUUID(), lbp: randomUUID() };
const code = (value: string) => `${value}-${marker}`;

(enabled ? describe : describe.skip)('fill missing costs, on an isolated database', () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: adminId, username: `cost-fill-${marker}`, fullName: 'Cost fill admin', password: 'unused', role: 'ADMIN' } });
    const product = (id: string, model: string, name: string, extra = {}) => ({ id, sku: id, model: code(model), name, createdById: adminId, ...extra });
    await prisma.product.createMany({ data: [
      product(ids.dryer, 'SEC9', 'Babyverse Hair Dryer 1900W', { brand: 'Babyverse' }),
      product(ids.twin, 'SEC9', 'BABYVERSE HAIR DRYER 1900W', { brand: 'Other spelling', costPrice: '9.00' }),
      product(ids.oven, 'OV1', 'Kumtel Electric Oven 36L'),
      product(ids.priced, 'PR1', 'Priced Kettle', { costPrice: '5.00' }),
      product(ids.lbp, 'LB1', 'Pound Priced Mug', { priceCurrency: 'LBP' }),
    ] });
  }, 30_000);
  afterAll(async () => { await prisma.product.updateMany({ where: { id: { in: Object.values(ids) } }, data: { isActive: false } }); });

  it('fills from the app and from a file, and never changes an existing cost', async () => {
    const csvText = `code,name,cost\n${code('OV1')},Kumtel Electric Oven 36L,"1,045.00"\n${code('PR1')},Priced Kettle,99\n${code('LB1')},Pound Priced Mug,2\n`;
    const own = (rows: Awaited<ReturnType<typeof ProductCostFillService.preview>>['rows']) => rows.filter((row) => (Object.values(ids) as string[]).includes(row.productId));
    expect(own((await ProductCostFillService.preview({}, user)).rows).map((row) => row.productId)).toEqual([ids.dryer]);
    const rows = own((await ProductCostFillService.preview({ csvText }, user)).rows);
    expect(Object.fromEntries(rows.map((row) => [row.productId, [row.status, row.options[0].costUsd, row.options[0].origin]]))).toEqual({
      [ids.dryer]: ['MATCH', '9.00', 'APP'], [ids.oven]: ['MATCH', '1045.00', 'CSV'],
    });

    const result = await ProductCostFillService.apply({ items: [
      ...rows.map((row) => ({ productId: row.productId, costUsd: row.options[0].costUsd })),
      { productId: ids.priced, costUsd: '99.00' }, { productId: ids.lbp, costUsd: '2.00' },
    ] }, user, context);
    expect(result).toEqual({ filled: 2, skipped: 2 });
    const costs = new Map((await prisma.product.findMany({ where: { id: { in: Object.values(ids) } } })).map((row) => [row.id, row.costPrice?.toFixed(2) ?? null]));
    expect(Object.fromEntries(costs)).toEqual({ [ids.dryer]: '9.00', [ids.twin]: '9.00', [ids.oven]: '1045.00', [ids.priced]: '5.00', [ids.lbp]: null });
    expect(await prisma.serviceAudit.count({ where: { recordId: { in: Object.values(ids) }, action: 'CHANGE_PRICE' } })).toBe(2);
  }, 60_000);

  it('is for admins only', async () => {
    await expect(ProductCostFillService.preview({}, { ...user, role: 'EMPLOYEE' })).rejects.toThrow();
  });
});
