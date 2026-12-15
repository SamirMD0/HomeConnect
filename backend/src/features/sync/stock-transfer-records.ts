import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import type { BranchScope } from '../branches/branch-scope';

/** A phone keeps received and cancelled transfers for this many days; drafts and sent ones always. */
export const STOCK_TRANSFER_DAYS = 90;
export const stockTransferCutoff = (now = new Date()) => new Date(now.getTime() - STOCK_TRANSFER_DAYS * 86400000);
export const OPEN_TRANSFER_STATUSES = ['DRAFT', 'SENT'];

/** Closed transfers whose receiving or cancelling time falls in [from, to). */
export function transfersClosedBetween(from: Date, to?: Date): Prisma.StockTransferWhereInput {
  const range = to ? { gte: from, lt: to } : { gte: from };
  return { OR: [{ status: 'RECEIVED', receivedAt: range }, { status: 'CANCELLED', cancelledAt: range }] };
}

/** Which transfers a snapshot copies: every open one, and those closed since the cutoff. */
export const stockTransferSnapshotWhere = (now = new Date()): Prisma.StockTransferWhereInput => ({ OR: [
  { status: { in: OPEN_TRANSFER_STATUSES } },
  transfersClosedBetween(stockTransferCutoff(now)),
] });

const person = { select: { fullName: true } };
const branch = { select: { id: true, name: true } };

/**
 * A transfer for one of its two branches: what the PC's transfer list shows every
 * role of that branch (GET /inventory/transfers), with the line ids a receipt
 * needs and the codes a phone scans. No cost or movement field is selected.
 */
export async function loadStockTransfer(id: string, side: 'from' | 'to', scope: BranchScope, now = new Date()) {
  const owned = side === 'from' ? { fromBranchId: { in: scope.branchIds } } : { toBranchId: { in: scope.branchIds } };
  const transfer = await prisma.stockTransfer.findFirst({ where: { id, ...owned }, select: {
    id: true, number: true, status: true, fromBranch: branch, toBranch: branch, notes: true, shortReason: true, cancelReason: true,
    createdAt: true, createdBy: person, sentAt: true, sentBy: person, receivedAt: true, receivedBy: person, cancelledAt: true, cancelledBy: person,
    items: { orderBy: { productId: 'asc' }, select: { id: true, productId: true, quantity: true, receivedQuantity: true, shortQuantity: true,
      product: { select: { name: true, model: true, sku: true, barcode: true } } } },
  } });
  if (!transfer) return null;
  const closedAt = transfer.status === 'RECEIVED' ? transfer.receivedAt : transfer.status === 'CANCELLED' ? transfer.cancelledAt : null;
  if (closedAt && closedAt < stockTransferCutoff(now)) return null;
  return {
    id: transfer.id, branchId: (side === 'from' ? transfer.fromBranch : transfer.toBranch).id,
    number: transfer.number, status: transfer.status, fromBranch: transfer.fromBranch, toBranch: transfer.toBranch,
    lines: transfer.items.map(({ product, ...line }) => ({ ...line, name: product.name, model: product.model, sku: product.sku, barcode: product.barcode })),
    notes: transfer.notes, shortReason: transfer.shortReason, cancelReason: transfer.cancelReason,
    createdAt: transfer.createdAt.toISOString(), createdByName: transfer.createdBy.fullName,
    sentAt: transfer.sentAt?.toISOString() ?? null, sentByName: transfer.sentBy?.fullName ?? null,
    receivedAt: transfer.receivedAt?.toISOString() ?? null, receivedByName: transfer.receivedBy?.fullName ?? null,
    cancelledAt: transfer.cancelledAt?.toISOString() ?? null, cancelledByName: transfer.cancelledBy?.fullName ?? null,
  };
}
export type StockTransferSyncData = NonNullable<Awaited<ReturnType<typeof loadStockTransfer>>>;
