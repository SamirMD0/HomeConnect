import { Prisma, SalesReturnRequestStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import type { BranchScope } from '../branches/branch-scope';
import { assertRecordInScope } from '../branches/parent-branch';
import { prismaDateToBusinessDate } from '../financial/domain/business-date';
import { moneyToApiString } from '../financial/domain/money';
import { approvalReasonWords } from '../sales/returns/return-policy';

/** A phone keeps posted returns and decided requests for this many days; a request still waiting is kept for ever. */
export const SALES_RETURN_DAYS = 90;
export const salesReturnCutoff = (now = new Date()) => new Date(now.getTime() - SALES_RETURN_DAYS * 86400000);

/** Returns a snapshot copies: posted in the last 90 days, or an accountant's return still waiting for an admin's review. */
export const salesReturnSnapshotWhere = (now = new Date()): Prisma.SalesReturnWhereInput => ({ OR: [
  { processedAt: { gte: salesReturnCutoff(now) } },
  { reviewStatus: 'PENDING_REVIEW', reversesReturnId: null },
] });

/** Requests a snapshot copies: every one still waiting, and those decided in the last 90 days. */
export const returnRequestSnapshotWhere = (now = new Date()): Prisma.SalesReturnRequestWhereInput => ({ OR: [
  { status: SalesReturnRequestStatus.PENDING },
  { decidedAt: { gte: salesReturnCutoff(now) } },
] });

/** Returns whose posting time falls in [from, to), and that wait for nothing: the daily sweep's page. */
export const returnsExpiredBetween = (from: Date, to: Date): Prisma.SalesReturnWhereInput => ({
  processedAt: { gte: from, lt: to }, NOT: { reviewStatus: 'PENDING_REVIEW', reversesReturnId: null },
});
/** Requests decided in [from, to). */
export const requestsExpiredBetween = (from: Date, to: Date): Prisma.SalesReturnRequestWhereInput => ({
  status: { not: SalesReturnRequestStatus.PENDING }, decidedAt: { gte: from, lt: to },
});

/**
 * A posted return as the PC's return document shows it to every role of the
 * branch (GET /sales-returns/:id), trimmed for the phone. No cost field is
 * selected: unit cost, cost and damaged loss never leave the shop PC.
 */
export async function loadSalesReturn(id: string, scope: BranchScope, now = new Date()) {
  await assertRecordInScope('salesReturn', id, scope);
  const row = await prisma.salesReturn.findUnique({ where: { id }, select: {
    id: true, branchId: true, returnNumber: true, returnDate: true, processedAt: true, reason: true, currency: true,
    totalIncVat: true, refundMethod: true, refundableAmount: true, receivableReliefAmount: true, deliveryReturned: true,
    processedByName: true, processedByRole: true, reviewStatus: true, reviewedByName: true, reviewedAt: true,
    windowOverride: true, windowOverrideReason: true, reversesReturnId: true,
    salesOrder: { select: { id: true, orderNumber: true } },
    customer: { select: { id: true, name: true, phone: true } },
    reversal: { select: { id: true, returnNumber: true } },
    reversesReturn: { select: { id: true, returnNumber: true } },
    cashRefund: { select: { amount: true, currency: true } },
    customerCredit: { select: { issuedAmount: true, currency: true } },
    items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: {
      id: true, salesOrderItemId: true, productId: true, quantity: true, soldQuantitySnapshot: true, stockDisposition: true,
      conditionNote: true, totalIncVat: true, productNameSnapshot: true, productModelSnapshot: true, skuSnapshot: true,
      product: { select: { name: true, model: true, barcode: true } },
    } },
  } });
  if (!row) return null;
  const waiting = row.reviewStatus === 'PENDING_REVIEW' && !row.reversesReturnId;
  if (!waiting && row.processedAt < salesReturnCutoff(now)) return null;
  const money = (value: Prisma.Decimal, currency = row.currency) => moneyToApiString(value, currency);
  return {
    id: row.id, branchId: row.branchId, returnNumber: row.returnNumber,
    // Posted, reversed by a later mirror return, or itself that mirror.
    status: row.reversesReturnId ? 'REVERSAL' as const : row.reversal ? 'REVERSED' as const : 'POSTED' as const,
    salesOrder: row.salesOrder, customer: row.customer,
    returnDate: prismaDateToBusinessDate(row.returnDate), processedAt: row.processedAt.toISOString(),
    processedByName: row.processedByName, processedByRole: row.processedByRole,
    reason: row.reason, currency: row.currency, totalIncVat: money(row.totalIncVat),
    refundMethod: row.refundMethod, refundableAmount: money(row.refundableAmount), receivableReliefAmount: money(row.receivableReliefAmount),
    cashRefund: row.cashRefund ? { amount: money(row.cashRefund.amount, row.cashRefund.currency), currency: row.cashRefund.currency } : null,
    storeCredit: row.customerCredit ? { amount: money(row.customerCredit.issuedAmount, row.customerCredit.currency), currency: row.customerCredit.currency } : null,
    deliveryReturned: row.deliveryReturned,
    reviewStatus: row.reviewStatus, reviewedByName: row.reviewedByName, reviewedAt: row.reviewedAt?.toISOString() ?? null,
    windowOverride: row.windowOverride, windowOverrideReason: row.windowOverrideReason,
    reversal: row.reversal, reversesReturn: row.reversesReturn,
    lines: row.items.map((item) => ({
      id: item.id, salesOrderItemId: item.salesOrderItemId, productId: item.productId,
      name: item.product?.name ?? item.productNameSnapshot, model: item.product?.model ?? item.productModelSnapshot,
      barcode: item.product?.barcode ?? null, sku: item.skuSnapshot,
      quantity: item.quantity, soldQuantity: item.soldQuantitySnapshot,
      stockDisposition: item.stockDisposition, conditionNote: item.conditionNote, totalIncVat: money(item.totalIncVat),
    })),
  };
}
export type SalesReturnSyncData = NonNullable<Awaited<ReturnType<typeof loadSalesReturn>>>;

