import { BranchStockService } from '../../inventory/branch-stock.service';
import { describePlaces, warehouseQuantities } from '../../inventory/warehouses/warehouse-places';
import type { CostBasis } from '../../inventory/inventory-cost';
import {
  Prisma,
  Role,
  SalesAuditAction,
  SalesAuditRecordType,
  SalesOrderFulfillmentStatus,
  SalesOrderStockFulfillmentStatus,
  StockMovementType,
} from '@prisma/client';
import { AuthorizationError, NotFoundError, ValidationError } from '../../../lib/errors';
import {
  compareBusinessDates,
  getBusinessTimezone,
  prismaDateToBusinessDate,
  timestampToBusinessDate,
} from '../../financial/domain/business-date';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { InventoryRepository } from '../../inventory/inventory.repository';
import { normalizeOptionalText, normalizeRequiredReason } from '../../inventory/inventory.validator';
import { writeSalesAudit } from '../audit/sales-audit';
import { SalesConflictError } from '../domain/sales-errors';
import type { SalesMutationUser, SalesRequestContext } from '../domain/sales-types';
import { SalesOrderInventoryRepository } from './sales-order-inventory.repository';
import type { DeductSalesOrderStockInput, RestoreSalesOrderStockInput } from './sales-orders.validator';

const MAX_STOCK_QUANTITY = 2_147_483_647;
const ONBOARDING_REQUIRED =
  'This product needs a verified opening count before stock actions / يحتاج هذا المنتج جردًا مؤكدًا قبل حركات المخزون';
const STOCK_NOT_TRACKED =
  'Stock tracking is disabled for this product / تتبع المخزون غير مفعّل لهذا المنتج';
const MANUAL_LINE =
  'Manual order lines cannot affect inventory / لا يمكن لأسطر الطلب اليدوية التأثير على المخزون';
const ORDER_NOT_ELIGIBLE =
  'This order is not eligible for stock deduction / هذا الطلب غير مؤهل لإخراج المخزون';
const ALREADY_DEDUCTED =
  'Stock has already been deducted for this line / تم إخراج المخزون لهذا السطر';
const ALREADY_RESTORED =
  'Stock has already been restored for this fulfillment / تمت إعادة المخزون لهذا السجل بالفعل';
const PREDATES_OPENING_COUNT =
  'This order predates the verified opening count for this product; its stock effect is already included in the counted quantity. / هذا الطلب يسبق الجرد الافتتاحي المؤكد لهذا المنتج، وتأثيره على المخزون محتسب مسبقًا.';

const DEDUCTIBLE_STATUSES = new Set<SalesOrderFulfillmentStatus>([
  SalesOrderFulfillmentStatus.CONFIRMED,
  SalesOrderFulfillmentStatus.PREPARING,
  SalesOrderFulfillmentStatus.READY_FOR_DELIVERY,
  SalesOrderFulfillmentStatus.OUT_FOR_DELIVERY,
  SalesOrderFulfillmentStatus.DELIVERED,
]);

export class SalesOrderInventoryService {
  static async deductStock(
    orderId: string,
    input: DeductSalesOrderStockInput,
    user: SalesMutationUser,
    context: SalesRequestContext = {}
  ) {
    assertDeductionRole(user);
    const selectedBranch = BranchStockService.writeBranch(context.branchScope);
    try {
      return await runFinancialTransaction((tx) => deductStockInTransaction(tx, orderId, selectedBranch, input, user, context));
    } catch (error) {
      if (isActiveFulfillmentCollision(error)) throw new SalesConflictError(ALREADY_DEDUCTED);
      throw error;
    }
  }

