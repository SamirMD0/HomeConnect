import { DEFAULT_LOW_STOCK_LIMIT } from '../../../../shared/low-stock';
import type { BranchScope } from '../branches/branch-scope';
import { Prisma, StockMovementType, SupplierReceivingStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { getBusinessTimezone } from '../financial/domain/business-date';
import {
  LowStockListInput,
  MovementListInput,
  OnboardingWorklistInput,
  OnboardingWorklistItem,
  StockIntegrityItem,
} from './inventory.types';

const legacyMovementInclude = {
  product: { select: { id: true, sku: true, name: true, trackStock: true, stockQuantity: true } },
  createdBy: { select: { id: true, fullName: true, username: true } },
  warehouse: { select: { id: true, name: true } },
} satisfies Prisma.StockMovementInclude;

const movementInclude = {
  ...legacyMovementInclude,
  salesFulfillmentMovement: {
    select: { salesOrder: { select: { id: true, orderNumber: true } } },
  },
  salesFulfillmentReversalMovement: {
    select: { salesOrder: { select: { id: true, orderNumber: true } } },
  },
} satisfies Prisma.StockMovementInclude;

export const receivingMovementRelation = {
  select: {
    id: true,
    receiving: {
      select: {
        id: true,
        supplierId: true,
        referenceNumber: true,
        receivedOn: true,
        status: true,
        supplier: { select: { id: true, name: true } },
      },
    },
  },
} satisfies Prisma.SupplierReceivingItemArgs;

// A reversal movement belongs to the same document as the receipt it undoes, so
// both sides of a voided receiving link back to it from movement history.
const movementIncludeWithReceiving = {
  ...movementInclude,
  supplierReceivingItem: receivingMovementRelation,
  supplierReceivingItemReversal: receivingMovementRelation,
} satisfies Prisma.StockMovementInclude;

const legacyMovementIncludeWithReceiving = {
  ...legacyMovementInclude,
  supplierReceivingItem: receivingMovementRelation,
  supplierReceivingItemReversal: receivingMovementRelation,
} satisfies Prisma.StockMovementInclude;

interface ReceivingRelationPayload {
  id: string;
  receiving: {
    id: string;
    supplierId: string | null;
    referenceNumber: string | null;
    receivedOn: Date;
    status: SupplierReceivingStatus;
    supplier: { id: string; name: string } | null;
  };
}

const inventoryProductSelect = {
  averageCostUsd: true,
  inventoryValueUsd: true,
  valuedQuantity: true,
  costBasis: true,
  id: true,
  sku: true,
  model: true,
  name: true,
  isActive: true,
  trackStock: true,
  stockQuantity: true,
  lowStockThreshold: true,
  taxProfileId: true,
  priceCurrency: true,
} satisfies Prisma.ProductSelect;

const onboardingProductSelect = {
  ...inventoryProductSelect,
  brand: true,
  barcode: true,
} satisfies Prisma.ProductSelect;

export interface CreateMovementData {
  productId: string;
  movementType: StockMovementType;
  quantityChange: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string;
  note: string | null;
  referenceType: string | null;
  referenceId: string | null;
  createdById: string | null;
}

interface IntegrityRow {
  productId: string;
  sku: string;
  name: string;
  trackStock: boolean;
  stockQuantity: number;
  ledgerSum: bigint;
  movementCount: bigint;
  hasOpeningBalance: boolean;
  lastQuantityAfter: number | null;
  branchStockEnabled?: boolean;
}

interface OnboardingWorklistRow {
  productId: string;
  sku: string;
  name: string;
  model: string;
  brand: string | null;
  barcode: string | null;
  trackStock: boolean;
  stockQuantity: number;
  movementCount: bigint;
}

export function classifyStockIntegrity(row: {
  trackStock: boolean;
  stockQuantity: number;
  movementCount: number;
  ledgerSum: number;
  hasOpeningBalance: boolean;
  lastQuantityAfter: number | null;
  branchStockEnabled?: boolean;
}) {
  if (row.movementCount === 0) {
    return !row.trackStock && row.stockQuantity === 0 ? 'NOT_IN_INVENTORY' as const : 'PENDING_ONBOARDING' as const;
  }
  if (row.branchStockEnabled && !row.hasOpeningBalance) return 'PENDING_ONBOARDING' as const;
  return row.hasOpeningBalance
    && row.ledgerSum === row.stockQuantity
    && (row.branchStockEnabled || row.lastQuantityAfter === row.stockQuantity)
    ? 'OK' as const
    : 'MISMATCH' as const;
}

export class InventoryRepository {
  static findProduct(productId: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).product.findUnique({
      where: { id: productId },
      select: inventoryProductSelect,
    });
  }

  static hasOpeningBalance(productId: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).stockMovement.findFirst({
      where: { productId, movementType: StockMovementType.OPENING_BALANCE },
      select: { id: true },
    });
  }

  static findOpeningBalance(productId: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).stockMovement.findFirst({
      where: { productId, movementType: StockMovementType.OPENING_BALANCE },
      select: { id: true, createdAt: true },
    });
  }

  static findProductsForOnboarding(productIds: string[], tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).product.findMany({
      where: { id: { in: productIds } },
      select: onboardingProductSelect,
    });
  }

  static findOpeningBalances(productIds: string[], tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).stockMovement.findMany({
      where: { productId: { in: productIds }, movementType: StockMovementType.OPENING_BALANCE },
      select: { id: true, productId: true },
    });
  }

  static async listMovements(input: MovementListInput = {}) {
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 25;
    const where: Prisma.StockMovementWhereInput = {
      ...(input.productId ? { productId: input.productId } : {}),
      ...(input.movementType ? { movementType: input.movementType } : {}),
      ...(input.createdById ? { createdById: input.createdById } : {}),
      ...(input.from || input.to
        ? { createdAt: { ...(input.from ? { gte: input.from } : {}), ...(input.to ? { lte: input.to } : {}) } }
        : {}),
    };
    const receivingTablesExist = await this.supplierReceivingTablesExist();
    const [items, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        include: receivingTablesExist ? movementIncludeWithReceiving : movementInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.stockMovement.count({ where }),
    ]);
    return { items: items.map(serializeMovement), total, page, pageSize };
  }

  static async listLowStock(input: LowStockListInput = {}) {
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 25;
    const search = input.search?.trim() ?? '';
    const pattern = `%${search}%`;
    const rows = await prisma.$queryRaw<Array<{
      id: string;
      sku: string;
      model: string;
      name: string;
      barcode: string | null;
      stockQuantity: number;
      lowStockThreshold: number | null;
      total: bigint;
    }>>(Prisma.sql`
      SELECT p."id", p."sku", p."model", p."name", p."barcode", p."stockQuantity", p."lowStockThreshold",
             COUNT(*) OVER() AS "total"
      FROM "products" p
      WHERE p."trackStock" = true
        AND (
          p."stockQuantity" = 0
          OR p."stockQuantity" <= COALESCE(p."lowStockThreshold", ${DEFAULT_LOW_STOCK_LIMIT})
        )
        AND (${search} = '' OR p."name" ILIKE ${pattern} OR p."model" ILIKE ${pattern} OR p."sku" ILIKE ${pattern} OR COALESCE(p."barcode", '') ILIKE ${pattern})
      ORDER BY p."stockQuantity" ASC, p."name" ASC, p."id" ASC
      OFFSET ${(page - 1) * pageSize}
      LIMIT ${pageSize}
    `);
    return {
      items: rows.map(({ total: _total, ...row }) => ({
        ...row,
        stockStatus: row.stockQuantity === 0 ? 'OUT_OF_STOCK' as const : 'LOW_STOCK' as const,
      })),
      total: Number(rows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }

  static async listPendingOnboarding(input: OnboardingWorklistInput = {}) {
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 50;
    const search = input.search?.trim() ?? '';
    const includeArchived = input.includeArchived ?? false;
    const pattern = `%${search}%`;
    const where = Prisma.sql`
      (${includeArchived} OR p."isActive" = true)
      AND NOT EXISTS (
        SELECT 1 FROM "stock_movements" opening
        WHERE opening."productId" = p."id"
          AND opening."movementType" = 'OPENING_BALANCE'
      )
      AND (
        ${search} = ''
        OR p."name" ILIKE ${pattern}
        OR p."sku" ILIKE ${pattern}
        OR COALESCE(p."barcode", '') ILIKE ${pattern}
        OR p."model" ILIKE ${pattern}
        OR COALESCE(p."brand", '') ILIKE ${pattern}
      )
    `;
    const [rows, totals] = await Promise.all([
      prisma.$queryRaw<OnboardingWorklistRow[]>(Prisma.sql`
        SELECT
          p."id" AS "productId", p."sku", p."name", p."model", p."brand", p."barcode",
          p."trackStock", p."stockQuantity", COUNT(m."id") AS "movementCount"
        FROM "products" p
        LEFT JOIN "stock_movements" m ON m."productId" = p."id"
        WHERE ${where}
        GROUP BY p."id"
        ORDER BY p."name" ASC, p."id" ASC
        OFFSET ${(page - 1) * pageSize}
        LIMIT ${pageSize}
      `),
      prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
        SELECT COUNT(*) AS "total"
        FROM "products" p
        WHERE ${where}
      `),
    ]);
    const items: OnboardingWorklistItem[] = rows.map(({ movementCount, ...row }) => ({
      ...row,
      status: Number(movementCount) === 0 && !row.trackStock && row.stockQuantity === 0
        ? 'NOT_IN_INVENTORY'
        : 'PENDING_ONBOARDING',
    }));
    return { items, total: Number(totals[0]?.total ?? 0), page, pageSize };
  }

  static async summary() {
    // The packaged app must start on the old schema so Maintenance can take a backup before
    // applying pending migrations. Keep the existing dashboard usable during that short window.
    const relationAvailability = await this.movementRelationAvailability();
    const [counts, recentMovements, awaitingOrderIds] = await Promise.all([
      prisma.$queryRaw<Array<{
        trackedProducts: bigint;
        lowStockProducts: bigint;
        outOfStockProducts: bigint;
        totalUnits: bigint;
        movementsToday: bigint;
      }>>(Prisma.sql`
        SELECT
          COUNT(*) FILTER (WHERE p."trackStock") AS "trackedProducts",
          COUNT(*) FILTER (
            WHERE p."trackStock" AND p."stockQuantity" > 0
              AND p."stockQuantity" <= COALESCE(p."lowStockThreshold", ${DEFAULT_LOW_STOCK_LIMIT})
          ) AS "lowStockProducts",
          COUNT(*) FILTER (WHERE p."trackStock" AND p."stockQuantity" = 0) AS "outOfStockProducts",
          COALESCE(SUM(p."stockQuantity") FILTER (WHERE p."trackStock"), 0) AS "totalUnits",
          (SELECT COUNT(*) FROM "stock_movements" m WHERE m."createdAt" >= date_trunc('day', CURRENT_TIMESTAMP)) AS "movementsToday"
        FROM "products" p
      `),
      prisma.stockMovement.findMany({
        include: relationAvailability.fulfillment
          ? relationAvailability.receiving ? movementIncludeWithReceiving : movementInclude
          : relationAvailability.receiving ? legacyMovementIncludeWithReceiving : legacyMovementInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
      }),
      relationAvailability.fulfillment ? this.querySalesOrderIdsAwaitingStockDeduction() : Promise.resolve([]),
    ]);
    const count = counts[0];
    return {
      trackedProducts: Number(count?.trackedProducts ?? 0),
      lowStockProducts: Number(count?.lowStockProducts ?? 0),
      outOfStockProducts: Number(count?.outOfStockProducts ?? 0),
      totalUnits: Number(count?.totalUnits ?? 0),
      movementsToday: Number(count?.movementsToday ?? 0),
      ordersAwaitingStockDeduction: awaitingOrderIds.length,
      recentMovements: recentMovements.map(serializeMovement),
    };
  }

  static async salesOrderIdsAwaitingStockDeduction(scope?: BranchScope): Promise<string[]> {
    if (!(await this.salesOrderStockFulfillmentTableExists())) return [];
    return this.querySalesOrderIdsAwaitingStockDeduction(scope);
  }

  private static async salesOrderStockFulfillmentTableExists(): Promise<boolean> {
    const [result] = await prisma.$queryRaw<Array<{ exists: boolean }>>(Prisma.sql`
      SELECT to_regclass('public.sales_order_stock_fulfillments') IS NOT NULL AS "exists"
    `);
    return result?.exists ?? false;
  }

  private static async supplierReceivingTablesExist(): Promise<boolean> {
    const [result] = await prisma.$queryRaw<Array<{ exists: boolean }>>(Prisma.sql`
      SELECT
        to_regclass('public.supplier_receivings') IS NOT NULL
        AND to_regclass('public.supplier_receiving_items') IS NOT NULL AS "exists"
    `);
    return result?.exists ?? false;
  }

  private static async movementRelationAvailability(): Promise<{ fulfillment: boolean; receiving: boolean }> {
    const [result] = await prisma.$queryRaw<Array<{ fulfillmentExists?: boolean; receivingExists?: boolean; exists?: boolean }>>(Prisma.sql`
      SELECT
        to_regclass('public.sales_order_stock_fulfillments') IS NOT NULL AS "fulfillmentExists",
        to_regclass('public.supplier_receivings') IS NOT NULL
          AND to_regclass('public.supplier_receiving_items') IS NOT NULL AS "receivingExists"
    `);
    return {
      // `exists` preserves the narrow mocked contract used by the v1.9.0 compatibility test.
      fulfillment: result?.fulfillmentExists ?? result?.exists ?? false,
      receiving: result?.receivingExists ?? false,
    };
  }

  private static async querySalesOrderIdsAwaitingStockDeduction(scope?: BranchScope): Promise<string[]> {
    const timezone = getBusinessTimezone();
    const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT DISTINCT o."id"
      FROM "sales_orders" o
      JOIN "sales_order_items" i ON i."salesOrderId" = o."id"
      JOIN "products" p ON p."id" = i."productId"
      JOIN "product_branch_stock" opening ON opening."productId" = p."id" AND opening."branchId" = o."branchId"
      WHERE o."fulfillmentStatus"::text IN (
        'CONFIRMED', 'PREPARING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED'
      )
        AND p."trackStock" = true
        AND opening."quantity" >= i."quantity"
        AND opening."openedAt" IS NOT NULL
        AND o."orderDate" >= (opening."openedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone})::date
        AND NOT EXISTS (
          SELECT 1
          FROM "sales_order_stock_fulfillments" f
          WHERE f."salesOrderItemId" = i."id" AND f."status" = 'ACTIVE'
        )
      ${scope ? Prisma.sql`AND o."branchId" = ANY(${scope.branchIds}::uuid[])` : Prisma.empty}
      ORDER BY o."id"
    `);
    return rows.map((row) => row.id);
  }

  static async stockIntegrity(): Promise<StockIntegrityItem[]> {
    const rows = await prisma.$queryRaw<IntegrityRow[]>(Prisma.sql`
      WITH ledger AS (
        SELECT
          p."id" AS "productId",
          COUNT(m."id") AS "movementCount",
          COALESCE(SUM(m."quantityChange"), 0) AS "ledgerSum",
          BOOL_OR(m."movementType" = 'OPENING_BALANCE') AS "hasOpeningBalance"
        FROM "products" p
        LEFT JOIN "stock_movements" m ON m."productId" = p."id"
        GROUP BY p."id"
      ),
      latest AS (
        SELECT DISTINCT ON (m."productId") m."productId", m."quantityAfter" AS "lastQuantityAfter"
        FROM "stock_movements" m
        ORDER BY m."productId", m."createdAt" DESC, m."id" DESC
      )
      SELECT
        p."id" AS "productId", p."sku", p."name", p."trackStock", p."stockQuantity",
        l."ledgerSum", l."movementCount", (COALESCE(l."hasOpeningBalance", false) OR EXISTS (SELECT 1 FROM "product_branch_stock" bs WHERE bs."productId" = p."id" AND bs."openedAt" IS NOT NULL)) AS "hasOpeningBalance",
        latest."lastQuantityAfter",
        EXISTS (SELECT 1 FROM "product_branch_stock" bs WHERE bs."productId" = p."id") AS "branchStockEnabled"
      FROM "products" p
      JOIN ledger l ON l."productId" = p."id"
      LEFT JOIN latest ON latest."productId" = p."id"
      ORDER BY p."name" ASC, p."id" ASC
    `);

    return rows.map((row) => {
      const movementCount = Number(row.movementCount);
      const ledgerSum = Number(row.ledgerSum);
      const status = classifyStockIntegrity({ ...row, movementCount, ledgerSum });
      return { ...row, movementCount, ledgerSum, status };
    });
  }
}

export interface ReceivingMovementMetadata {
  receivingId: string;
  receivingItemId: string;
  supplierId: string | null;
  supplierName: string | null;
  referenceNumber: string | null;
  receivedOn: string;
  status: SupplierReceivingStatus;
}

type ReceivingRelationKey = 'supplierReceivingItem' | 'supplierReceivingItemReversal';
type WithReceivingRelations<T> = T & Partial<Record<ReceivingRelationKey, ReceivingRelationPayload | null>>;

export function serializeMovement<T extends object>(movement: T): Omit<T, ReceivingRelationKey> & { receivingMetadata: ReceivingMovementMetadata | null } {
  const source = movement as WithReceivingRelations<T>;
  const relation = source.supplierReceivingItem ?? source.supplierReceivingItemReversal;
  const rest = { ...source } as WithReceivingRelations<T>;
  delete rest.supplierReceivingItem;
  delete rest.supplierReceivingItemReversal;
  return {
    ...rest,
    receivingMetadata: relation ? {
      receivingId: relation.receiving.id,
      receivingItemId: relation.id,
      supplierId: relation.receiving.supplierId,
      supplierName: relation.receiving.supplier?.name ?? null,
      referenceNumber: relation.receiving.referenceNumber,
      receivedOn: relation.receiving.receivedOn.toISOString().slice(0, 10),
      status: relation.receiving.status,
    } : null,
  } as Omit<T, ReceivingRelationKey> & { receivingMetadata: ReceivingMovementMetadata | null };
}