/**
 * A return request as the PC lists it (GET /sales-returns/requests): admins see
 * every request, staff only their own, so the owner-scoped copy goes to its
 * requester and the all-requests copy to administrators. Carries the PC's own
 * words for why it needs an admin.
 */
export async function loadReturnRequest(id: string, scope: BranchScope, now = new Date()) {
  const row = await prisma.salesReturnRequest.findUnique({ where: { id }, select: {
    id: true, status: true, lineSummary: true, approvalReasons: true, reason: true, currency: true, totalIncVat: true, payload: true,
    requestedById: true, requestedByName: true, requestedByRole: true, requestedAt: true,
    decidedByName: true, decidedAt: true, decisionReason: true,
    salesOrder: { select: { id: true, orderNumber: true, branchId: true, orderDate: true, deliveredAt: true,
      customer: { select: { id: true, name: true, phone: true } } } },
    salesReturn: { select: { id: true, returnNumber: true } },
  } });
  if (!row) return null;
  if (!scope.branchIds.includes(row.salesOrder.branchId)) return null;
  if (row.status !== SalesReturnRequestStatus.PENDING && (!row.decidedAt || row.decidedAt < salesReturnCutoff(now))) return null;
  const payload = row.payload as { refundMethod?: string; items?: { salesOrderItemId: string; quantity: number; warehouseId?: string }[] };
  return {
    id: row.id, branchId: row.salesOrder.branchId, requestedById: row.requestedById, status: row.status,
    salesOrder: { id: row.salesOrder.id, orderNumber: row.salesOrder.orderNumber },
    customer: row.salesOrder.customer,
    // The warehouse asked for, by position as the PC's own list does; the phone names it from its warehouse records.
    lines: (row.lineSummary as Prisma.JsonObject[]).map((line, position) => {
      const warehouseId = payload.items?.[position]?.warehouseId;
      return warehouseId ? { ...line, warehouseId } : line;
    }), refundMethod: payload.refundMethod ?? null, reason: row.reason,
    approvalReasons: row.approvalReasons, approvalMessages: row.approvalReasons.map(approvalReasonWords),
    // Past the return window an admin has to allow the late return to approve it.
    windowExpired: row.approvalReasons.includes('WINDOW_EXPIRED'),
    currency: row.currency, totalIncVat: moneyToApiString(row.totalIncVat, row.currency),
    requestedByName: row.requestedByName, requestedByRole: row.requestedByRole, requestedAt: row.requestedAt.toISOString(),
    decidedByName: row.decidedByName, decidedAt: row.decidedAt?.toISOString() ?? null, decisionReason: row.decisionReason,
    salesReturn: row.salesReturn,
  };
}
export type ReturnRequestSyncData = NonNullable<Awaited<ReturnType<typeof loadReturnRequest>>>;

/** The branch of a request is its sale's. */
export const returnRequestBranch = async (id: string) =>
  (await prisma.salesReturnRequest.findUnique({ where: { id }, select: { salesOrder: { select: { branchId: true } } } }))?.salesOrder.branchId ?? null;