  static async restoreStock(
    orderId: string,
    input: RestoreSalesOrderStockInput,
    user: SalesMutationUser,
    context: SalesRequestContext = {}
  ) {
    assertRestorationRole(user);
    const handlingBranchId = BranchStockService.writeBranch(context.branchScope);
    const reason = normalizeRequiredReason(input.reason);
    const note = normalizeOptionalText(input.note);
    return runFinancialTransaction(async (tx) => {
      const order = await SalesOrderInventoryRepository.findOrder(orderId, tx);
      if (!order || order.branchId !== handlingBranchId) throw new NotFoundError('Sales order not found');
      const found = await SalesOrderInventoryRepository.findFulfillments(input.fulfillmentIds, tx);
      const byId = new Map(found.map((fulfillment) => [fulfillment.id, fulfillment]));
      const fulfillments = input.fulfillmentIds.map((id) => {
        const fulfillment = byId.get(id);
        if (!fulfillment || fulfillment.salesOrderId !== order.id) {
          throw new NotFoundError('Sales order stock fulfillment not found');
        }
        return fulfillment;
      });
      const results = await restoreFulfillments(fulfillments, reason, note, user, tx, handlingBranchId);
      await audit(
        order.id,
        SalesAuditAction.RESTORE_STOCK,
        `Stock restored for sales order ${order.orderNumber}: ${reason}`,
        results,
        user,
        context,
        tx
      );
      return {
        message: `Stock restored for sales order ${order.orderNumber} / تمت إعادة المخزون لطلب البيع ${order.orderNumber}`,
        fulfillments: results,
      };
    });
  }

  /**
   * Reverses every active fulfillment of an order inside the caller's
   * transaction. Used by the admin cancel, which has already verified the
   * admin password; the stock comes back with the same append-only reversal
   * movements as a manual restore.
   */
  static async restoreAllActiveInTransaction(
    orderId: string,
    reasonText: string,
    user: SalesMutationUser,
    context: SalesRequestContext,
    tx: Prisma.TransactionClient
  ) {
    assertRestorationRole(user);
    const handlingBranchId = BranchStockService.writeBranch(context.branchScope);
    const reason = normalizeRequiredReason(reasonText);
    const order = await SalesOrderInventoryRepository.findOrder(orderId, tx);
    if (!order || order.branchId !== handlingBranchId) throw new NotFoundError('Sales order not found');
    const fulfillments = await SalesOrderInventoryRepository.findActiveFulfillmentsForOrder(orderId, tx);
    if (!fulfillments.length) return [];
    const results = await restoreFulfillments(fulfillments, reason, null, user, tx, handlingBranchId);
    await audit(orderId, SalesAuditAction.RESTORE_STOCK, `Stock restored by cancellation: ${reason}`, results, user, context, tx);
    return results;
  }
}

export type RestoredFulfillment = {
  fulfillmentId: string;
  itemId: string;
  productId: string;
  quantity: number;
  quantityBefore: number;
  quantityAfter: number;
  originalMovementId: string;
  reversalMovementId: string;
};

async function restoreFulfillments(
  candidates: Awaited<ReturnType<typeof SalesOrderInventoryRepository.findFulfillments>>,
  reason: string,
  note: string | null,
  user: SalesMutationUser,
  tx: Prisma.TransactionClient,
  handlingBranchId: string
): Promise<RestoredFulfillment[]> {
  const fulfillments = candidates.map((fulfillment) => {
    if (fulfillment.status !== SalesOrderStockFulfillmentStatus.ACTIVE) {
      throw new SalesConflictError(ALREADY_RESTORED);
    }
    if ((fulfillment.returnItems ?? []).length > 0) {
      throw new SalesConflictError(
        'This fulfillment is managed by posted sales returns and cannot use legacy stock restoration / هذا السجل مرتبط بمرتجع مبيعات ولا يمكن إعادته بالطريقة القديمة'
      );
    }
    return fulfillment;
  }).sort((left, right) => left.productId.localeCompare(right.productId) || left.id.localeCompare(right.id));

  const results: RestoredFulfillment[] = [];
  for (const fulfillment of fulfillments) {
    const product = await InventoryRepository.findProduct(fulfillment.productId, tx);
    if (!product) throw new NotFoundError('Product not found');
    const result = await BranchStockService.change(tx, {
      productId: fulfillment.productId, branchId: handlingBranchId, originalMovementId: fulfillment.stockMovementId,
      quantityChange: fulfillment.quantity, movementType: StockMovementType.SALE_CANCEL_RESTORE,
      valuation: {kind: 'SAVED', costUsd: fulfillment.costUsd, costBasis: fulfillment.costBasis as CostBasis | null},
      userId: user.userId, reason, note, referenceType: 'SALES_ORDER_ITEM', referenceId: fulfillment.salesOrderItemId,
    });
    const before = result.quantityBefore, after = result.quantityAfter, movement = result.movement!;
    const reversed = await SalesOrderInventoryRepository.reverseFulfillment(fulfillment.id, {
      reversalStockMovementId: movement.id,
      reversedAt: new Date(),
      reversedById: user.userId,
      reversalReason: reason,
    }, tx);
    if (reversed.count !== 1) throw new SalesConflictError(ALREADY_RESTORED);
    results.push({
      fulfillmentId: fulfillment.id,
      itemId: fulfillment.salesOrderItemId,
      productId: fulfillment.productId,
      quantity: fulfillment.quantity,
      quantityBefore: before,
      quantityAfter: after,
      originalMovementId: fulfillment.stockMovementId,
      reversalMovementId: movement.id,
    });
  }
  return results;
}

