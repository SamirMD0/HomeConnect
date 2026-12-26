import { Prisma, Role, StockMovementType, type StockMovement } from '@prisma/client';
import {randomUUID} from 'node:crypto';
import { requireCurrentAdmin } from '../../lib/admin-verification';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import { type BranchScope } from '../branches/branch-scope';
import { assertIdempotentReplay, createIdempotencyFingerprint } from '../financial/infrastructure/idempotency';
import { normalizeRequiredReason } from './inventory.validator';
import {applyInventoryCost,currentCostShare,type CostBasis,type CostValuation} from './inventory-cost';
import { assertWarehouse, describePlaces, countBelowWarehouses, placeShortage, shopFloorOf, warehouseQuantities } from './warehouses/warehouse-places';

type Tx = Prisma.TransactionClient;
interface StockActor { userId: string; productId: string; reason: string }
export interface BranchStockChange extends StockActor {
  /** Callers with a source cost pass PURCHASE or SAVED; legacy/manual callers
   * retain the current-value share. LOCATION never changes valued units. */
  valuation?: CostValuation;
  auditIpAddress?: string | null;
  branchId?: string | null;
  /** The place inside the branch: a warehouse, or null for the shop floor. Left
   * out, an undo goes back to the original place and everything else uses the
   * floor. With a warehouse, targetQuantity and expectedBefore count that place. */
  warehouseId?: string | null;
  originalMovementId?: string;
  quantityChange?: number;
  targetQuantity?: number;
  movementType: StockMovementType;
  requireOpened?: boolean;
  /** Receiving uses the start of its business date; other arrivals use now. */
  arrivedAt?: Date;
  expectedBefore?: number;
  note?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  /** Internal opening transition; public callers use open(). */
  opening?: boolean;
  accountingGroupId?:string;
}
export interface BranchStockResult {
  changed: boolean;
  movement: StockMovement | null;
  branchId: string | null;
  quantityBefore: number;
  quantityAfter: number;
}
const adminTypes = new Set<StockMovementType>([
  'MANUAL_REMOVE', 'STOCK_COUNT', 'DAMAGE_LOSS', 'OPENING_BALANCE', 'BRANCH_OPENING',
  'SALE_CANCEL_RESTORE', 'PURCHASE_RECEIPT_REVERSAL', 'SALE_RETURN_REVERSAL',
  'UNASSIGNED_REMOVE', 'UNASSIGNED_WRITE_OFF', 'STOCK_PLACEMENT', 'TRANSFER_CANCEL',
]);
/** Undos return goods to where the original movement had them. A customer return
 * is not one: it lands on the shop floor unless a place is named. */
const inheritsPlace = new Set<StockMovementType>(['SALE_CANCEL_RESTORE', 'PURCHASE_RECEIPT_REVERSAL', 'SALE_RETURN_REVERSAL', 'TRANSFER_CANCEL']);
const conflict = () => new AppError('Stock changed. Refresh and try again. / تغيّر المخزون. حدّث الصفحة وحاول مجددًا.', 409, 'STOCK_CHANGED');
const placeFirst = () => new AppError('Place stock before opening or counting an unopened branch. / استخدم توزيع المخزون قبل الجرد الافتتاحي للفرع.', 409, 'UNASSIGNED_STOCK_REMAINS');
const limit = (quantity: number) => {
  if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 2_147_483_647) throw new ValidationError('Stock quantity must be a nonnegative whole number within the supported limit');
};

/** Called only inside runFinancialTransaction (Serializable), including composite
 * money documents. This is the only runtime writer of quantity and movements. */
export class BranchStockService {
  static writeBranch(scope: BranchScope | undefined): string {
    if (scope?.mode !== 'single' || scope.branchIds.length !== 1) {
      throw new AppError('Select one branch to change stock. All branches is read-only. / اختر فرعًا واحدًا لتغيير المخزون. كل الفروع للعرض فقط.', 409, 'BRANCH_SELECTION_REQUIRED');
    }
    return scope.branchIds[0];
  }

