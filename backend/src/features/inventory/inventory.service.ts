import { prisma } from '../../lib/prisma';
import { StockReadService } from './stock-read.service';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateStartInstant, todayInBusinessTimezone } from '../financial/domain/business-date';
import { StockMovementType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { requireCurrentAdmin } from '../../lib/admin-verification';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { deriveProductStockStatus } from '../service/products/product-stock';
import { BranchStockService } from './branch-stock.service';
import { InventoryRepository } from './inventory.repository';
import type {
  BatchVerifyOpeningCountInput, BatchOnboardingDryRunResult, BatchOnboardingWriteResult,
  InventoryRequestContext, InventoryUser, StockMovementBaseInput, StockCountInput,
  VerifyOpeningCountInput, MovementListInput, LowStockListInput, OnboardingWorklistInput,
  StockIntegrityResult, MaintenanceStockIntegrity,
} from './inventory.types';
import { assertMovementQuantity, assertStockCountTarget, assertExpectedBefore, normalizeRequiredReason } from './inventory.validator';

export const SYNC_ACTION_REFERENCE = 'SYNC_ACTION';
export const BATCH_ONBOARDING_REASON = 'Initial shop-floor stock count / جرد افتتاحي';

export class InventoryService {
  static async batchVerifyOpeningCount(input: BatchVerifyOpeningCountInput, user: InventoryUser, context: InventoryRequestContext = {}): Promise<BatchOnboardingDryRunResult | BatchOnboardingWriteResult> {
    const branchId = BranchStockService.writeBranch(context.branchScope);
    if (!input.items?.length || input.items.length > 100) throw new ValidationError('Choose from 1 to 100 products');
    if (new Set(input.items.map(item => item.productId)).size !== input.items.length) throw new ValidationError('Product IDs must be unique within a batch');
    for (const item of input.items) assertStockCountTarget(item.openingCount);
    return runFinancialTransaction(async tx => {
      await BranchStockService.assertAccess(tx, user.userId, branchId);
      await requireCurrentAdmin(user.userId, { action: 'BATCH_OPEN_BRANCH_STOCK' }, tx);
      const valid: Array<{ productId: string; openingCount: number; warehouseId?: string | null; note?: string | null }> = [];
      const skipped: BatchOnboardingWriteResult['skipped'] = [];
      for (const item of input.items) {
        const product = await tx.product.findUnique({ where: { id: item.productId }, include: { branchStock: { where: { branchId } } } });
        const row = product?.branchStock[0];
        const reason = !product ? 'PRODUCT_NOT_FOUND' : !product.isActive ? 'PRODUCT_ARCHIVED' : product.unassignedQuantity > 0 ? 'UNASSIGNED_STOCK' : row?.openedAt ? 'ALREADY_ONBOARDED' : row?.quantity ? 'BRANCH_HAS_STOCK' : null;
        if (reason) skipped.push({ productId: item.productId, reason }); else valid.push(item);
      }
      if (input.dryRun) return { dryRun: true, batchId: null, valid: valid.map(({productId,openingCount}) => ({productId,openingCount})), skipped, counts: { valid: valid.length, skipped: skipped.length } };
      const written: BatchOnboardingWriteResult['written'] = [];
      const batchId = randomUUID();
      for (const item of [...valid].sort((a,b) => a.productId.localeCompare(b.productId))) {
        const result = await BranchStockService.open(tx, { ...item, quantity: item.openingCount, branchId, userId: user.userId, reason: BATCH_ONBOARDING_REASON, referenceType: 'MANUAL_BATCH', referenceId: batchId });
        written.push({ productId: item.productId, openingCount: item.openingCount, movementId: result.movement?.id ?? null });
      }
      const positions = new Map(input.items.map((item, index) => [item.productId, index]));
      written.sort((a,b) => positions.get(a.productId)! - positions.get(b.productId)!);
      return { dryRun: false, batchId, written, skipped, counts: { written: written.length, skipped: skipped.length } };
      // Up to 100 rows plus their accounting capture in one transaction.
    }, { timeoutMs: 120_000 });
  }

  static async verifyOpeningCount(productId: string, input: VerifyOpeningCountInput, user: InventoryUser, context: InventoryRequestContext = {}) {
    const branchId = BranchStockService.writeBranch(context.branchScope);
    assertStockCountTarget(input.verifiedCount);
    return runFinancialTransaction(async tx => {
      const result = await BranchStockService.open(tx, { productId, branchId, warehouseId: input.warehouseId, quantity: input.verifiedCount, userId: user.userId, reason: input.reason, note: input.note });
      const product = await InventoryRepository.findProduct(productId, tx);
      if (!product) throw new NotFoundError('Product not found');
      const scoped = { ...product, stockQuantity: result.quantityAfter };
      return { changed: true as const, message: null, product: { ...scoped, stockStatus: deriveProductStockStatus(scoped) }, movement: result.movement };
    });
  }

  static addStock(productId: string, input: StockMovementBaseInput, user: InventoryUser, context: InventoryRequestContext = {}) {
    return mutate(productId, input, user, context, 'MANUAL_ADD', 'ADD');
  }
  static removeStock(productId: string, input: StockMovementBaseInput, user: InventoryUser, context: InventoryRequestContext = {}) {
    return mutate(productId, input, user, context, 'MANUAL_REMOVE', 'REMOVE');
  }
  static correctStockCount(productId: string, input: StockCountInput, user: InventoryUser, context: InventoryRequestContext = {}) {
    return mutate(productId, { ...input, quantity: input.targetTotal }, user, context, 'STOCK_COUNT', 'COUNT');
  }
  static markDamagedLost(productId: string, input: StockMovementBaseInput, user: InventoryUser, context: InventoryRequestContext = {}) {
    return mutate(productId, input, user, context, 'DAMAGE_LOSS', 'REMOVE');
  }
  static returnToStock(productId: string, input: StockMovementBaseInput, user: InventoryUser, context: InventoryRequestContext = {}) {
    return mutate(productId, input, user, context, 'RETURN_TO_STOCK', 'ADD');
  }
  static async getProductInventory(productId: string, user?: InventoryUser, scope?: BranchScope) {
    const product = await InventoryRepository.findProduct(productId);
    if (!product) throw new NotFoundError('Product not found');
    if (user && scope) {
      const stock = await StockReadService.get(productId, user, scope);
      const movements = await StockReadService.movements({ productId, page: 1, pageSize: 10 }, user, scope);
      const scoped = { ...product, stockQuantity: stock.quantity };
      const opened = scope.mode === 'single' ? stock.branches.some(row => row.branchId === scope.branchIds[0] && row.openedAt) : stock.branches.some(row => row.openedAt);
      return { product: { ...scoped, stockStatus: deriveProductStockStatus({ ...scoped, counted: stock.counted }) }, stock, onboardingStatus: opened ? 'ONBOARDED' as const : !product.trackStock && stock.quantity === 0 ? 'NOT_IN_INVENTORY' as const : 'PENDING_ONBOARDING' as const, recentMovements: movements.items };
    }
    const [openingBalance, movements] = await Promise.all([
      InventoryRepository.hasOpeningBalance(productId),
      InventoryRepository.listMovements({ productId, page: 1, pageSize: 10 }),
    ]);
    return {
      product: { ...product, stockStatus: deriveProductStockStatus(product) },
      onboardingStatus: openingBalance
        ? 'ONBOARDED' as const
        : movements.total === 0 && !product.trackStock && product.stockQuantity === 0
          ? 'NOT_IN_INVENTORY' as const
          : 'PENDING_ONBOARDING' as const,
      recentMovements: movements.items,
    };
  }

  static getProductMovements(input: MovementListInput = {}, user?: InventoryUser, scope?: BranchScope) {
    return user && scope ? StockReadService.movements(input, user, scope) : InventoryRepository.listMovements(input);
  }

  static getLowStockProducts(input: LowStockListInput = {}, user?: InventoryUser, scope?: BranchScope) {
    return user && scope ? StockReadService.products(input, user, scope, true) : InventoryRepository.listLowStock(input);
  }

  static getPendingOnboarding(input: OnboardingWorklistInput = {}, user?: InventoryUser, scope?: BranchScope) {
    return user && scope ? StockReadService.products(input, user, scope, false, true) : InventoryRepository.listPendingOnboarding(input);
  }

  static async getInventorySummary(user?: InventoryUser, scope?: BranchScope) {
    if (!user || !scope) return InventoryRepository.summary();
    const totals = await StockReadService.summary(user, scope);
    const recent = await StockReadService.movements({ pageSize: 10 }, user, scope);
    const policy = await StockReadService.policy(user, scope);
    const awaiting = await InventoryRepository.salesOrderIdsAwaitingStockDeduction({ mode: scope.mode, branchIds: policy.branchIds });
    const today = await StockReadService.movements({ from: businessDateStartInstant(todayInBusinessTimezone()), pageSize: 1 }, user, scope);
    return { ...totals,
      ...(policy.admin ? { unassignedUnits: (await prisma.product.aggregate({ _sum: { unassignedQuantity: true } }))._sum.unassignedQuantity ?? 0 } : {}),
      movementsToday: today.total,
      ordersAwaitingStockDeduction: awaiting.length, recentMovements: recent.items };
  }

  /** Products in stock and their units, for each branch the user is looking at.
   * With one branch selected, a signed-in viewer still sees every branch they may
   * use (the same set the product list shows balances for), so the page can compare. */
  static async getBranchSummary(scope: BranchScope, viewer?: InventoryUser) {
    const branchIds = viewer && scope.mode === 'single'
      ? (await StockReadService.policy(viewer, scope)).branches.filter((branch) => branch.isActive).map((branch) => branch.id)
      : scope.branchIds;
    const [branches, stock] = await Promise.all([
      prisma.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, code: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
      prisma.productBranchStock.groupBy({
        by: ['branchId'],
        where: { branchId: { in: branchIds }, quantity: { gt: 0 }, product: { isActive: true } },
        _count: { _all: true }, _sum: { quantity: true },
      }),
    ]);
    const byBranch = new Map(stock.map((row) => [row.branchId, row]));
    return branches.map((branch) => ({
      branchId: branch.id, code: branch.code, name: branch.name,
      products: byBranch.get(branch.id)?._count._all ?? 0, units: byBranch.get(branch.id)?._sum.quantity ?? 0,
    }));
  }

  static async getStockIntegrity(): Promise<StockIntegrityResult> {
    const items = await InventoryRepository.stockIntegrity();
    return {
      available: true,
      checkedAt: new Date().toISOString(),
      totalProducts: items.length,
      ok: items.filter((item) => item.status === 'OK').length,
      notInInventory: items.filter((item) => item.status === 'NOT_IN_INVENTORY').length,
      pendingOnboarding: items.filter((item) => item.status === 'PENDING_ONBOARDING').length,
      mismatch: items.filter((item) => item.status === 'MISMATCH').length,
      items: items.filter((item) => item.status !== 'OK'),
    };
  }

  static async getMaintenanceStockIntegrity(): Promise<MaintenanceStockIntegrity> {
    try {
      return await this.getStockIntegrity();
    } catch {
      return {
        available: false,
        checkedAt: new Date().toISOString(),
        message: 'Stock integrity is unavailable until the inventory database update has been applied.',
      };
    }
  }
}

async function mutate(productId: string, input: StockMovementBaseInput, user: InventoryUser, context: InventoryRequestContext, movementType: StockMovementType, direction: 'ADD' | 'REMOVE' | 'COUNT') {
  const branchId = BranchStockService.writeBranch(context.branchScope);
  const reason = normalizeRequiredReason(input.reason);
  assertExpectedBefore(input.expectedBefore);
  if (direction === 'COUNT') assertStockCountTarget(input.quantity); else assertMovementQuantity(input.quantity);
  const syncId = input.referenceType === SYNC_ACTION_REFERENCE ? input.referenceId : null;
  return runFinancialTransaction(async tx => {
    const actor = await BranchStockService.assertAccess(tx, user.userId, branchId);
    if (syncId) {
      const old = await tx.stockMovement.findFirst({ where: { productId, referenceType: SYNC_ACTION_REFERENCE, referenceId: syncId, createdById: user.userId } });
      if (old) {
        const product = await InventoryRepository.findProduct(productId, tx);
        if (!product) throw new NotFoundError('Product not found');
        return { changed: true as const, message: null, product: { ...product, stockQuantity: await BranchStockService.quantity(tx, productId, branchId) }, movement: old.branchId === null && actor.role !== 'ADMIN' ? null : old };
      }
    }
    const work = async () => {
      const current = await tx.product.findUnique({ where: { id: productId }, select: { stockQuantity: true, unassignedQuantity: true } });
      if (!current) throw new NotFoundError('Product not found');
      if (direction === 'COUNT' && (syncId || context.phoneAction) && input.stockScope !== 'BRANCH' && (await tx.branch.count() > 1 || current.unassignedQuantity > 0)) {
        throw new ValidationError('Update the phone app before counting stock.');
      }
      const result = await BranchStockService.change(tx, {
        productId, branchId, warehouseId: input.warehouseId, userId: user.userId, reason, note: input.note, movementType,
        valuation:{kind:'AVERAGE'},
        auditIpAddress: user.pinConfirmed === true ? 'paired-phone' : context.ipAddress,
        ...(direction === 'COUNT' ? { targetQuantity: input.quantity } : { quantityChange: direction === 'ADD' ? input.quantity : -input.quantity, requireOpened: true }),
        // Queued legacy cloud deltas carry the old master expectation; their
        // action reference provides durable replay protection. LAN reads now
        // return a branch balance, so unmarked LAN deltas use that expectation.
        expectedBefore: syncId && input.stockScope !== 'BRANCH' && direction !== 'COUNT' ? undefined : input.expectedBefore,
        referenceType: input.referenceType, referenceId: input.referenceId,
      });
      const product = await InventoryRepository.findProduct(productId, tx);
      if (!product) throw new NotFoundError('Product not found');
      return { changed: result.changed, message: result.changed ? null : 'Count matches current stock. Nothing to record. / الجرد مطابق للمخزون الحالي.', product: { ...product, stockQuantity: result.quantityAfter }, movement: result.movement };
    };
    const key = input.idempotencyKey ?? syncId;
    // stockScope is deliberately excluded: adding the optional marker cannot change an old replay fingerprint.
    return key ? BranchStockService.replay(tx, key, user.userId, { productId, branchId, movementType, quantity: input.quantity, expectedBefore: input.expectedBefore ?? null, reason, note: input.note ?? null, ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}) }, work) : work();
  });
}
