import { Prisma, Role, ServiceAuditAction, ServiceAuditRecordType } from '@prisma/client';
import type { StockSelectionSql } from '../../inventory/stock-selection.sql';
import { CategoriesService } from '../../categories/categories.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { PRODUCT_AUDIT_REASONS } from '../audit/audit-reasons';
import { writeServiceAudit } from '../audit/service-audit';
import { assertServiceAdmin } from '../authorization/service-policy';
import { ServiceConflictError } from '../domain/service-errors';
import { RequestContext, ServiceMutationUser } from '../domain/service-types';
import { ProductsRepository } from './products.repository';
import { BulkProductActionInput, MAX_BULK_PRODUCTS, ProductBulkMatchingInput } from './products.validator';

export type BulkProductAction = 'ARCHIVE' | 'DELETE';

/**
 * Why a selected product was left alone. The history reasons mirror the
 * database's own restrict rules on products: a product that any of these rows
 * point at cannot be deleted, so the check names the first one it finds.
 */
export const BULK_KEEP_REASONS = [
  'NOT_FOUND',
  'ALREADY_ARCHIVED',
  'NOT_ARCHIVED',
  'SALES_HISTORY',
  'STOCK_HISTORY',
  'PURCHASE_HISTORY',
  'REPAIR_HISTORY',
  'PRINT_HISTORY',
  'OTHER_HISTORY',
] as const;
export type BulkKeepReason = typeof BULK_KEEP_REASONS[number];

export interface BulkKeptProduct { id: string; name: string | null; sku: string | null; model?: string | null; reason: BulkKeepReason }
export interface BulkProductResult {
  action: BulkProductAction;
  requested: number;
  done: number;
  doneIds: string[];
  kept: BulkKeptProduct[];
  keptByReason: Partial<Record<BulkKeepReason, number>>;
}

/** Products per archive transaction; keeps each one short on a big archive. */
const ARCHIVE_CHUNK = 200;
/** Products whose history is read in one query before deleting them one by one. */
const DELETE_CHUNK = 200;
/** Rows read per page while resolving "every product matching the filters". */
const MATCH_PAGE = 500;

const historyCountSelect = {
  salesOrderItems: true, salesReturnItems: true, salesStockFulfillments: true, prepaidPurchases: true,
  stockMovements: true, transferLines: true, costAdjustments: true, stockExceptions: true, branchStock: true,
  supplierReceivingItems: true, supplierPurchaseLines: true,
  serviceJobs: true,
  pricingCardPrints: true, printJobItems: true,
} satisfies Prisma.ProductCountOutputTypeSelect;

type HistoryCounts = { [K in keyof typeof historyCountSelect]: number };

interface DeleteCandidate {
  id: string; name: string; sku: string; barcode: string | null; brand: string | null; model: string | null;
  isActive: boolean; stockQuantity: number; unassignedQuantity: number; valuedQuantity: number;
  _count: HistoryCounts;
}

/**
 * The first history that blocks a delete, or null when the product can go.
 * Stock still on the books counts as stock history even with no movement rows.
 */
export function deleteBlocker(product: Pick<DeleteCandidate, 'stockQuantity' | 'unassignedQuantity' | 'valuedQuantity' | '_count'>): BulkKeepReason | null {
  const c = product._count;
  if (c.salesOrderItems || c.salesReturnItems || c.salesStockFulfillments || c.prepaidPurchases) return 'SALES_HISTORY';
  if (c.stockMovements || c.transferLines || c.costAdjustments || c.stockExceptions || c.branchStock
    || product.stockQuantity || product.unassignedQuantity || product.valuedQuantity) return 'STOCK_HISTORY';
  if (c.supplierReceivingItems || c.supplierPurchaseLines) return 'PURCHASE_HISTORY';
  if (c.serviceJobs) return 'REPAIR_HISTORY';
  if (c.pricingCardPrints || c.printJobItems) return 'PRINT_HISTORY';
  return null;
}

