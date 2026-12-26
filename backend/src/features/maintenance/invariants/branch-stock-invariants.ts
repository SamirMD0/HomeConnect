import { Prisma, type PrismaClient } from '@prisma/client';
import type { BranchScope } from '../../branches/branch-scope';

export type BranchStockCheckKey = 'STOCK_EQUALS_BRANCHES' | 'BRANCH_STOCK_EQUALS_MOVEMENTS' | 'UNASSIGNED_STOCK_EQUALS_MOVEMENTS' | 'IN_TRANSIT_EQUALS_MOVEMENTS' | 'TRANSFER_HAS_MOVEMENTS' | 'EXCEPTION_HELD_EQUALS_MOVEMENTS' | 'WAREHOUSE_STOCK_WITHIN_BRANCH' | 'UNASSIGNED_STOCK_REMAINS';
type Client = PrismaClient | Prisma.TransactionClient;
const descriptions: Record<BranchStockCheckKey, string> = {
  STOCK_EQUALS_BRANCHES: 'On-hand total equals branch quantities plus unassigned stock',
  BRANCH_STOCK_EQUALS_MOVEMENTS: 'Each branch balance equals its migration starting balance plus branch movements',
  UNASSIGNED_STOCK_EQUALS_MOVEMENTS: 'Unassigned stock equals its migration starting balance plus new unassigned movements',
  IN_TRANSIT_EQUALS_MOVEMENTS: 'In-transit stock equals sent stock minus received, short and cancelled units',
  TRANSFER_HAS_MOVEMENTS: 'Sent, received and cancelled transfers have their matching stock movements',
  EXCEPTION_HELD_EQUALS_MOVEMENTS: 'Units each stock exception holds equal its hold movements minus its release movements',
  WAREHOUSE_STOCK_WITHIN_BRANCH: 'Warehouse quantities never exceed their branch total',
  UNASSIGNED_STOCK_REMAINS: 'Products still waiting for stock to be placed in branches',
};

