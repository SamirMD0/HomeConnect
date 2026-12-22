import { DEFAULT_LOW_STOCK_LIMIT } from '../../../../shared/low-stock';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

export interface StockSelectionSql { join: Prisma.Sql; quantity: Prisma.Sql; opened: Prisma.Sql }
export const uuidList = (ids: string[]) => ids.length ? Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`)) : Prisma.sql`NULL::uuid`;

/** Call only after reloading current role/grants. The product alias is always p. */
export function stockSelectionSql(branchIds: string[], masterTotal: boolean): StockSelectionSql {
  if (masterTotal) return { join: Prisma.empty, quantity: Prisma.sql`p."stockQuantity"`, opened: Prisma.sql`(SELECT MAX(b."openedAt") FROM product_branch_stock b WHERE b."productId"=p.id)` };
  return {
    join: Prisma.sql`LEFT JOIN (SELECT "productId", SUM(quantity) AS quantity, MAX("openedAt") AS opened_at
      FROM product_branch_stock WHERE "branchId" IN (${uuidList(branchIds)}) GROUP BY "productId") bs ON bs."productId"=p.id`,
    quantity: Prisma.sql`COALESCE(bs.quantity, 0)`, opened: Prisma.sql`bs.opened_at`,
  };
}
export function stockStatusSql(status: string | undefined, { quantity, opened }: StockSelectionSql): Prisma.Sql {
  switch (status) {
    case 'NOT_TRACKED': return Prisma.sql`NOT p."trackStock"`;
    case 'NOT_IN_INVENTORY': return Prisma.sql`NOT p."trackStock" AND ${quantity}=0 AND NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m."productId"=p.id)`;
    case 'NOT_COUNTED': return Prisma.sql`p."trackStock" AND ${quantity}=0 AND ${opened} IS NULL`;
    case 'OUT_OF_STOCK': return Prisma.sql`p."trackStock" AND ${quantity}=0 AND ${opened} IS NOT NULL`;
    case 'LOW_STOCK': return Prisma.sql`p."trackStock" AND ${quantity}>0 AND ${quantity}<=COALESCE(p."lowStockThreshold", ${DEFAULT_LOW_STOCK_LIMIT})`;
    case 'IN_STOCK': return Prisma.sql`p."trackStock" AND ${quantity}>0 AND ${quantity}>COALESCE(p."lowStockThreshold", ${DEFAULT_LOW_STOCK_LIMIT})`;
    default: return Prisma.sql`TRUE`;
  }
}
export async function stockPageSql(selection: StockSelectionSql, conditions: Prisma.Sql[], order: Prisma.Sql, skip: number, take: number) {
  const where = conditions.length ? Prisma.join(conditions.map(condition => Prisma.sql`(${condition})`), ' AND ') : Prisma.sql`TRUE`;
  const [rows, count] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT p.id FROM products p ${selection.join} WHERE ${where} ORDER BY ${order} LIMIT ${take} OFFSET ${skip}`),
    prisma.$queryRaw<{ total: number }[]>(Prisma.sql`SELECT COUNT(*)::integer AS total FROM products p ${selection.join} WHERE ${where}`),
  ]);
  return { ids: rows.map(row => row.id), total: count[0]?.total ?? 0 };
}
