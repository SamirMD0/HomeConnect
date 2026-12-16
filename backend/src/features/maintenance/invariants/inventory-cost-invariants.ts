import { Prisma, type PrismaClient } from '@prisma/client';
import type { InvariantCheck } from './ledger-invariants';

export type InventoryCostCheckKey = 'INVENTORY_VALUE_EQUALS_LEDGER' | 'INVENTORY_AVERAGE_EQUALS_VALUE'
  | 'INVENTORY_VALUE_REQUIRES_QUANTITY' | 'VALUED_QUANTITY_EQUALS_STOCK' | 'NEW_FULFILLMENTS_HAVE_COST'
  | 'NEW_SELLABLE_RETURNS_HAVE_COST' | 'MISSING_COST_STOCK';
type Client = PrismaClient | Prisma.TransactionClient;
const descriptions: Record<InventoryCostCheckKey, string> = {
  INVENTORY_VALUE_EQUALS_LEDGER: 'Inventory USD value equals its starting value plus movement costs and inventory adjustments',
  INVENTORY_AVERAGE_EQUALS_VALUE: 'Average USD cost equals value divided by valued quantity, rounded HALF_UP to six decimals; empty stock has no average',
  INVENTORY_VALUE_REQUIRES_QUANTITY: 'Inventory value cannot remain without valued units',
  VALUED_QUANTITY_EQUALS_STOCK: 'Valued units equal on-hand units plus goods in transit plus units held in stock exceptions',
  NEW_FULFILLMENTS_HAVE_COST: 'New sale stock deductions have saved total cost, unit cost and basis',
  NEW_SELLABLE_RETURNS_HAVE_COST: 'New sellable return items have saved total cost, unit cost and basis',
  MISSING_COST_STOCK: 'Products with valued stock still need a purchase cost',
};

/** Read-only diagnostics. Optional product IDs keep focused diagnostics useful
 * without changing the same calculations used by the full admin report. */
export async function inventoryCostChecks(client: Client, productIds?: string[]): Promise<InvariantCheck[]> {
  const products = productIds ? Prisma.sql`AND p."id" = ANY(${productIds}::uuid[])` : Prisma.empty;
  const [value, average, orphan, quantity, fulfillments, returns, missing] = await Promise.all([
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", p."name", p."inventoryValueUsd", p."costStartingValueUsd",
        COALESCE(m.cost, 0) AS "movementCostUsd", COALESCE(a.cost, 0) AS "adjustmentCostUsd",
        p."costStartingValueUsd" + COALESCE(m.cost, 0) + COALESCE(a.cost, 0) AS "expectedValueUsd"
      FROM "products" p
      LEFT JOIN LATERAL (SELECT SUM(s."costUsd") AS cost FROM "stock_movements" s
        WHERE s."productId" = p."id" AND s."createdAt" >= p."costBackfilledAt") m ON true
      LEFT JOIN LATERAL (SELECT SUM(e."amountUsd") AS cost FROM "inventory_cost_adjustments" e
        WHERE e."productId" = p."id" AND e."createdAt" >= p."costBackfilledAt") a ON true
      WHERE p."inventoryValueUsd" <> p."costStartingValueUsd" + COALESCE(m.cost, 0) + COALESCE(a.cost, 0) ${products}`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", p."name", p."averageCostUsd", p."valuedQuantity", p."inventoryValueUsd",
        CASE WHEN p."valuedQuantity" > 0 THEN ROUND(p."inventoryValueUsd" / p."valuedQuantity", 6) ELSE NULL END AS "expectedAverageCostUsd"
      FROM "products" p WHERE p."averageCostUsd" IS DISTINCT FROM
        CASE WHEN p."valuedQuantity" > 0 THEN ROUND(p."inventoryValueUsd" / p."valuedQuantity", 6) ELSE NULL END ${products}`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", p."name", p."valuedQuantity", p."inventoryValueUsd"
      FROM "products" p WHERE p."valuedQuantity" = 0 AND p."inventoryValueUsd" > 0 ${products}`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", p."name", p."valuedQuantity", p."stockQuantity", COALESCE(t.quantity, 0) AS "inTransitQuantity",
        COALESCE(h.quantity, 0) AS "heldQuantity"
      FROM "products" p LEFT JOIN LATERAL (SELECT SUM(l.quantity) AS quantity FROM "stock_transfer_lines" l
        JOIN "stock_transfers" s ON s.id = l."transferId" WHERE l."productId" = p.id AND s.status = 'SENT') t ON true
      LEFT JOIN LATERAL (SELECT SUM(e."heldQuantity") AS quantity FROM "stock_exceptions" e WHERE e."productId" = p.id) h ON true
      WHERE p."valuedQuantity" <> p."stockQuantity" + COALESCE(t.quantity, 0) + COALESCE(h.quantity, 0) ${products}`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT f."id" AS "fulfillmentId", f."salesOrderId" AS "orderId", p."id" AS "productId", p."sku", p."name", f.quantity, f."createdAt"
      FROM "sales_order_stock_fulfillments" f JOIN "products" p ON p.id = f."productId"
      WHERE f."createdAt" >= p."costBackfilledAt" AND (f."costUsd" IS NULL OR f."unitCostUsd" IS NULL OR f."costBasis" IS NULL) ${products}`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT r."id" AS "returnItemId", r."salesReturnId" AS "returnId", r."salesOrderItemId" AS "itemId", p."id" AS "productId", p."sku", p."name", r.quantity, r."createdAt"
      FROM "sales_return_items" r LEFT JOIN "products" p ON p.id = r."productId"
      WHERE r."stockDisposition" = 'SELLABLE' AND r."createdAt" >= COALESCE(p."costBackfilledAt",
        (SELECT started_at FROM "_prisma_migrations" WHERE migration_name = '20261207090000_average_cost' AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1))
        AND (r."costUsd" IS NULL OR r."unitCostUsd" IS NULL OR r."costBasis" IS NULL) ${products}`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", p."name", p."valuedQuantity", p."stockQuantity", p."costBasis"
      FROM "products" p WHERE p."valuedQuantity" > 0 AND p."costBasis" = 'MISSING' ${products} ORDER BY p."name"`),
  ]);
  const values: Array<[InventoryCostCheckKey, Array<Record<string, unknown>>]> = [
    ['INVENTORY_VALUE_EQUALS_LEDGER', value], ['INVENTORY_AVERAGE_EQUALS_VALUE', average], ['INVENTORY_VALUE_REQUIRES_QUANTITY', orphan],
    ['VALUED_QUANTITY_EQUALS_STOCK', quantity], ['NEW_FULFILLMENTS_HAVE_COST', fulfillments], ['NEW_SELLABLE_RETURNS_HAVE_COST', returns], ['MISSING_COST_STOCK', missing],
  ];
  return values.map(([key, rows]) => ({key, kind: key === 'MISSING_COST_STOCK' ? 'EXCEPTION_LIST' : 'INVARIANT',
    description: descriptions[key], count: rows.length,
    status: !rows.length ? 'OK' : key === 'MISSING_COST_STOCK' ? 'HAS_EXCEPTIONS' : 'FAILED',
    rows: rows.slice(0, 50).map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
      value instanceof Prisma.Decimal ? value.toFixed(6) : typeof value === 'bigint' ? Number(value) : value instanceof Date ? value.toISOString() : value]))),
  }));
}