  static async assertAccess(tx: Tx, userId: string, branchId: string | null, allowInactive = false) {
    const actor = await tx.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true, deletedAt: true } });
    if (!actor?.isActive || actor.deletedAt || ![Role.ADMIN, Role.EMPLOYEE, Role.ACCOUNTANT].includes(actor.role)) throw new AuthorizationError('This account cannot change stock');
    if (branchId === null) {
      if (actor.role !== Role.ADMIN) throw new AuthorizationError('Only administrators can change unassigned stock');
    } else {
      const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { isActive: true } });
      if (!branch || (!branch.isActive && !allowInactive)) throw new NotFoundError('Branch not found or inactive');
      if (actor.role !== Role.ADMIN && !await tx.userBranchAccess.findUnique({ where: { userId_branchId: { userId, branchId } } })) throw new NotFoundError('Branch not found or no access');
    }
    return actor;
  }

  static async location(tx: Tx, movementId: string, productId: string, handlingBranchId?: string): Promise<string | null> {
    const movement = await tx.stockMovement.findUnique({ where: { id: movementId }, select: { productId: true, branchId: true } });
    if (!movement || movement.productId !== productId) throw new NotFoundError('Original stock movement not found');
    if (movement.branchId !== null) return movement.branchId;
    const assigned = await tx.productBranchStock.findMany({ where: { productId, migrationAssigned: true }, select: { branchId: true }, take: 2 });
    if (assigned.length > 1) throw new ValidationError('Migration stock location is ambiguous; review the recorded starting balances');
    return assigned[0]?.branchId ?? handlingBranchId ?? null;
  }

  static async quantity(tx: Tx, productId: string, branchId: string | null): Promise<number> {
    if (branchId === null) return (await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { unassignedQuantity: true } })).unassignedQuantity;
    return (await tx.productBranchStock.findUnique({ where: { productId_branchId: { productId, branchId } } }))?.quantity ?? 0;
  }

  static async change(tx: Tx, input: BranchStockChange): Promise<BranchStockResult> {
    const reason = normalizeRequiredReason(input.reason);
    const handlingUndo = input.movementType === 'SALE_RETURN_SELLABLE' || input.movementType === 'SALE_CANCEL_RESTORE';
    const branchId = input.originalMovementId ? await this.location(tx, input.originalMovementId, input.productId, handlingUndo ? input.branchId ?? undefined : undefined) : input.branchId;
    if (input.originalMovementId && handlingUndo && branchId === null) throw new ValidationError('Select the order branch to handle this legacy stock undo');
    if (branchId === undefined) throw new ValidationError('A stock location is required');
    await this.assertAccess(tx, input.userId, branchId, Boolean(input.originalMovementId));
    if (adminTypes.has(input.movementType)) await requireCurrentAdmin(input.userId, { action: input.movementType, recordType: 'PRODUCT', recordId: input.productId, domainLabel: 'stock changes', ipAddress: input.auditIpAddress }, tx);
    if (input.valuation?.kind === 'TRANSFER_LOSS') await requireCurrentAdmin(input.userId, { action: 'TRANSFER_LOSS', recordType: 'PRODUCT', recordId: input.productId }, tx);
    const product = await tx.product.findUnique({ where: { id: input.productId } });
    if (!product) throw new NotFoundError('Product not found');
    if (!product.trackStock) throw new ValidationError('Stock tracking is disabled for this product / تتبع المخزون غير مفعّل لهذا المنتج');
    let branch = branchId === null ? null : await tx.productBranchStock.findUnique({ where: { productId_branchId: { productId: product.id, branchId } } });
    if (branchId !== null && !branch) branch = await tx.productBranchStock.create({ data: { productId: product.id, branchId } });
    const before = branch?.quantity ?? product.unassignedQuantity;
    // Warehouses never hold more than the total, so an empty branch has nothing to look up.
    const warehouses = branchId === null || before === 0 ? [] : await warehouseQuantities(tx, product.id, branchId);
    const warehouse = await this.warehouseFor(tx, input, branchId);
    const placeBefore = warehouse ? warehouses.find((row) => row.id === warehouse.id)?.quantity ?? 0 : shopFloorOf(before, warehouses);
    if (input.expectedBefore !== undefined && input.expectedBefore !== (warehouse ? placeBefore : before)) throw conflict();
    if (branch && !branch.openedAt && before === 0 && product.unassignedQuantity === 0 && (input.quantityChange ?? 0) > 0 && ['PURCHASE_RECEIPT', 'TRANSFER_IN', 'SALE_RETURN_SELLABLE', 'SALE_CANCEL_RESTORE'].includes(input.movementType)) {
      branch.openedAt = await this.openOnArrival(tx, product, branch.branchId, input.userId, input.arrivedAt);
      branch.openedById = input.userId;
    }
    if (input.requireOpened && !branch?.openedAt) throw new AppError('This branch needs an opening count / يحتاج هذا الفرع جردًا افتتاحيًا', 409, 'BRANCH_OPENING_REQUIRED');
    if (input.targetQuantity !== undefined && !input.opening && branch && !branch.openedAt) {
      if (product.unassignedQuantity > 0) throw placeFirst();
      if (before === 0) throw new AppError('Use an opening count for an empty, unopened branch. / استخدم الجرد الافتتاحي لفرع فارغ لم يُجرد بعد.', 409, 'BRANCH_OPENING_REQUIRED');
      await requireCurrentAdmin(input.userId, { action: 'OPEN_BRANCH_BY_COUNT', recordType: 'PRODUCT', recordId: product.id }, tx);
      const opened = await tx.productBranchStock.updateMany({ where: { productId: product.id, branchId: branch.branchId, openedAt: null, quantity: before }, data: { openedAt: new Date(), openedById: input.userId } });
      if (opened.count !== 1) throw conflict();
    }
    if (warehouse && input.targetQuantity !== undefined) limit(input.targetQuantity);
    const after = input.targetQuantity === undefined ? before + (input.quantityChange ?? 0)
      : warehouse ? before - placeBefore + input.targetQuantity : input.targetQuantity;
    if (after < 0) {
      const places = warehouses.length ? describePlaces(before, warehouses) : null;
      throw new AppError(`Insufficient stock in this location; ${before} units available.${places ? ` ${places.en}.` : ''} / المخزون في هذا الموقع غير كافٍ؛ المتوفر ${before}.${places ? ` ${places.ar}.` : ''}`, 409, 'INSUFFICIENT_BRANCH_STOCK');
    }
    limit(after);
    const change = after - before;
    const placeAfter = placeBefore + change;
    if (branchId !== null && placeAfter < 0 && !warehouse && input.targetQuantity !== undefined) throw countBelowWarehouses(input.targetQuantity, before, warehouses);
    if (branchId !== null && placeAfter < 0) throw placeShortage(warehouse?.name ?? null, placeBefore, before, warehouses);
    limit(product.stockQuantity + change);
    if (input.movementType === 'BRANCH_OPENING' && before !== 0) throw new ValidationError('Use a stock count to open a branch that already holds stock');
    const valuation = input.valuation ?? (input.originalMovementId ? { kind:'SAVED' as const, costUsd:null } : { kind:'AVERAGE' as const });
    const cost = applyInventoryCost({ valuedQuantity:product.valuedQuantity, inventoryValueUsd:product.inventoryValueUsd, costBasis:product.costBasis as CostBasis },change,valuation);
    if (change === 0 && input.movementType !== 'OPENING_BALANCE' && input.valuation?.kind !== 'TRANSFER_LOSS') return { changed: false, movement: null, branchId, quantityBefore: before, quantityAfter: after };
    const costGuard = { inventoryValueUsd:product.inventoryValueUsd, valuedQuantity:product.valuedQuantity };
    const costData = { inventoryValueUsd:cost.inventoryValueUsd, valuedQuantity:cost.valuedQuantity, averageCostUsd:cost.averageCostUsd, costBasis:cost.costBasis };
    if (branchId === null) {
      const changed = await tx.product.updateMany({ where: { id: product.id, stockQuantity: product.stockQuantity, unassignedQuantity: before, ...costGuard }, data: { unassignedQuantity: after, stockQuantity: product.stockQuantity + change, ...costData } });
      if (changed.count !== 1) throw conflict();
    } else {
      const changed = await tx.productBranchStock.updateMany({ where: { productId: product.id, branchId, quantity: before }, data: { quantity: after } });
      if (changed.count !== 1) throw conflict();
      const total = await tx.product.updateMany({ where: { id: product.id, stockQuantity: product.stockQuantity, ...costGuard }, data: { stockQuantity: product.stockQuantity + change, ...costData } });
      if (total.count !== 1) throw conflict();
      if (warehouse && change !== 0) {
        await tx.warehouseStock.upsert({
          where: { warehouseId_productId: { warehouseId: warehouse.id, productId: product.id } },
          create: { warehouseId: warehouse.id, branchId, productId: product.id, quantity: placeAfter },
          update: { quantity: placeAfter },
        });
      }
    }
    if (valuation.kind === 'TRANSFER_LOSS') {
      if (!input.referenceId || branchId === null) throw new ValidationError('A transfer line and source branch are required for its loss');
      await tx.inventoryCostAdjustment.create({data:{ productId:product.id,branchId,kind:'TRANSFER_LOSS',quantityDelta:-valuation.quantity,amountUsd:cost.costUsd,costBasis:cost.movementCostBasis,referenceId:input.referenceId,reason,createdById:input.userId }});
      return { changed:true,movement:null,branchId,quantityBefore:before,quantityAfter:after };
    }
    // New null-branch rows have dedicated types; old history remains distinguishable.
    const movementType = branchId === null
      ? input.movementType === 'UNASSIGNED_WRITE_OFF' ? input.movementType : change > 0 ? 'UNASSIGNED_ADD' : 'UNASSIGNED_REMOVE'
      : input.movementType;
    const movement = await tx.stockMovement.create({ data: {
      productId: product.id, branchId, warehouseId: warehouse?.id ?? null, movementType, quantityChange: change, quantityBefore: before, quantityAfter: after,
      reason, note: input.note ?? null, referenceType: input.referenceType ?? null, referenceId: input.referenceId ?? null, createdById: input.userId,
      unitCostUsd:cost.unitCostUsd, costUsd:cost.costUsd, costBasis:cost.movementCostBasis,
      accountingLocationCostUsd:valuation.kind==='LOCATION'?currentCostShare({...product,costBasis:product.costBasis as CostBasis},Math.abs(change)):null,
      accountingGroupId:input.accountingGroupId??null,
    } });
    return { changed: true, movement, branchId, quantityBefore: before, quantityAfter: after };
  }

  private static async warehouseFor(tx: Tx, input: BranchStockChange, branchId: string | null) {
    if (input.warehouseId) return assertWarehouse(tx, input.warehouseId, branchId);
    if (input.warehouseId === null || !input.originalMovementId || !inheritsPlace.has(input.movementType)) return null;
    const original = await tx.stockMovement.findUnique({ where: { id: input.originalMovementId }, select: { warehouse: { select: { id: true, name: true, branchId: true, isActive: true } } } });
    // A warehouse switched off since then takes nothing back: the goods go to the floor.
    return original?.warehouse?.isActive && original.warehouse.branchId === branchId ? original.warehouse : null;
  }

  private static async openOnArrival(tx: Tx, product: { id: string; stockQuantity: number; costBasis:string }, branchId: string, userId: string, arrivedAt = new Date()) {
    if (!Number.isFinite(arrivedAt.getTime()) || arrivedAt.getTime() > Date.now()) throw new ValidationError('A branch arrival cannot be in the future');
    // Serialize first openings across branches. The zero opening describes the
    // empty shelf before this authorized arrival; it never adds goods itself.
    const guard = await tx.product.updateMany({ where: { id: product.id, stockQuantity: product.stockQuantity }, data: { stockQuantity: product.stockQuantity } });
    if (guard.count !== 1) throw conflict();
    const opened = await tx.productBranchStock.updateMany({ where: { productId: product.id, branchId, quantity: 0, openedAt: null }, data: { openedAt: arrivedAt, openedById: userId } });
    if (opened.count !== 1) throw conflict();
    if (!await tx.stockMovement.findFirst({ where: { productId: product.id, movementType: 'OPENING_BALANCE' } })) {
      await tx.stockMovement.create({ data: { productId: product.id, branchId, movementType: 'OPENING_BALANCE', quantityChange: 0, quantityBefore: 0, quantityAfter: 0, unitCostUsd:0,costUsd:0,costBasis:product.costBasis,reason: 'Empty branch opened by incoming goods / افتتاح فرع فارغ عند وصول البضاعة', referenceType: 'AUTO_BRANCH_OPENING', createdById: userId, createdAt: arrivedAt } });
    }
    return arrivedAt;
  }

  static async open(tx: Tx, input: StockActor & { branchId: string; warehouseId?: string | null; quantity: number; note?: string | null; referenceType?: string; referenceId?: string }): Promise<BranchStockResult> {
    limit(input.quantity);
    await this.assertAccess(tx, input.userId, input.branchId);
    await requireCurrentAdmin(input.userId, { action: 'OPEN_BRANCH_STOCK', recordType: 'PRODUCT', recordId: input.productId }, tx);
    const product = await tx.product.findUniqueOrThrow({ where: { id: input.productId } });
    if (product.unassignedQuantity > 0) throw placeFirst();
    // Serialize first-ever openings across different branches as well as the row CAS.
    const openingGuard = await tx.product.updateMany({ where: { id: product.id, stockQuantity: product.stockQuantity }, data: { stockQuantity: product.stockQuantity } });
    if (openingGuard.count !== 1) throw conflict();
    let branch = await tx.productBranchStock.findUnique({ where: { productId_branchId: { productId: input.productId, branchId: input.branchId } } });
    if (branch?.openedAt) throw new AppError('This branch already has an opening count / لهذا الفرع جرد افتتاحي مسبق', 409, 'BRANCH_ALREADY_OPENED');
    if (branch?.quantity) throw new ValidationError('Use a stock count to open a branch that already holds stock');
    if (!branch) branch = await tx.productBranchStock.create({ data: { productId: input.productId, branchId: input.branchId } });
    const opened = await tx.productBranchStock.updateMany({ where: { productId: input.productId, branchId: input.branchId, openedAt: null, quantity: 0 }, data: { openedAt: new Date(), openedById: input.userId } });
    if (opened.count !== 1) throw conflict();
    const first = !await tx.stockMovement.findFirst({ where: { productId: input.productId, movementType: 'OPENING_BALANCE' } });
    if (!product.trackStock) await tx.product.update({ where: { id: product.id }, data: { trackStock: true } });
    return this.change(tx, { ...input, targetQuantity: input.quantity, movementType: first ? 'OPENING_BALANCE' : 'BRANCH_OPENING', opening: true,valuation:{kind:'AVERAGE'} });
  }

  static async replay<T>(tx: Tx, key: string, userId: string, payload: unknown, work: () => Promise<T>): Promise<T> {
    const fingerprint = createIdempotencyFingerprint({ userId, payload });
    const previous = await tx.stockActionReceipt.findUnique({ where: { id: key } });
    if (previous) {
      assertIdempotentReplay({ existingFingerprint: previous.fingerprint, incomingFingerprint: fingerprint });
      return previous.result as T;
    }
    const result = await work();
    await tx.stockActionReceipt.create({ data: { id: key, userId, fingerprint, result: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue } });
    return result;
  }

  static async place(tx: Tx, input: StockActor & { branchId: string; warehouseId?: string | null; quantity: number; idempotencyKey: string }) {
    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) throw new ValidationError('Quantity must be greater than zero');
    await this.assertAccess(tx, input.userId, input.branchId);
    await requireCurrentAdmin(input.userId, { action: 'PLACE_UNASSIGNED_STOCK', recordType: 'PRODUCT', recordId: input.productId }, tx);
    return this.replay(tx, input.idempotencyKey, input.userId, input, async () => {
      const accountingGroupId=randomUUID();
      const out = await this.change(tx, { ...input, accountingGroupId,branchId: null, warehouseId: null, quantityChange: -input.quantity, movementType: 'UNASSIGNED_REMOVE', referenceType: 'STOCK_PLACEMENT',valuation:{kind:'LOCATION'} });
      const into = await this.change(tx, { ...input, accountingGroupId,quantityChange: input.quantity, movementType: 'STOCK_PLACEMENT', referenceType: 'STOCK_PLACEMENT',valuation:{kind:'LOCATION'} });
      await tx.productBranchStock.updateMany({ where: { productId: input.productId, branchId: input.branchId, openedAt: null }, data: { openedAt: new Date(), openedById: input.userId } });
      return { out, into };
    });
  }

  static async writeOff(tx: Tx, input: StockActor & { quantity: number; idempotencyKey: string }) {
    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) throw new ValidationError('Quantity must be greater than zero');
    await requireCurrentAdmin(input.userId, { action: 'WRITE_OFF_UNASSIGNED_STOCK', recordType: 'PRODUCT', recordId: input.productId }, tx);
    return this.replay(tx, input.idempotencyKey, input.userId, input, () => this.change(tx, { ...input, branchId: null, quantityChange: -input.quantity, movementType: 'UNASSIGNED_WRITE_OFF',valuation:{kind:'AVERAGE'} }));
  }
}