export class ProductBulkService {
  /**
   * The ids a bulk action works on: the chosen ones, or every product matching
   * the list filters with the status the action needs. A matched count that is
   * not the one the admin confirmed is refused.
   */
  static async resolveIds(
    action: BulkProductAction,
    input: BulkProductActionInput,
    viewer: { role: string },
    stockSelection: { stockQuery?: StockSelectionSql } = {},
  ): Promise<string[]> {
    if (input.productIds) return [...new Set(input.productIds.map((id) => id.toLowerCase()))];
    const ids = await this.matchingIds(input.matching!, action === 'ARCHIVE', viewer, stockSelection);
    if (ids.length !== input.expectedCount) {
      throw new ServiceConflictError(
        `The list changed: ${ids.length} products match now, not ${input.expectedCount}. Check the list and try again.`,
        { matching: ids.length, expected: input.expectedCount },
      );
    }
    return ids;
  }

  static async matchingIds(
    matching: ProductBulkMatchingInput,
    isActive: boolean,
    viewer: { role: string },
    stockSelection: { stockQuery?: StockSelectionSql } = {},
  ): Promise<string[]> {
    const categoryIds = matching.categoryId === undefined
      ? undefined
      : matching.categoryId === 'uncategorized' ? null : await CategoriesService.filterIds(matching.categoryId);
    const ids: string[] = [];
    for (let skip = 0; ; skip += MATCH_PAGE) {
      const page = await ProductsRepository.list({
        search: matching.search, isActive, brand: matching.brand,
        ...(categoryIds === undefined ? {} : { categoryIds }),
        hasBarcode: matching.hasBarcode, trackStock: matching.trackStock, stockStatus: matching.stockStatus,
        costMissing: viewer.role === Role.ADMIN ? matching.costMissing : undefined,
        ...stockSelection,
        sortBy: 'name', sortOrder: 'asc', skip, take: MATCH_PAGE,
      });
      ids.push(...page.items.map((item) => item.id));
      if (page.total > MAX_BULK_PRODUCTS) throw new ValidationError(`At most ${MAX_BULK_PRODUCTS} products can be changed at once; ${page.total} match. Narrow the filters.`);
      if (page.items.length < MATCH_PAGE || ids.length >= page.total) break;
    }
    return [...new Set(ids)];
  }

  /** Archives every chosen product that is still active. No reason is asked. */
  static async archive(ids: string[], user: ServiceMutationUser, context: RequestContext): Promise<BulkProductResult> {
    assertServiceAdmin(user);
    await requireCurrentAdmin(user.userId, {
      action: 'BULK_ARCHIVE_PRODUCTS', recordType: 'PRODUCT', ipAddress: context.ipAddress,
      domainLabel: 'service and product changes',
    });
    const actor = await prisma.user.findUniqueOrThrow({ where: { id: user.userId }, select: { fullName: true, username: true } });
    const result = emptyResult('ARCHIVE', ids.length);
    for (const chunk of chunks(ids, ARCHIVE_CHUNK)) {
      const outcome = await runFinancialTransaction(async (tx) => {
        const rows = await tx.product.findMany({ where: { id: { in: chunk } }, select: { id: true, name: true, sku: true, model: true, isActive: true } });
        const byId = new Map(rows.map((row) => [row.id, row]));
        const kept: BulkKeptProduct[] = [];
        const archived: string[] = [];
        for (const id of chunk) {
          const row = byId.get(id);
          if (!row) { kept.push({ id, name: null, sku: null, reason: 'NOT_FOUND' }); continue; }
          if (!row.isActive) { kept.push({ id, name: row.name, sku: row.sku, model: row.model, reason: 'ALREADY_ARCHIVED' }); continue; }
          // One row at a time, as the single archive does, so each change gets
          // its own sync record and audit entry.
          await tx.product.update({ where: { id }, data: { isActive: false, updatedById: user.userId } });
          await writeServiceAudit({
            recordType: ServiceAuditRecordType.PRODUCT, recordId: id, action: ServiceAuditAction.ARCHIVE,
            changedById: user.userId, changedByName: actor.fullName, changedByUsername: actor.username,
            reason: PRODUCT_AUDIT_REASONS.bulkArchived,
            beforeValues: { isActive: true }, afterValues: { isActive: false },
            requestId: context.requestId, ipAddress: context.ipAddress,
          }, tx);
          archived.push(id);
        }
        return { kept, archived };
      });
      result.doneIds.push(...outcome.archived);
      result.kept.push(...outcome.kept);
    }
    return finish(result);
  }

