import { treasuryWriteBranch } from '../../treasury/treasury-policy';
import {
  Prisma,
  Role,
  SalesReturnRefundMethod,
  SalesReturnRequestStatus,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { requireCurrentAdmin, requireCurrentStaff, verifyAdminPassword } from '../../../lib/admin-verification';
import { AuthorizationError, NotFoundError, ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { assertInScope, scopeWhere, writeBranch, type BranchScope } from '../../branches/branch-scope';
import { assertRecordInScope } from '../../branches/parent-branch';
import { businessDateToPrisma, prismaDateToBusinessDate } from '../../financial/domain/business-date';
import { moneyToApiString } from '../../financial/domain/money';
import { assertIdempotentReplay, normalizeIdempotencyKey } from '../../financial/infrastructure/idempotency';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { activePlace, assertWarehouse } from '../../inventory/warehouses/warehouse-places';
import { assertSalesAdmin } from '../authorization/sales-policy';
import { SalesConflictError } from '../domain/sales-errors';
import type { SalesMutationUser, SalesRequestContext } from '../domain/sales-types';
import { returnSalesOrderSchema, type ReturnSalesOrderInput } from '../sales-orders/sales-orders.validator';
import { refreshReturnAlerts } from './sales-return-counts';
import { NotificationsService } from '../../notifications/notifications.service';
import { returnApprovalReasons } from './return-policy';
import { SalesReturnsRepository } from './sales-returns.repository';
import {
  isIdempotencyCollision,
  postReturn,
  prepareReturn,
  returnFingerprint,
  SalesReturnsService,
  serializeSalesReturn,
  type PreparedReturn,
} from './sales-returns.service';

const requestInclude = {
  salesOrder: { select: { id: true, orderNumber: true, branchId: true, customer: { select: { id: true, name: true, phone: true } } } },
  salesReturn: { select: { id: true, returnNumber: true } },
} satisfies Prisma.SalesReturnRequestInclude;
type RequestRecord = Prisma.SalesReturnRequestGetPayload<{ include: typeof requestInclude }>;

export type SubmittedReturn =
  | { outcome: 'POSTED'; salesReturn: ReturnType<typeof serializeSalesReturn> }
  | { outcome: 'REQUESTED'; request: ReturnType<typeof serializeRequest> };

export class SalesReturnRequestsService {
  /**
   * The only way in for a return. An admin posts. An accountant posts within
   * the policy; anything else, and every employee return, becomes a request
   * that changes nothing until an admin approves it.
   */
  static async submit(
    salesOrderId: string,
    input: ReturnSalesOrderInput,
    user: SalesMutationUser,
    context: SalesRequestContext,
    scope: BranchScope,
    /** The paired phone was unlocked with its PIN: the PC's own sync worker signs this, never a login. */
    options: { pinConfirmed?: boolean } = {}
  ): Promise<SubmittedReturn> {
    if (user.role === Role.ADMIN) {
      return { outcome: 'POSTED', salesReturn: await SalesReturnsService.create(salesOrderId, input, user, context, scope) };
    }
    if (user.role !== Role.ACCOUNTANT && user.role !== Role.EMPLOYEE) {
      throw new AuthorizationError('You do not have permission to return a sale');
    }
    if (input.overrideReturnWindow) throw new AuthorizationError('Only an admin may override the return window');
    if (input.refundMethod === 'CASH_OUT') treasuryWriteBranch(scope);
    else writeBranch(scope);
    const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
    if (!idempotencyKey) throw new ValidationError('Idempotency key is required');
    const fingerprint = returnFingerprint(salesOrderId, input);

    const replay = async (tx: Prisma.TransactionClient): Promise<SubmittedReturn | null> => {
      const posted = await SalesReturnsRepository.findByIdempotencyKey(idempotencyKey, tx);
      if (posted) {
        await assertRecordInScope('salesReturn', posted.id, scope, tx);
        assertIdempotentReplay({ existingFingerprint: posted.requestFingerprint, incomingFingerprint: fingerprint });
        return { outcome: 'POSTED', salesReturn: serializeSalesReturn(posted) };
      }
      const request = await tx.salesReturnRequest.findUnique({ where: { idempotencyKey }, include: requestInclude });
      if (!request) return null;
      assertInScope(request.salesOrder.branchId, scope, 'Return request not found');
      assertIdempotentReplay({ existingFingerprint: request.requestFingerprint, incomingFingerprint: fingerprint });
      return { outcome: 'REQUESTED', request: serializeRequest(request) };
    };

    const password = input.accountPassword;
    if (!password && !options.pinConfirmed) throw new ValidationError('Account password is required');

    try {
      return await refreshAfter(runFinancialTransaction(async (tx): Promise<SubmittedReturn> => {
        // Re-read the role: the token may be older than a role change.
        const confirmation = {
          action: 'SUBMIT_SALES_RETURN', recordType: 'SALES_ORDER', recordId: salesOrderId,
          ipAddress: options.pinConfirmed ? 'paired-phone' : context.ipAddress, domainLabel: 'sales order returns',
          allowedRoles: [Role.ACCOUNTANT, Role.EMPLOYEE],
        };
        // A paired phone unlocked with its PIN stands in for the typed password, as on its stock changes.
        // The account is still read again: a deactivated or promoted user is refused.
        if (password) await verifyAdminPassword(user.userId, password, confirmation, tx);
        else await requireCurrentStaff(user.userId, confirmation, tx);
        const previous = await replay(tx);
        if (previous) return previous;

        const prepared = await prepareReturn(salesOrderId, input, user, scope, { enforceWindow: false }, tx);
        // Checked now, not first when an admin approves: a request must name a place that exists in its branch.
        for (const line of prepared.preparedLines) {
          if (line.warehouseId) await assertWarehouse(tx, line.warehouseId, writeBranch(scope));
        }
        const reasons = await approvalReasons(prepared, user.userId, tx);
        if (!reasons.length) {
          return { outcome: 'POSTED', salesReturn: await postReturn(prepared, input, user, context, { idempotencyKey, fingerprint }, tx) };
        }
        if (await tx.salesReturnRequest.findFirst({ where: { salesOrderId, status: SalesReturnRequestStatus.PENDING }, select: { id: true } })) {
          throw pendingExists();
        }
        const request = await tx.salesReturnRequest.create({
          data: {
            salesOrderId,
            payload: {
              items: input.items.map((item) => ({ salesOrderItemId: item.salesOrderItemId, quantity: item.quantity, stockDisposition: item.stockDisposition, conditionNote: item.conditionNote ?? null, ...(item.warehouseId ? { warehouseId: item.warehouseId } : {}) })),
              returnDeliveryFee: input.returnDeliveryFee,
              refundMethod: input.refundMethod,
              reason: input.reason,
            },
            lineSummary: prepared.preparedLines.map((line) => ({
              productName: line.item.productNameSnapshot, quantity: line.quantity,
              stockDisposition: line.disposition, conditionNote: line.conditionNote,
            })),
            approvalReasons: reasons,
            reason: input.reason,
            currency: prepared.order.currency,
            totalIncVat: prepared.totalIncVat,
            baseTotalIncVat: prepared.baseTotalIncVat,
            idempotencyKey,
            requestFingerprint: fingerprint,
            requestedById: user.userId,
            requestedByName: prepared.actor.fullName,
            requestedByRole: prepared.actor.role,
          },
          include: requestInclude,
        });
        return { outcome: 'REQUESTED', request: serializeRequest(request) };
      }));
    } catch (error) {
      if (isIdempotencyCollision(error)) {
        const previous = await runFinancialTransaction(replay);
        if (previous) return previous;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw pendingExists();
      throw error;
    }
  }

  /** Admins see every request in scope; staff see their own. */
  static async list(status: SalesReturnRequestStatus | undefined, user: SalesMutationUser, scope: BranchScope) {
    const rows = await prisma.salesReturnRequest.findMany({
      where: {
        salesOrder: scopeWhere(scope),
        ...(status ? { status } : {}),
        ...(user.role === Role.ADMIN ? {} : { requestedById: user.userId }),
      },
      include: requestInclude,
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    // The place is read from the request as it was sent; its name and whether it still takes goods, as they are now.
    const chosen = rows.map((row) => ((row.payload as { items?: Array<{ warehouseId?: string }> }).items ?? []).map((item) => item.warehouseId));
    const ids = [...new Set(chosen.flat().filter((id) => id !== undefined))];
    const warehouses = new Map(ids.length
      ? (await prisma.warehouse.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, isActive: true } })).map((row) => [row.id, { name: row.name, isActive: row.isActive }])
      : []);
    return rows.map((row, index) => ({
      ...serializeRequest(row),
      lines: (row.lineSummary as Prisma.JsonObject[]).map((line, position) => {
        const warehouse = warehouses.get(chosen[index]![position] ?? '');
        return warehouse ? { ...line, warehouse } : line;
      }),
    }));
  }

  static async approve(
    id: string,
    input: { reason?: string; overrideReturnWindow?: boolean; windowOverrideReason?: string; refundMethod?: SalesReturnRefundMethod; treasuryBoxId?: string },
    user: SalesMutationUser,
    context: SalesRequestContext,
    scope: BranchScope
  ) {
    assertSalesAdmin(user);
    writeBranch(scope);
    return refreshAfter(runFinancialTransaction(async (tx) => {
      const request = await requirePending(id, scope, tx);
      await verify(user, 'APPROVE_SALES_RETURN_REQUEST', id, context, tx);
      const idempotencyKey = `return-request:${id}`;
      const returnInput = returnSalesOrderSchema.parse({
        ...(request.payload as Prisma.JsonObject),
        ...(input.refundMethod ? { refundMethod: input.refundMethod } : {}),
        ...(input.treasuryBoxId ? { treasuryBoxId: input.treasuryBoxId } : {}),
        idempotencyKey,
        overrideReturnWindow: input.overrideReturnWindow ?? Boolean(input.windowOverrideReason),
        windowOverrideReason: input.windowOverrideReason ?? null,
      });
      // The request may have waited: a warehouse switched off meanwhile must not block the approval.
      for (const item of returnInput.items) item.warehouseId = await activePlace(tx, item.warehouseId ?? null);
      const prepared = await prepareReturn(request.salesOrderId, returnInput, user, scope, { enforceWindow: true }, tx);
      const salesReturn = await postReturn(prepared, returnInput, user, context, {
        idempotencyKey, fingerprint: returnFingerprint(request.salesOrderId, returnInput),
      }, tx);
      await decide(id, SalesReturnRequestStatus.APPROVED, input.reason ?? null, prepared.actor.fullName, user.userId, salesReturn.id, tx);
      return { request: await reload(id, tx), salesReturn };
    }));
  }

  static async reject(
    id: string,
    input: { reason: string },
    user: SalesMutationUser,
    context: SalesRequestContext,
    scope: BranchScope
  ) {
    assertSalesAdmin(user);
    writeBranch(scope);
    return refreshAfter(runFinancialTransaction(async (tx) => {
      await requirePending(id, scope, tx);
      await verify(user, 'REJECT_SALES_RETURN_REQUEST', id, context, tx);
      const actor = await SalesReturnsRepository.findActor(user.userId, tx);
      if (!actor) throw new NotFoundError('User not found');
      await decide(id, SalesReturnRequestStatus.REJECTED, input.reason, actor.fullName, user.userId, null, tx);
      return reload(id, tx);
    }));
  }
}

/** Runs once the transaction has committed. */
async function refreshAfter<T>(work: Promise<T>): Promise<T> {
  const result = await work;
  refreshReturnAlerts();
  return result;
}

async function approvalReasons(prepared: PreparedReturn, userId: string, tx: Prisma.TransactionClient) {
  const postedToday = await tx.salesReturn.aggregate({
    where: { processedById: userId, processedByRole: Role.ACCOUNTANT, returnDate: businessDateToPrisma(prepared.returnDate) },
    _sum: { baseTotalIncVat: true },
  });
  return returnApprovalReasons({
    role: prepared.actor.role,
    returnDate: prepared.returnDate,
    deliveredOn: prepared.order.deliveredAt ? prismaDateToBusinessDate(prepared.order.deliveredAt) : null,
    windowExpired: prepared.expired,
    dispositions: prepared.preparedLines.map((line) => line.disposition),
    baseTotal: prepared.baseTotalIncVat,
    basePostedToday: postedToday._sum.baseTotalIncVat ?? new Decimal(0),
    returnLimit: prepared.settings.accountantReturnMaxUsd,
    dailyLimit: prepared.settings.accountantDailyReturnMaxUsd,
  });
}

async function requirePending(id: string, scope: BranchScope, tx: Prisma.TransactionClient) {
  const request = await tx.salesReturnRequest.findUnique({ where: { id }, include: requestInclude });
  if (!request) throw new NotFoundError('Return request not found');
  assertInScope(request.salesOrder.branchId, scope, 'Return request not found');
  if (request.status !== SalesReturnRequestStatus.PENDING) throw new SalesConflictError('This return request was already decided');
  return request;
}

async function decide(
  id: string, status: SalesReturnRequestStatus, reason: string | null, name: string, userId: string,
  salesReturnId: string | null, tx: Prisma.TransactionClient
) {
  const changed = await tx.salesReturnRequest.updateMany({
    where: { id, status: SalesReturnRequestStatus.PENDING },
    data: { status, decisionReason: reason, decidedById: userId, decidedByName: name, decidedAt: new Date(), salesReturnId },
  });
  if (changed.count !== 1) throw new SalesConflictError('This return request was already decided');
  // The requester hears the answer (on the desktop bell and on their phone).
  const request = await tx.salesReturnRequest.findUniqueOrThrow({ where: { id }, select: { requestedById: true, salesOrderId: true,
    salesOrder: { select: { orderNumber: true, branchId: true } } } });
  const approved = status === SalesReturnRequestStatus.APPROVED;
  await NotificationsService.notify(tx, [request.requestedById], {
    kind: approved ? 'RETURN_APPROVED' : 'RETURN_REJECTED',
    title: `Return for ${request.salesOrder.orderNumber} ${approved ? 'approved' : 'rejected'}`,
    body: reason ? `${name}: ${reason}` : `By ${name}`, branchId: request.salesOrder.branchId,
    entityType: 'sales_return_request', entityId: id, route: `/sales-orders/${request.salesOrderId}`, dedupeKey: `return-request:${id}:decided`,
  }, { except: userId });
}

function verify(user: SalesMutationUser, action: string, id: string, context: SalesRequestContext, tx: Prisma.TransactionClient) {
  return requireCurrentAdmin(user.userId, {
    action, recordType: 'SALES_RETURN_REQUEST', recordId: id, ipAddress: context.ipAddress, domainLabel: 'sales order returns',
  }, tx);
}

async function reload(id: string, tx: Prisma.TransactionClient) {
  return serializeRequest(await tx.salesReturnRequest.findUniqueOrThrow({ where: { id }, include: requestInclude }));
}

function pendingExists() {
  return new SalesConflictError('This sale already has a return request waiting for approval / لهذا البيع طلب مرتجع بانتظار الموافقة');
}

function serializeRequest(record: RequestRecord) {
  return {
    id: record.id,
    salesOrderId: record.salesOrderId,
    orderNumber: record.salesOrder.orderNumber,
    customer: record.salesOrder.customer,
    branchId: record.salesOrder.branchId,
    status: record.status,
    lines: record.lineSummary,
    refundMethod: (record.payload as Prisma.JsonObject).refundMethod,
    approvalReasons: record.approvalReasons,
    reason: record.reason,
    currency: record.currency,
    totalIncVat: moneyToApiString(record.totalIncVat, record.currency),
    baseTotalIncVat: moneyToApiString(record.baseTotalIncVat),
    requestedById: record.requestedById,
    requestedByName: record.requestedByName,
    requestedByRole: record.requestedByRole,
    requestedAt: record.requestedAt.toISOString(),
    decidedByName: record.decidedByName,
    decidedAt: record.decidedAt?.toISOString() ?? null,
    decisionReason: record.decisionReason,
    salesReturn: record.salesReturn,
  };
}
