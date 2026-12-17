import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import type { BranchScope } from '../branches/branch-scope';
import { ageDays, CLOSE_REASON_LABEL, isOverdue, KIND_LABEL, STATUS_LABEL, type MissingCloseReason, type StockExceptionKind } from '../inventory/stock-exceptions/stock-exception-rules';

/** A phone keeps closed stock exceptions for this many days; open ones always. */
export const STOCK_EXCEPTION_DAYS = 90;
export const stockExceptionCutoff = (now = new Date()) => new Date(now.getTime() - STOCK_EXCEPTION_DAYS * 86400000);

/** Which entries a snapshot copies: every open one, and those closed since the cutoff. */
export const stockExceptionSnapshotWhere = (now = new Date()): Prisma.StockExceptionWhereInput => ({ OR: [
  { closedAt: null }, { closedAt: { gte: stockExceptionCutoff(now) } },
] });

/**
 * One stock exception for its branch's phones (M9): an ordinary branch record,
 * for every role of that branch. No cost or value field is selected (staff never
 * see cost); the history rides along so the phone can show who did what.
 */
export async function loadStockException(id: string, scope: BranchScope, now = new Date()) {
  const row = await prisma.stockException.findFirst({ where: { id, branchId: { in: scope.branchIds } }, select: {
    id: true, kind: true, status: true, branchId: true, quantity: true, heldQuantity: true, source: true, reason: true, notes: true,
    reportedAt: true, reportedById: true, reportedBy: { select: { fullName: true } },
    closeReason: true, closeNote: true, closedAt: true, closedBy: { select: { fullName: true } },
    salesOrder: { select: { orderNumber: true } }, branch: { select: { name: true } },
    product: { select: { id: true, name: true, model: true, sku: true, barcode: true } },
    events: { orderBy: { at: 'asc' }, take: 20, select: { id: true, action: true, toStatus: true, note: true, at: true, by: { select: { fullName: true } } } },
  } });
  if (!row) return null;
  if (row.closedAt && row.closedAt < stockExceptionCutoff(now)) return null;
  return {
    id: row.id, branchId: row.branchId, branchName: row.branch.name,
    kind: row.kind, kindLabel: KIND_LABEL[row.kind as StockExceptionKind] ?? row.kind,
    status: row.status, statusLabel: STATUS_LABEL[row.status] ?? row.status, open: row.closedAt === null,
    productId: row.product.id, name: row.product.name, model: row.product.model, sku: row.product.sku, barcode: row.product.barcode,
    quantity: row.quantity, heldQuantity: row.heldQuantity, source: row.source, reason: row.reason, notes: row.notes,
    reportedAt: row.reportedAt.toISOString(), reportedById: row.reportedById, reportedByName: row.reportedBy.fullName,
    closeReason: row.closeReason, closeReasonLabel: row.closeReason ? CLOSE_REASON_LABEL[row.closeReason as MissingCloseReason] : null,
    closeNote: row.closeNote, closedAt: row.closedAt?.toISOString() ?? null, closedByName: row.closedBy?.fullName ?? null,
    salesOrderNumber: row.salesOrder?.orderNumber ?? null,
    ageDays: ageDays(row.reportedAt, now), overdue: isOverdue(row, now),
    events: row.events.map((event) => ({ id: event.id, action: event.action, status: event.toStatus, statusLabel: STATUS_LABEL[event.toStatus] ?? event.toStatus,
      note: event.note, byName: event.by.fullName, at: event.at.toISOString() })),
  };
}
export type StockExceptionSyncData = NonNullable<Awaited<ReturnType<typeof loadStockException>>>;