/**
 * The deduction itself, inside the caller's transaction. A Missing entry closed
 * as a late sale (M9) releases its held units and deducts them in one transaction.
 */
export async function deductStockInTransaction(
  tx: Prisma.TransactionClient,
  orderId: string,
  selectedBranch: string,
  input: DeductSalesOrderStockInput,
  user: SalesMutationUser,
  context: SalesRequestContext = {}
) {
    const order = await SalesOrderInventoryRepository.findOrder(orderId, tx);
    if (!order || order.branchId !== selectedBranch) throw new NotFoundError('Sales order not found');
    if (!DEDUCTIBLE_STATUSES.has(order.fulfillmentStatus)) throw new SalesConflictError(ORDER_NOT_ELIGIBLE);

    const itemById = new Map(order.items.map((item) => [item.id, item]));
    const items = input.itemIds.map((itemId) => {
      const item = itemById.get(itemId);
      if (!item) throw new NotFoundError('Sales order item not found');
      return item;
    }).sort((left, right) =>
      (left.productId ?? '').localeCompare(right.productId ?? '') || left.id.localeCompare(right.id)
    );

    // Validate the complete request before the first write. The running balance is
    // deliberately tracked per product so repeated lines cannot each reuse one stale total.
    const runningBalances = new Map<string, number>();
    const places = new Map((input.places ?? []).map((place) => [place.itemId, place.warehouseId]));
    for (const item of items) {
      if (!item.productId) throw new ValidationError(MANUAL_LINE);
      const product = await InventoryRepository.findProduct(item.productId, tx);
      if (!product) throw new NotFoundError('Product not found');
      if (!product.trackStock) throw new ValidationError(STOCK_NOT_TRACKED);
      const branchStock = await tx.productBranchStock.findUnique({ where: { productId_branchId: { productId: item.productId, branchId: order.branchId } } });
      const opening = branchStock?.openedAt ? { createdAt: branchStock.openedAt } : null;
      if (!opening) throw new ValidationError(ONBOARDING_REQUIRED);
      if (compareBusinessDates(
        prismaDateToBusinessDate(order.orderDate),
        timestampToBusinessDate(getBusinessTimezone(), opening.createdAt)
      ) < 0) {
        throw new SalesConflictError(PREDATES_OPENING_COUNT);
      }
      if (await SalesOrderInventoryRepository.findActiveFulfillmentForItem(item.id, tx)) {
        throw new SalesConflictError(ALREADY_DEDUCTED);
      }
      const available = runningBalances.get(item.productId) ?? await BranchStockService.quantity(tx, item.productId, order.branchId);
      if (available < item.quantity) {
        const held = await warehouseQuantities(tx, item.productId, order.branchId);
        // The figure in the database, not the running one: the breakdown must add up.
        throw insufficientStock(item.quantity, available, held.length ? describePlaces(await BranchStockService.quantity(tx, item.productId, order.branchId), held) : null);
      }
      runningBalances.set(item.productId, available - item.quantity);
    }

    const reason = normalizeRequiredReason(deductionReason(order.orderNumber));
    const note = normalizeOptionalText(input.note);
    const results: Array<{
      itemId: string;
      productId: string;
      quantity: number;
      quantityBefore: number;
      quantityAfter: number;
      movementId: string;
      fulfillmentId: string;
    }> = [];

    for (const item of items) {
      const productId = item.productId!;
      const product = await InventoryRepository.findProduct(productId, tx);
      if (!product) throw new NotFoundError('Product not found');
      const result = await BranchStockService.change(tx, {
        productId, branchId: order.branchId, warehouseId: places.get(item.id), quantityChange: -item.quantity,
        valuation:{kind:'AVERAGE'},
        movementType: StockMovementType.SALE_FULFILLMENT, userId: user.userId,
        requireOpened: true, reason, note, referenceType: 'SALES_ORDER_ITEM', referenceId: item.id,
      });
      const before = result.quantityBefore, after = result.quantityAfter, movement = result.movement!;
      const fulfillment = await SalesOrderInventoryRepository.createFulfillment({
        salesOrderId: order.id,
        salesOrderItemId: item.id,
        productId,
        quantity: item.quantity,
        status: SalesOrderStockFulfillmentStatus.ACTIVE,
        stockMovementId: movement.id,
        costUsd: movement.costUsd!.abs(),
        unitCostUsd: movement.unitCostUsd,
        costBasis: movement.costBasis,
        createdById: user.userId,
      }, tx);
      results.push({
        itemId: item.id,
        productId,
        quantity: item.quantity,
        quantityBefore: before,
        quantityAfter: after,
        movementId: movement.id,
        fulfillmentId: fulfillment.id,
      });
    }

    await audit(order.id, SalesAuditAction.DEDUCT_STOCK, reason, results, user, context, tx);
    return {
      message: `Stock deducted for sales order ${order.orderNumber} / تم إخراج المخزون لطلب البيع ${order.orderNumber}`,
      fulfillments: results,
    };
}