export async function branchStockChecks(client: Client, scope?: BranchScope, productIds?: string[]) {
  const products = productIds ? Prisma.sql`AND p."id" = ANY(${productIds}::uuid[])` : Prisma.empty;
  const branches = scope ? Prisma.sql`AND s."branchId" = ANY(${scope.branchIds}::uuid[])` : Prisma.empty;
  const transferScope = scope ? Prisma.sql`AND (t."fromBranchId" = ANY(${scope.branchIds}::uuid[]) OR t."toBranchId" = ANY(${scope.branchIds}::uuid[]))` : Prisma.empty;
  const exceptionScope = scope ? Prisma.sql`AND e."branchId" = ANY(${scope.branchIds}::uuid[])` : Prisma.empty;
  const [parts, branch, unassigned, transit, documents, held, warehouses, remains] = await Promise.all([
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", p."stockQuantity", p."unassignedQuantity",
        COALESCE(SUM(s."quantity"), 0) AS "branchQuantity"
      FROM "products" p LEFT JOIN "product_branch_stock" s ON s."productId" = p."id"
      WHERE true ${products} GROUP BY p."id"
      HAVING p."stockQuantity" <> p."unassignedQuantity" + COALESCE(SUM(s."quantity"), 0)`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", s."branchId", s."quantity", s."startingQuantity", COALESCE(SUM(m."quantityChange"), 0) AS "movementQuantity"
      FROM "products" p JOIN "product_branch_stock" s ON s."productId" = p."id"
      LEFT JOIN "stock_movements" m ON m."productId" = p."id" AND m."branchId" = s."branchId"
      WHERE true ${products} ${branches} GROUP BY p."id", s."productId", s."branchId"
      HAVING s."quantity" <> s."startingQuantity" + COALESCE(SUM(m."quantityChange"), 0)`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", p."unassignedQuantity", p."unassignedStartingQuantity", COALESCE(SUM(m."quantityChange"), 0) AS "movementQuantity"
      FROM "products" p LEFT JOIN "stock_movements" m ON m."productId" = p."id" AND m."branchId" IS NULL
        AND m."movementType"::text IN ('UNASSIGNED_ADD', 'UNASSIGNED_REMOVE', 'UNASSIGNED_WRITE_OFF')
      WHERE true ${products} GROUP BY p."id"
      HAVING p."unassignedQuantity" <> p."unassignedStartingQuantity" + COALESCE(SUM(m."quantityChange"), 0)`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT t."id" AS "transferId", t."number", l."id" AS "lineId", p."id" AS "productId",
        CASE WHEN t."status" = 'SENT' THEN l."quantity" ELSE 0 END AS "expectedInTransit",
        -COALESCE(SUM(m."quantityChange"), 0) - COALESCE(l."shortQuantity", 0) AS "movementInTransit"
      FROM "stock_transfer_lines" l JOIN "stock_transfers" t ON t."id" = l."transferId"
      JOIN "products" p ON p."id" = l."productId"
      LEFT JOIN "stock_movements" m ON m."referenceType" = 'STOCK_TRANSFER_LINE' AND m."referenceId" = l."id"
        AND m."movementType"::text IN ('TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_CANCEL')
      WHERE true ${products} ${transferScope} GROUP BY t."id", l."id", p."id"
      HAVING CASE WHEN t."status" = 'SENT' THEN l."quantity" ELSE 0 END <> -COALESCE(SUM(m."quantityChange"), 0) - COALESCE(l."shortQuantity", 0)`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT t."id" AS "transferId", t."number", l."id" AS "lineId", p."id" AS "productId", t."status"
      FROM "stock_transfer_lines" l JOIN "stock_transfers" t ON t."id" = l."transferId"
      JOIN "products" p ON p."id" = l."productId"
      LEFT JOIN "stock_movements" o ON o."id" = l."outMovementId"
      LEFT JOIN "stock_movements" i ON i."id" = l."inMovementId"
      LEFT JOIN "stock_movements" c ON c."id" = l."cancelMovementId"
      WHERE true ${products} ${transferScope} AND (
        (t."sentAt" IS NOT NULL AND (o."id" IS NULL OR o."productId" <> p."id" OR o."branchId" IS DISTINCT FROM t."fromBranchId" OR o."movementType"::text <> 'TRANSFER_OUT' OR o."quantityChange" <> -l."quantity"))
        OR (t."status" = 'RECEIVED' AND (l."receivedQuantity" IS NULL OR l."shortQuantity" IS NULL OR l."receivedQuantity" + l."shortQuantity" <> l."quantity"
          OR (l."shortQuantity" > 0 AND COALESCE(btrim(t."shortReason"), '') = '')
          OR (l."receivedQuantity" > 0 AND (i."id" IS NULL OR i."productId" <> p."id" OR i."branchId" IS DISTINCT FROM t."toBranchId" OR i."movementType"::text <> 'TRANSFER_IN' OR i."quantityChange" <> l."receivedQuantity"))))
        OR (t."status" = 'CANCELLED' AND t."sentAt" IS NOT NULL AND (c."id" IS NULL OR c."productId" <> p."id" OR c."branchId" IS DISTINCT FROM t."fromBranchId" OR c."movementType"::text <> 'TRANSFER_CANCEL' OR c."quantityChange" <> l."quantity"))
      )`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT e."id" AS "exceptionId", e."kind", e."status", p."id" AS "productId", p."sku", e."branchId", e."heldQuantity",
        -COALESCE(SUM(m."quantityChange"), 0) AS "movementHeld"
      FROM "stock_exceptions" e JOIN "products" p ON p."id" = e."productId"
      LEFT JOIN "stock_movements" m ON m."referenceType" = 'STOCK_EXCEPTION' AND m."referenceId" = e."id"
        AND m."movementType"::text IN ('EXCEPTION_HOLD', 'EXCEPTION_RELEASE')
      WHERE true ${products} ${exceptionScope} GROUP BY e."id", p."id"
      HAVING e."heldQuantity" <> -COALESCE(SUM(m."quantityChange"), 0)`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT p."id" AS "productId", p."sku", s."branchId", s."quantity", SUM(w."quantity") AS "warehouseQuantity"
      FROM "warehouse_stock" w JOIN "product_branch_stock" s ON s."productId" = w."productId" AND s."branchId" = w."branchId"
      JOIN "products" p ON p."id" = s."productId"
      WHERE true ${products} ${branches} GROUP BY p."id", s."productId", s."branchId"
      HAVING SUM(w."quantity") > s."quantity"`),
    client.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`SELECT p."id" AS "productId", p."sku", p."name", p."unassignedQuantity" FROM "products" p WHERE p."unassignedQuantity" > 0 ${products} ORDER BY p."name"`),
  ]);
  const values: Array<[BranchStockCheckKey, Array<Record<string, unknown>>]> = [
    ['STOCK_EQUALS_BRANCHES', parts], ['BRANCH_STOCK_EQUALS_MOVEMENTS', branch], ['UNASSIGNED_STOCK_EQUALS_MOVEMENTS', unassigned],
    ['IN_TRANSIT_EQUALS_MOVEMENTS', transit], ['TRANSFER_HAS_MOVEMENTS', documents], ['EXCEPTION_HELD_EQUALS_MOVEMENTS', held], ['WAREHOUSE_STOCK_WITHIN_BRANCH', warehouses], ['UNASSIGNED_STOCK_REMAINS', remains],
  ];
  return values.map(([key, rows]) => ({ key, kind: key === 'UNASSIGNED_STOCK_REMAINS' ? 'EXCEPTION_LIST' as const : 'INVARIANT' as const,
    description: descriptions[key], status: rows.length === 0 ? 'OK' as const : key === 'UNASSIGNED_STOCK_REMAINS' ? 'HAS_EXCEPTIONS' as const : 'FAILED' as const,
    count: rows.length, rows: rows.slice(0, 50).map((row) => Object.fromEntries(Object.entries(row).map(([key,value]) => [key, typeof value === 'bigint' ? Number(value) : value]))),
  }));
}