  /**
   * Deletes chosen products that are archived and have no history. Each delete
   * runs in its own transaction, so one product that turns out to be in use
   * is kept without undoing the others.
   */
  static async delete(ids: string[], user: ServiceMutationUser, context: RequestContext): Promise<BulkProductResult> {
    assertServiceAdmin(user);
    await requireCurrentAdmin(user.userId, {
      action: 'BULK_DELETE_PRODUCTS', recordType: 'PRODUCT', ipAddress: context.ipAddress,
      domainLabel: 'service and product changes',
    });
    const actor = await prisma.user.findUniqueOrThrow({ where: { id: user.userId }, select: { fullName: true, username: true } });
    const result = emptyResult('DELETE', ids.length);
    for (const chunk of chunks(ids, DELETE_CHUNK)) {
      const rows = await readDeleteCandidates(chunk, prisma);
      const byId = new Map(rows.map((row) => [row.id, row]));
      for (const id of chunk) {
        const row = byId.get(id);
        if (!row) { result.kept.push({ id, name: null, sku: null, reason: 'NOT_FOUND' }); continue; }
        const early = row.isActive ? 'NOT_ARCHIVED' : deleteBlocker(row);
        if (early) { result.kept.push({ id, name: row.name, sku: row.sku, model: row.model, reason: early }); continue; }
        const outcome = await deleteOne(id, user, actor, context);
        if (outcome === 'DELETED') result.doneIds.push(id);
        else result.kept.push({ id, name: row.name, sku: row.sku, model: row.model, reason: outcome });
      }
    }
    return finish(result);
  }
}

async function readDeleteCandidates(ids: string[], client: Prisma.TransactionClient | typeof prisma): Promise<DeleteCandidate[]> {
  return client.product.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, name: true, sku: true, barcode: true, brand: true, model: true, isActive: true,
      stockQuantity: true, unassignedQuantity: true, valuedQuantity: true,
      _count: { select: historyCountSelect },
    },
  });
}

/** Re-checks inside the transaction, so history added since the first read still keeps the product. */
async function deleteOne(
  id: string,
  user: ServiceMutationUser,
  actor: { fullName: string; username: string },
  context: RequestContext,
): Promise<'DELETED' | BulkKeepReason> {
  try {
    return await runFinancialTransaction(async (tx) => {
      const [row] = await readDeleteCandidates([id], tx);
      if (!row) return 'NOT_FOUND';
      if (row.isActive) return 'NOT_ARCHIVED';
      const blocker = deleteBlocker(row);
      if (blocker) return blocker;
      // The audit row has no foreign key to the product, so it outlives it and
      // keeps what the product was.
      await writeServiceAudit({
        recordType: ServiceAuditRecordType.PRODUCT, recordId: id, action: ServiceAuditAction.DELETE,
        changedById: user.userId, changedByName: actor.fullName, changedByUsername: actor.username,
        reason: PRODUCT_AUDIT_REASONS.bulkDeleted,
        beforeValues: { name: row.name, sku: row.sku, barcode: row.barcode, brand: row.brand, model: row.model, isActive: false },
        afterValues: { deleted: true },
        requestId: context.requestId, ipAddress: context.ipAddress,
      }, tx);
      // Image, card features and external identifiers cascade. The sync
      // trigger records a product tombstone for the phones.
      await tx.product.delete({ where: { id } });
      return 'DELETED' as const;
    });
  } catch (error) {
    // A restrict rule this check does not know about yet: keep the product.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') return 'OTHER_HISTORY';
    throw error;
  }
}

function emptyResult(action: BulkProductAction, requested: number): BulkProductResult {
  return { action, requested, done: 0, doneIds: [], kept: [], keptByReason: {} };
}

function finish(result: BulkProductResult): BulkProductResult {
  result.done = result.doneIds.length;
  for (const item of result.kept) result.keptByReason[item.reason] = (result.keptByReason[item.reason] ?? 0) + 1;
  return result;
}

function chunks<T>(values: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < values.length; index += size) out.push(values.slice(index, index + size));
  return out;
}
