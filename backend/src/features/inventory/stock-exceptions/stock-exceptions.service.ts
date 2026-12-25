import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import type { BranchScope } from '../../branches/branch-scope';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { NotificationsService } from '../../notifications/notifications.service';
import { deductConflict, deductStockInTransaction } from '../../sales/sales-orders/sales-order-inventory.service';
import { SalesOrderInventoryRepository } from '../../sales/sales-orders/sales-order-inventory.repository';
import { BranchStockService } from '../branch-stock.service';
import { assertWarehouse } from '../warehouses/warehouse-places';
import { StockReadService } from '../stock-read.service';
import { normalizeRequiredReason } from '../inventory.validator';
import {
  ageDays, assertMissingClose, assertNotSellableMove, assertReporter, CLOSE_REASON_LABEL, DAY_MS, isClosedStatus, isOverdue,
  KIND_LABEL, MISSING_OVERDUE_DAYS, NOT_SELLABLE_OPEN, STATUS_LABEL, STOCK_EXCEPTION_REFERENCE,
  type MissingCloseReason, type NotSellableStatus, type StockExceptionKind,
} from './stock-exception-rules';

type Tx = Prisma.TransactionClient;
export interface ExceptionUser { userId: string; role: string; pinConfirmed?: boolean }

export interface ReportStockExceptionInput {
  productId: string;
  /** The warehouse the units are in; absent is the shop floor. */
  warehouseId?: string | null;
  kind: StockExceptionKind;
  quantity: number;
  reason: string;
  notes?: string | null;
  /** Not sellable only: where the units are now. Defaults to waiting for repair. */
  status?: (typeof NOT_SELLABLE_OPEN)[number];
  /** A phone action id or a desktop click id: a repeat returns the first entry. */
  idempotencyKey?: string | null;
}
export interface StockExceptionListInput {
  kind?: StockExceptionKind;
  /** open (default), closed, all, or one status. */
  status?: string;
  branchId?: string;
  productId?: string;
  /** Only entries reported at least this many days ago. */
  olderThanDays?: number;
  page?: number;
  pageSize?: number;
}

const include = {
  product: { select: { id: true, name: true, model: true, sku: true, barcode: true, averageCostUsd: true, costBasis: true } },
  branch: { select: { id: true, name: true } },
  reportedBy: { select: { id: true, fullName: true } },
  closedBy: { select: { id: true, fullName: true } },
  salesOrder: { select: { id: true, orderNumber: true } },
} satisfies Prisma.StockExceptionInclude;
type Row = Prisma.StockExceptionGetPayload<{ include: typeof include }>;

const money = (value: Prisma.Decimal | null | undefined) => (value == null ? null : value.toFixed(2));

/**
 * The PC's view of an entry. Cost and value are an admin's only (staff never see
 * cost fields): `cost` is left out entirely for other roles.
 */
function serialize(row: Row, admin: boolean, losses: Map<string, Prisma.Decimal>, now = new Date()) {
  const open = !isClosedStatus(row.status);
  const unitCost = row.product.costBasis !== 'MISSING' ? row.product.averageCostUsd : null;
  return {
    id: row.id, kind: row.kind, kindLabel: KIND_LABEL[row.kind as StockExceptionKind] ?? row.kind,
    status: row.status, statusLabel: STATUS_LABEL[row.status] ?? row.status, open,
    productId: row.productId, product: { id: row.product.id, name: row.product.name, model: row.product.model, sku: row.product.sku, barcode: row.product.barcode },
    branchId: row.branchId, branchName: row.branch.name, warehouseId: row.warehouseId,
    quantity: row.quantity, heldQuantity: row.heldQuantity, source: row.source,
    reason: row.reason, notes: row.notes,
    reportedAt: row.reportedAt.toISOString(), reportedById: row.reportedById, reportedByName: row.reportedBy.fullName,
    closeReason: row.closeReason, closeReasonLabel: row.closeReason ? CLOSE_REASON_LABEL[row.closeReason as MissingCloseReason] : null,
    closeNote: row.closeNote, closedAt: row.closedAt?.toISOString() ?? null, closedByName: row.closedBy?.fullName ?? null,
    salesOrderId: row.salesOrderId, salesOrderNumber: row.salesOrder?.orderNumber ?? null,
    ageDays: ageDays(row.reportedAt, now), overdue: isOverdue(row, now),
    ...(admin ? { cost: {
      unitCostUsd: money(unitCost),
      heldValueUsd: unitCost ? money(unitCost.mul(row.heldQuantity)) : null,
      lossUsd: money(losses.get(row.id) ?? null),
    } } : {}),
  };
}
export type StockExceptionView = ReturnType<typeof serialize>;