function assertDeductionRole(user: SalesMutationUser): void {
  if (!user?.userId) throw new AuthorizationError('User not authenticated');
  if (user.role !== Role.ADMIN && user.role !== Role.EMPLOYEE && user.role !== Role.ACCOUNTANT) {
    throw new AuthorizationError('You do not have permission to deduct sales-order stock');
  }
}

function assertRestorationRole(user: SalesMutationUser): void {
  if (!user?.userId) throw new AuthorizationError('User not authenticated');
  if (user.role !== Role.ADMIN) throw new AuthorizationError('Only administrators can restore sales-order stock');
}

function insufficientStock(quantity: number, available: number, places: { en: string; ar: string } | null): ValidationError {
  return new ValidationError(
    `Cannot deduct ${quantity}; only ${available} units are in stock${places ? `. ${places.en}` : ''} / لا يمكن إخراج ${quantity}؛ المتوفر ${available} فقط${places ? `. ${places.ar}` : ''}`
  );
}

function staleStock(expected: number): ValidationError {
  return new ValidationError(
    `Stock changed from expected ${expected} to a different value. Refresh and retry / تغيّر المخزون، يرجى التحديث والمحاولة مجددًا`
  );
}

function assertStockCeiling(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity > MAX_STOCK_QUANTITY) {
    throw new ValidationError('Resulting stock quantity is too large');
  }
}

function deductionReason(orderNumber: string): string {
  return `Stock deducted for sales order ${orderNumber} / إخراج مخزون للطلب ${orderNumber}`;
}

async function audit(
  orderId: string,
  action: SalesAuditAction,
  reason: string,
  lines: unknown[],
  user: SalesMutationUser,
  context: SalesRequestContext,
  tx: Prisma.TransactionClient
) {
  const actor = await SalesOrderInventoryRepository.findActor(user.userId, tx);
  if (!actor) throw new NotFoundError('User not found');
  await writeSalesAudit({
    recordType: SalesAuditRecordType.SALES_ORDER,
    recordId: orderId,
    salesOrderId: orderId,
    action,
    changedById: user.userId,
    changedByName: actor.fullName,
    changedByUsername: actor.username,
    reason,
    beforeValues: { stockFulfillments: [] },
    afterValues: { stockFulfillments: lines } as Prisma.InputJsonObject,
    requestId: context.requestId,
    ipAddress: context.ipAddress,
  }, tx);
}

/** A second deduction of the same line (unique active fulfillment) reads as already deducted. */
export function deductConflict(error: unknown): unknown {
  return isActiveFulfillmentCollision(error) ? new SalesConflictError(ALREADY_DEDUCTED) : error;
}

function isActiveFulfillmentCollision(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false;
  const target = error.meta?.target;
  return error.meta?.modelName === 'SalesOrderStockFulfillment'
    && Array.isArray(target)
    && target.includes('salesOrderItemId');
}