/** The stock value an entry wrote off (its DAMAGE_LOSS movements), for admins. */
async function lossesFor(ids: string[], db: Tx | typeof prisma = prisma) {
  if (!ids.length) return new Map<string, Prisma.Decimal>();
  const rows = await db.stockMovement.groupBy({ by: ['referenceId'], where: { referenceType: STOCK_EXCEPTION_REFERENCE, referenceId: { in: ids }, movementType: 'DAMAGE_LOSS' }, _sum: { costUsd: true } });
  return new Map(rows.flatMap((row) => (row.referenceId && row._sum.costUsd ? [[row.referenceId, row._sum.costUsd.abs()] as const] : [])));
}

async function actorRole(tx: Tx, userId: string, branchId: string) {
  const actor = await BranchStockService.assertAccess(tx, userId, branchId, true);
  return String(actor.role);
}

const reasonText = (text: string) => normalizeRequiredReason(text);
const optional = (text: string | null | undefined, max = 2000) => {
  const value = text?.trim();
  if (!value) return null;
  if (value.length > max) throw new ValidationError(`Notes cannot exceed ${max} characters`);
  return value;
};
const shortId = (id: string) => id.slice(0, 8).toUpperCase();
const route = (id: string) => `/inventory/stock-exceptions?entry=${id}`;

/** Where an entry's units came from. A warehouse switched off since then takes nothing back. */
async function activePlace(tx: Tx, warehouseId: string | null) {
  if (!warehouseId) return null;
  return (await tx.warehouse.findUnique({ where: { id: warehouseId }, select: { isActive: true } }))?.isActive ? warehouseId : null;
}

/** Held units go back to the shelf: a location move, value unchanged (no journal entry). */
async function release(tx: Tx, row: { id: string; productId: string; branchId: string; warehouseId: string | null; heldQuantity: number }, userId: string, why: string, ipAddress?: string | null) {
  if (row.heldQuantity <= 0) return null;
  const result = await BranchStockService.change(tx, {
    productId: row.productId, branchId: row.branchId, warehouseId: await activePlace(tx, row.warehouseId), userId, quantityChange: row.heldQuantity, movementType: 'EXCEPTION_RELEASE',
    valuation: { kind: 'LOCATION' }, reason: why, referenceType: STOCK_EXCEPTION_REFERENCE, referenceId: row.id, auditIpAddress: ipAddress,
  });
  return result.movement;
}

/**
 * A write-off through the existing damage/loss path: the held units are released
 * and at once recorded as DAMAGE_LOSS at average cost, which the stock-loss report
 * and the books pick up like any other damage or loss. Admin only (DAMAGE_LOSS).
 */
async function writeOff(tx: Tx, row: { id: string; productId: string; branchId: string; warehouseId: string | null; heldQuantity: number }, userId: string, why: string, ipAddress?: string | null) {
  if (row.heldQuantity <= 0) return null;
  await release(tx, row, userId, why, ipAddress);
  const result = await BranchStockService.change(tx, {
    productId: row.productId, branchId: row.branchId, warehouseId: await activePlace(tx, row.warehouseId), userId, quantityChange: -row.heldQuantity, movementType: 'DAMAGE_LOSS',
    valuation: { kind: 'AVERAGE' }, requireOpened: true, reason: why, referenceType: STOCK_EXCEPTION_REFERENCE, referenceId: row.id, auditIpAddress: ipAddress,
  });
  return result.movement;
}

export class StockExceptionsService {
  /**
   * Report Missing or Not sellable for the selected branch. The units leave
   * sellable stock at once (EXCEPTION_HOLD), so nobody sells them twice; they
   * can never exceed what the branch holds, so stock never goes negative.
   */
  static async report(input: ReportStockExceptionInput, user: ExceptionUser, scope: BranchScope | undefined, context: { ipAddress?: string | null } = {}) {
    const branchId = BranchStockService.writeBranch(scope);
    if (!['MISSING', 'NOT_SELLABLE'].includes(input.kind)) throw new ValidationError('Choose Missing or Not sellable');
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 100_000) throw new ValidationError('Quantity must be a whole number from 1 to 100,000');
    const reason = reasonText(input.reason);
    const notes = optional(input.notes);
    const status = input.kind === 'MISSING' ? 'OPEN' : input.status ?? 'WAITING_REPAIR';
    if (input.kind === 'NOT_SELLABLE' && !(NOT_SELLABLE_OPEN as readonly string[]).includes(status)) throw new ValidationError('A new Not sellable entry is waiting for repair or sent to the supplier');
    const key = input.idempotencyKey?.trim() || null;
    try {
      return await runFinancialTransaction(async (tx) => {
        const role = await actorRole(tx, user.userId, branchId);
        assertReporter(role);
        if (key) {
          const previous = await tx.stockException.findUnique({ where: { idempotencyKey: key }, include });
          if (previous) {
            if (previous.reportedById !== user.userId || previous.productId !== input.productId || previous.kind !== input.kind || previous.quantity !== input.quantity || previous.branchId !== branchId || previous.warehouseId !== (input.warehouseId ?? null)) {
              throw new AppError('This request was already used for a different report', 409, 'IDEMPOTENCY_KEY_REUSED');
            }
            return serialize(previous, role === 'ADMIN', await lossesFor([previous.id], tx));
          }
        }
        const product = await tx.product.findUnique({ where: { id: input.productId }, select: { id: true, name: true, model: true, trackStock: true } });
        if (!product) throw new NotFoundError('Product not found');
        if (!product.trackStock) throw new ValidationError('Stock tracking is disabled for this product / تتبع المخزون غير مفعّل لهذا المنتج');
        if (input.warehouseId) await assertWarehouse(tx, input.warehouseId, branchId);
        const created = await tx.stockException.create({ data: {
          kind: input.kind, status, productId: product.id, branchId, warehouseId: input.warehouseId ?? null, quantity: input.quantity, heldQuantity: input.quantity,
          source: 'REPORT', reason, notes, idempotencyKey: key, reportedById: user.userId,
        } });
        const label = input.kind === 'MISSING' ? 'Missing – to check / مفقود للتدقيق' : 'Not sellable / غير قابل للبيع';
        await BranchStockService.change(tx, {
          productId: product.id, branchId, warehouseId: input.warehouseId, userId: user.userId, quantityChange: -input.quantity, movementType: 'EXCEPTION_HOLD',
          valuation: { kind: 'LOCATION' }, requireOpened: true, reason: `${label} #${shortId(created.id)}: ${reason}`, note: notes,
          referenceType: STOCK_EXCEPTION_REFERENCE, referenceId: created.id, auditIpAddress: user.pinConfirmed ? 'paired-phone' : context.ipAddress,
        });
        await tx.stockExceptionEvent.create({ data: { exceptionId: created.id, action: 'REPORTED', toStatus: status, note: reason, byId: user.userId } });
        const row = await tx.stockException.findUniqueOrThrow({ where: { id: created.id }, include });
        if (input.kind === 'MISSING') {
          await NotificationsService.notify(tx, await NotificationsService.adminIds(tx), {
            kind: 'STOCK_MISSING_REPORTED', title: `Missing: ${input.quantity} × ${product.name}`,
            body: `${row.branch.name} · reported by ${row.reportedBy.fullName}: ${reason}`, branchId,
            entityType: 'stock_exception', entityId: created.id, route: route(created.id), dedupeKey: `stock-exception:${created.id}:reported`,
          }, { except: user.userId });
        }
        return serialize(row, role === 'ADMIN', new Map());
      });
    } catch (error) {
      if (key && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // Two copies of one request raced: the first one won, answer with it.
        const previous = await prisma.stockException.findUnique({ where: { idempotencyKey: key }, include });
        if (previous && previous.reportedById === user.userId) return serialize(previous, user.role === 'ADMIN', await lossesFor([previous.id]));
      }
      throw error;
    }
  }

  /**
   * An import row with a negative quantity: sold in the old system but never
   * entered. The product starts at 0 sellable units and this entry records the
   * shortage. It holds no units (there were none to hold), so closing it moves
   * no stock and no money.
   */
  static async createFromImport(tx: Tx, input: { productId: string; branchId: string; quantity: number; userId: string; importId: string; fileName: string; rowNumber: number; externalCode: string }) {
    const created = await tx.stockException.create({ data: {
      kind: 'MISSING', status: 'OPEN', productId: input.productId, branchId: input.branchId, quantity: input.quantity, heldQuantity: 0,
      source: 'IMPORT', importId: input.importId, reportedById: input.userId,
      reason: `Negative quantity −${input.quantity} in import ${input.fileName}, row ${input.rowNumber} (${input.externalCode})`,
    } });
    await tx.stockExceptionEvent.create({ data: { exceptionId: created.id, action: 'REPORTED', toStatus: 'OPEN', note: 'Product CSV import', byId: input.userId } });
    return created;
  }

  /** Not sellable: waiting for repair ↔ sent to supplier, then back to stock or written off. */
  static async changeStatus(id: string, input: { status: NotSellableStatus; note?: string | null }, user: ExceptionUser, scope: BranchScope | undefined, context: { ipAddress?: string | null } = {}) {
    const note = optional(input.note);
    return runFinancialTransaction(async (tx) => {
      const row = await this.scoped(tx, id, user, scope);
      if (row.kind !== 'NOT_SELLABLE') throw new ValidationError('Only a Not sellable entry changes status; a Missing entry is closed by an admin');
      const role = await actorRole(tx, user.userId, row.branchId);
      // A repeat of the same move (a phone resend): nothing to do.
      if (row.status === input.status) return serialize(row, role === 'ADMIN', await lossesFor([row.id], tx));
      assertNotSellableMove(role, row.status, input.status);
      const ip = user.pinConfirmed ? 'paired-phone' : context.ipAddress;
      const why = `Not sellable #${shortId(row.id)}: ${STATUS_LABEL[input.status]}${note ? ` – ${note}` : ''}`;
      if (input.status === 'BACK_TO_STOCK') await release(tx, row, user.userId, why, ip);
      if (input.status === 'WRITTEN_OFF') {
        await requireCurrentAdmin(user.userId, { action: 'STOCK_EXCEPTION_WRITE_OFF', recordType: 'PRODUCT', recordId: row.productId, domainLabel: 'stock write-offs', ipAddress: ip }, tx);
        await writeOff(tx, row, user.userId, why, ip);
      }
      const closing = isClosedStatus(input.status);
      const moved = await tx.stockException.updateMany({ where: { id: row.id, status: row.status }, data: {
        status: input.status, ...(closing ? { heldQuantity: 0, closedAt: new Date(), closedById: user.userId, closeNote: note } : {}),
      } });
      if (moved.count !== 1) throw new AppError('This entry changed. Refresh and try again.', 409, 'STOCK_EXCEPTION_CHANGED');
      await tx.stockExceptionEvent.create({ data: { exceptionId: row.id, action: closing ? 'CLOSED' : 'STATUS', fromStatus: row.status, toStatus: input.status, note, byId: user.userId } });
      const after = await tx.stockException.findUniqueOrThrow({ where: { id: row.id }, include });
      await NotificationsService.notify(tx, [row.reportedById], {
        kind: 'STOCK_EXCEPTION_UPDATED', title: `Not sellable: ${after.product.name} – ${STATUS_LABEL[input.status]}`,
        body: `${row.quantity} unit${row.quantity === 1 ? '' : 's'} · ${after.branch.name}${note ? ` · ${note}` : ''}`, branchId: row.branchId,
        entityType: 'stock_exception', entityId: row.id, route: route(row.id), dedupeKey: `stock-exception:${row.id}:${input.status}`,
      }, { except: user.userId });
      return serialize(after, role === 'ADMIN', await lossesFor([row.id], tx));
    });
  }

  /**
   * An admin closes a Missing entry. Found: held units back to sellable stock.
   * Lost: written off through DAMAGE_LOSS. It was a sale: the held units are what
   * the late sale consumes, so `salesOrderId` names the sale the admin created
   * (same branch, a line for this product and quantity, stock not yet deducted);
   * the units are released and deducted for it by the sales order engine, in one
   * transaction, so nobody else can sell them in between.
   */
  static async closeMissing(id: string, input: { reason: MissingCloseReason; note?: string | null; salesOrderId?: string | null }, user: ExceptionUser, scope: BranchScope | undefined, context: { ipAddress?: string | null; requestId?: string } = {}) {
    const note = optional(input.note);
    return runFinancialTransaction(async (tx) => {
      const row = await this.scoped(tx, id, user, scope);
      if (row.kind !== 'MISSING') throw new ValidationError('Only a Missing entry is closed with found, sale or lost');
      const role = await actorRole(tx, user.userId, row.branchId);
      // A repeat of the same close (a phone resend): nothing to do.
      if (row.status === 'CLOSED' && row.closeReason === input.reason) return serialize(row, role === 'ADMIN', await lossesFor([row.id], tx));
      assertMissingClose(role, row.status, input.reason);
      const ip = user.pinConfirmed ? 'paired-phone' : context.ipAddress;
      await requireCurrentAdmin(user.userId, { action: 'STOCK_MISSING_CLOSE', recordType: 'PRODUCT', recordId: row.productId, domainLabel: 'closing Missing entries', ipAddress: ip }, tx);
      const why = `Missing #${shortId(row.id)} closed: ${CLOSE_REASON_LABEL[input.reason]}${note ? ` – ${note}` : ''}`;
      let salesOrderId: string | null = null;
      if (input.reason === 'FOUND') await release(tx, row, user.userId, why, ip);
      if (input.reason === 'LOST') await writeOff(tx, row, user.userId, why, ip);
      if (input.reason === 'SALE' && row.heldQuantity > 0) {
        if (!input.salesOrderId) throw new ValidationError('Create the late sale first, then choose it here');
        const order = await tx.salesOrder.findUnique({ where: { id: input.salesOrderId }, select: { id: true, branchId: true, items: { where: { productId: row.productId }, select: { id: true, quantity: true }, orderBy: { id: 'asc' } } } });
        if (!order || order.branchId !== row.branchId) throw new NotFoundError('Sales order not found in this branch');
        let itemId: string | null = null;
        for (const item of order.items) {
          if (item.quantity !== row.heldQuantity) continue;
          if (await SalesOrderInventoryRepository.findActiveFulfillmentForItem(item.id, tx)) continue;
          itemId = item.id; break;
        }
        if (!itemId) throw new ValidationError(`The sale needs a line of ${row.heldQuantity} × this product whose stock is not deducted yet`);
        await release(tx, row, user.userId, why, ip);
        // As the normal deduct route: a line deducted meanwhile is a conflict, not a database error.
        await deductStockInTransaction(tx, order.id, row.branchId, { itemIds: [itemId], note: `Late sale for Missing #${shortId(row.id)}`, places: row.warehouseId && await activePlace(tx, row.warehouseId) ? [{ itemId, warehouseId: row.warehouseId }] : undefined }, { userId: user.userId, role: 'ADMIN' }, { branchScope: { mode: 'single', branchIds: [row.branchId] }, ipAddress: context.ipAddress ?? undefined, requestId: context.requestId })
          .catch((error: unknown) => { throw deductConflict(error); });
        salesOrderId = order.id;
      }
      const moved = await tx.stockException.updateMany({ where: { id: row.id, status: 'OPEN' }, data: {
        status: 'CLOSED', closeReason: input.reason, closeNote: note, closedAt: new Date(), closedById: user.userId, heldQuantity: 0, salesOrderId,
      } });
      if (moved.count !== 1) throw new AppError('This entry changed. Refresh and try again.', 409, 'STOCK_EXCEPTION_CHANGED');
      await tx.stockExceptionEvent.create({ data: { exceptionId: row.id, action: 'CLOSED', fromStatus: 'OPEN', toStatus: 'CLOSED', note: [CLOSE_REASON_LABEL[input.reason], note].filter(Boolean).join(' – '), byId: user.userId } });
      const after = await tx.stockException.findUniqueOrThrow({ where: { id: row.id }, include });
      await NotificationsService.notify(tx, [row.reportedById], {
        kind: 'STOCK_EXCEPTION_UPDATED', title: `Missing closed: ${after.product.name} – ${CLOSE_REASON_LABEL[input.reason]}`,
        body: `${row.quantity} unit${row.quantity === 1 ? '' : 's'} · ${after.branch.name}${note ? ` · ${note}` : ''}`, branchId: row.branchId,
        entityType: 'stock_exception', entityId: row.id, route: route(row.id), dedupeKey: `stock-exception:${row.id}:closed`,
      }, { except: user.userId });
      return serialize(after, true, await lossesFor([row.id], tx));
    });
  }

  static async list(input: StockExceptionListInput, user: ExceptionUser, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const branchIds = input.branchId ? policy.branchIds.filter((id) => id === input.branchId) : policy.branchIds;
    const status = input.status ?? 'open';
    const page = Math.max(1, input.page ?? 1), pageSize = Math.min(100, Math.max(1, input.pageSize ?? 25));
    const now = new Date();
    const where: Prisma.StockExceptionWhereInput = {
      branchId: { in: branchIds },
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.productId ? { productId: input.productId } : {}),
      ...(status === 'open' ? { closedAt: null } : status === 'closed' ? { closedAt: { not: null } } : status === 'all' ? {} : { status }),
      ...(input.olderThanDays ? { reportedAt: { lte: new Date(now.getTime() - input.olderThanDays * DAY_MS) } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.stockException.findMany({ where, include, orderBy: [{ reportedAt: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
      prisma.stockException.count({ where }),
    ]);
    const losses = policy.admin ? await lossesFor(rows.map((row) => row.id)) : new Map();
    return { items: rows.map((row) => serialize(row, policy.admin, losses, now)), page, pageSize, total };
  }

  static async get(id: string, user: ExceptionUser, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const row = await prisma.stockException.findFirst({ where: { id, branchId: { in: policy.branchIds } }, include: { ...include, events: { orderBy: { at: 'asc' }, include: { by: { select: { fullName: true } } } } } });
    if (!row) throw new NotFoundError('Stock exception not found');
    const view = serialize(row, policy.admin, policy.admin ? await lossesFor([row.id]) : new Map());
    return { ...view, events: row.events.map((event) => ({ id: event.id, action: event.action, fromStatus: event.fromStatus, toStatus: event.toStatus,
      toStatusLabel: STATUS_LABEL[event.toStatus] ?? event.toStatus, note: event.note, byName: event.by.fullName, at: event.at.toISOString() })) };
  }

  /**
   * Sales the admin may pick for "it was a sale": in the entry's branch, not
   * cancelled, with a line of exactly the held quantity of this product whose
   * stock is not deducted yet. Newest first.
   */
  static async saleCandidates(id: string, user: ExceptionUser, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    if (!policy.admin) throw new AppError('Only an admin closes a Missing entry', 403, 'FORBIDDEN');
    const row = await prisma.stockException.findFirst({ where: { id, branchId: { in: policy.branchIds } } });
    if (!row) throw new NotFoundError('Stock exception not found');
    if (row.kind !== 'MISSING' || row.closedAt || row.heldQuantity === 0) return [];
    const orders = await prisma.salesOrder.findMany({
      where: { branchId: row.branchId, fulfillmentStatus: { in: ['CONFIRMED', 'PREPARING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED'] },
        items: { some: { productId: row.productId, quantity: row.heldQuantity, stockFulfillments: { none: { status: 'ACTIVE' } } } } },
      select: { id: true, orderNumber: true, orderDate: true, totalAmount: true, currency: true, customer: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }], take: 10,
    });
    return orders.map((order) => ({ id: order.id, orderNumber: order.orderNumber, orderDate: order.orderDate.toISOString().slice(0, 10),
      total: order.totalAmount.toFixed(2), currency: order.currency, customerName: order.customer?.name ?? null }));
  }

  /** The dashboard tile: open Missing entries and how many are past seven days. */
  static async summary(user: ExceptionUser, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const where = { branchId: { in: policy.branchIds }, closedAt: null };
    const cutoff = new Date(Date.now() - MISSING_OVERDUE_DAYS * DAY_MS);
    const [missing, overdue, oldest, notSellable] = await Promise.all([
      prisma.stockException.aggregate({ where: { ...where, kind: 'MISSING' }, _count: { _all: true }, _sum: { quantity: true, heldQuantity: true } }),
      prisma.stockException.count({ where: { ...where, kind: 'MISSING', reportedAt: { lt: cutoff } } }),
      prisma.stockException.findFirst({ where: { ...where, kind: 'MISSING' }, orderBy: { reportedAt: 'asc' }, select: { reportedAt: true } }),
      prisma.stockException.aggregate({ where: { ...where, kind: 'NOT_SELLABLE' }, _count: { _all: true }, _sum: { quantity: true, heldQuantity: true } }),
    ]);
    return {
      heldUnits: (missing._sum.heldQuantity ?? 0) + (notSellable._sum.heldQuantity ?? 0),
      openMissing: missing._count._all, openMissingUnits: missing._sum.quantity ?? 0, overdueMissing: overdue,
      oldestMissingAt: oldest?.reportedAt.toISOString() ?? null, overdueDays: MISSING_OVERDUE_DAYS,
      openNotSellable: notSellable._count._all, openNotSellableUnits: notSellable._sum.quantity ?? 0,
    };
  }

  /** Units each branch holds aside for one product (the product stock panel). */
  static async heldForProduct(productId: string, user: ExceptionUser, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const rows = await prisma.stockException.groupBy({ by: ['branchId', 'kind'], where: { productId, branchId: { in: policy.branchIds }, closedAt: null }, _sum: { quantity: true, heldQuantity: true }, _count: { _all: true } });
    return rows.map((row) => ({ branchId: row.branchId, kind: row.kind, quantity: row._sum.quantity ?? 0, heldQuantity: row._sum.heldQuantity ?? 0, entries: row._count._all }));
  }

  private static async scoped(tx: Tx, id: string, user: ExceptionUser, scope: BranchScope | undefined) {
    const branchId = BranchStockService.writeBranch(scope);
    const row = await tx.stockException.findUnique({ where: { id }, include });
    // The change is made from the entry's own branch (X-Branch-Scope), like every stock write.
    if (!row || row.branchId !== branchId) throw new NotFoundError('Stock exception not found in this branch');
    await BranchStockService.assertAccess(tx, user.userId, row.branchId, true);
    return row;
  }
}
