import { treasuryWriteBranch } from '../../treasury/treasury-policy';
import { BranchStockService } from '../../inventory/branch-stock.service';
import type { CostBasis } from '../../inventory/inventory-cost';
import {
  DebtStatus,
  InstallmentPlanStatus,
  Prisma,
  Role,
  SalesAuditAction,
  SalesAuditRecordType,
  SalesOrderFulfillmentStatus,
  SalesReturnRefundMethod,
  SalesReturnReviewStatus,
  StockMovementType,
} from '@prisma/client';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { scopeWhere, writeBranch, type BranchScope } from '../../branches/branch-scope';
import { assertRecordInScope } from '../../branches/parent-branch';
import { businessDateToPrisma, prismaDateToBusinessDate, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { moneyToApiString } from '../../financial/domain/money';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { TreasuryService } from '../../treasury/treasury.service';
import { InventoryRepository } from '../../inventory/inventory.repository';
import { writeSalesAudit } from '../audit/sales-audit';
import { assertSalesAdmin } from '../authorization/sales-policy';
import { SalesConflictError } from '../domain/sales-errors';
import type { SalesMutationUser, SalesRequestContext } from '../domain/sales-types';
import { refreshReturnAlerts } from './sales-return-counts';
import { SalesReturnsRepository, type SalesReturnRecord } from './sales-returns.repository';
import { assertPostedReturn, serializeSalesReturn, updateFinancialStatuses } from './sales-returns.service';

export interface ReverseReturnInput {
  reason: string;
  /** Required when cash was refunded: did it come back? */
  cashRefundRecovered?: boolean;
  /** Required when it did not: who holds it and what was agreed. */
  cashRefundNote?: string;
}

export class SalesReturnReversalsService {
  /** Returns posted by an accountant, newest first. */
  static async reviewList(status: SalesReturnReviewStatus | undefined, scope: BranchScope) {
    const rows = await prisma.salesReturn.findMany({
      where: { ...scopeWhere(scope), processedByRole: Role.ACCOUNTANT, reversesReturnId: null, ...(status ? { reviewStatus: status } : {}) },
      include: {
        salesOrder: { select: { id: true, orderNumber: true } },
        customer: { select: { id: true, name: true } },
        items: { select: { productNameSnapshot: true, quantity: true, stockDisposition: true } },
        reversal: { select: { id: true, returnNumber: true, processedAt: true, processedByName: true, reason: true } },
      },
      orderBy: [{ processedAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return rows.map((row) => ({
      id: row.id, returnNumber: row.returnNumber, branchId: row.branchId, salesOrder: row.salesOrder, customer: row.customer,
      returnDate: prismaDateToBusinessDate(row.returnDate), processedAt: row.processedAt.toISOString(), processedByName: row.processedByName,
      reason: row.reason, currency: row.currency, refundMethod: row.refundMethod,
      totalIncVat: moneyToApiString(row.totalIncVat, row.currency),
      baseTotalIncVat: moneyToApiString(row.baseTotalIncVat),
      receivableReliefAmount: moneyToApiString(row.receivableReliefAmount, row.currency),
      refundableAmount: moneyToApiString(row.refundableAmount, row.currency),
      items: row.items, reviewStatus: row.reviewStatus, reviewedByName: row.reviewedByName,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reversal: row.reversal ? { ...row.reversal, processedAt: row.reversal.processedAt.toISOString() } : null,
    }));
  }

  static async markReviewed(id: string, user: SalesMutationUser, scope: BranchScope) {
    assertSalesAdmin(user);
    const reviewed = await runFinancialTransaction(async (tx) => {
      await assertRecordInScope('salesReturn', id, scope, tx);
      const actor = await SalesReturnsRepository.findActor(user.userId, tx);
      if (!actor) throw new NotFoundError('User not found');
      await setReviewed(id, user.userId, actor.fullName, new Date(), tx);
      const saved = await SalesReturnsRepository.findById(id, tx);
      if (!saved) throw new NotFoundError('Sales return not found');
      return serializeSalesReturn(saved);
    });
    refreshReturnAlerts();
    return reviewed;
  }

  /**
   * Undoes a posted return with a mirror document. The return is never
   * changed or deleted: units leave stock again, the receivable relief is
   * restored on the same debt or installments, and unspent store credit is
   * cancelled. Recovered cash is received into admin custody; unrecovered cash
   * remains a shortage against the original refund payer.
   */
  static async reverse(id: string, input: ReverseReturnInput, user: SalesMutationUser, context: SalesRequestContext, scope: BranchScope) {
    assertSalesAdmin(user);
    BranchStockService.writeBranch(scope);
    try {
      const reversed = await runFinancialTransaction(async (tx) => {
        const original = await SalesReturnsRepository.findById(id, tx);
        if (!original) throw new NotFoundError('Sales return not found');
        await assertRecordInScope('salesReturn', id, scope, tx);
        if (original.reversesReturnId) throw new SalesConflictError('A return reversal cannot be reversed');
        if (original.reversal) throw alreadyReversed();
        await requireCurrentAdmin(user.userId, {
          action: 'REVERSE_SALES_RETURN', recordType: 'SALES_RETURN', recordId: id, ipAddress: context.ipAddress, domainLabel: 'sales return reversals',
        }, tx);
        const [order, actor] = await Promise.all([
          SalesReturnsRepository.loadOrder(original.salesOrderId, tx),
          SalesReturnsRepository.findActor(user.userId, tx),
        ]);
        if (!order) throw new NotFoundError('Sales order not found');
        if (!actor) throw new NotFoundError('User not found');
        assertReceivableLive(original, order);
        const refundMethod = settleRefund(original, input);
        await assertCreditUnspent(original, tx);

        const now = new Date();
        const returnDate = todayInBusinessTimezone(undefined, now);
        const header = await SalesReturnsRepository.createHeader({
          returnNumber: `${original.returnNumber}-REV`,
          reversesReturnId: original.id,
          salesOrderId: original.salesOrderId,
          sequence: order.returns.length + 1,
          customerId: original.customerId,
          returnDate: businessDateToPrisma(returnDate),
          processedAt: now,
          reason: input.reason,
          windowDaysSnapshot: original.windowDaysSnapshot,
          returnDeadlineSnapshot: original.returnDeadlineSnapshot,
          currency: original.currency,
          exchangeRate: original.exchangeRate,
          ...negate(original, ['subtotalExVat', 'vatAmount', 'totalIncVat', 'baseSubtotalExVat', 'baseVatAmount', 'baseTotalIncVat',
            'receivableReliefAmount', 'baseReceivableReliefAmount', 'refundableAmount', 'baseRefundableAmount']),
          deliveryReturned: original.deliveryReturned,
          deliveryTaxTreatment: original.deliveryTaxTreatment,
          deliveryTaxRateSnapshot: original.deliveryTaxRateSnapshot,
          deliveryTaxCodeSnapshot: original.deliveryTaxCodeSnapshot,
          ...negate(original, ['deliveryFeeExVat', 'deliveryVatAmount', 'deliveryFeeIncVat', 'baseDeliveryFeeExVat', 'baseDeliveryVatAmount', 'baseDeliveryFeeIncVat']),
          refundMethod,
          cashRefundRecovered: original.cashRefund ? input.cashRefundRecovered : null,
          cashRefundNote: original.cashRefund ? input.cashRefundNote?.trim() || null : null,
          idempotencyKey: `return-reversal:${original.id}`,
          requestFingerprint: `return-reversal:${original.id}`,
          processedById: user.userId,
          processedByName: actor.fullName,
          processedByUsername: actor.username,
          processedByRole: actor.role,
          createdAt: now,
        }, tx);

        if (original.cashRefund) treasuryWriteBranch(scope);
        if (original.cashRefund) await TreasuryService.reverseRefund(tx, original.cashRefund, header.id, user.userId,
          Boolean(input.cashRefundRecovered), input.cashRefundRecovered ? input.reason : input.cashRefundNote!);
        const stock = await takeUnitsBackOut(original, header, user, now, tx);

        const allocations = original.receivableAllocations.map((allocation) => ({
          debtId: allocation.debtId, installmentId: allocation.installmentId,
          fxDifferenceUsd: allocation.fxDifferenceUsd?.negated() ?? null,
          amount: allocation.amount.negated(), baseAmount: allocation.baseAmount.negated(),
        }));
        for (const allocation of allocations) {
          await tx.salesReturnReceivableAllocation.create({ data: { salesReturnId: header.id, ...allocation, exchangeRate: original.exchangeRate, createdAt: now } });
        }
        await updateFinancialStatuses(order, allocations, returnDate, now, tx);

        if (original.customerCredit) {
          await tx.customerCredit.update({
            where: { id: original.customerCredit.id },
            data: { cancelledAt: now, cancelledById: user.userId, cancelReason: `${header.returnNumber}: ${input.reason}` },
          });
        }

        const stillReturned = order.items.map((item) => ({
          sold: item.quantity,
          returned: item.returnItems.reduce((sum, row) => sum + row.quantity, 0)
            - original.items.filter((row) => row.salesOrderItemId === item.id).reduce((sum, row) => sum + row.quantity, 0),
        }));
        const fulfillmentStatus = stillReturned.every((item) => item.returned === 0)
          ? SalesOrderFulfillmentStatus.DELIVERED
          : stillReturned.every((item) => item.returned === item.sold)
            ? SalesOrderFulfillmentStatus.RETURNED
            : SalesOrderFulfillmentStatus.PARTIALLY_RETURNED;
        await tx.salesOrder.update({ where: { id: order.id }, data: { fulfillmentStatus, updatedById: user.userId } });
        if (original.reviewStatus === SalesReturnReviewStatus.PENDING_REVIEW) {
          await setReviewed(original.id, user.userId, actor.fullName, now, tx);
        }

        await writeSalesAudit({
          recordType: SalesAuditRecordType.SALES_ORDER, recordId: order.id, salesOrderId: order.id,
          action: SalesAuditAction.REVERSE_RETURN,
          changedById: user.userId, changedByName: actor.fullName, changedByUsername: actor.username, reason: input.reason,
          beforeValues: { fulfillmentStatus: order.fulfillmentStatus, returnId: original.id, returnNumber: original.returnNumber },
          afterValues: {
            fulfillmentStatus, reversalId: header.id, reversalNumber: header.returnNumber, stock,
            receivableRestored: moneyToApiString(original.receivableReliefAmount, original.currency),
            cashRefundRecovered: header.cashRefundRecovered, cashRefundNote: header.cashRefundNote,
            storeCreditCancelled: original.customerCredit?.id ?? null,
          } as Prisma.InputJsonObject,
          requestId: context.requestId, ipAddress: context.ipAddress,
        }, tx);

        const saved = await SalesReturnsRepository.findById(header.id, tx);
        if (!saved) throw new SalesConflictError('Return reversal could not be reloaded');
        assertPostedReturn(saved);
        return serializeSalesReturn(saved);
      });
      refreshReturnAlerts();
      return reversed;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw alreadyReversed();
      throw error;
    }
  }
}

type LoadedOrder = NonNullable<Awaited<ReturnType<typeof SalesReturnsRepository.loadOrder>>>;

function assertReceivableLive(original: SalesReturnRecord, order: LoadedOrder) {
  if (!original.receivableAllocations.length) return;
  const installmentIds = new Set(order.installmentPlan?.installments.map((row) => row.id) ?? []);
  const linked = original.receivableAllocations.every((row) => row.debtId ? row.debtId === order.debtId : installmentIds.has(row.installmentId!));
  if (!linked || order.debt?.status === DebtStatus.CANCELLED || order.installmentPlan?.status === InstallmentPlanStatus.CANCELLED) {
    throw new SalesConflictError('The debt or installment plan this return reduced is no longer live on the sale');
  }
}

/** The method the mirror document carries, so cash and credit totals net correctly. */
function settleRefund(original: SalesReturnRecord, input: ReverseReturnInput): SalesReturnRefundMethod {
  if (!original.cashRefund) return original.refundMethod;
  if (input.cashRefundRecovered === undefined) {
    throw new ValidationError('Cash was refunded on this return. Say whether it was recovered. / تم رد مبلغ نقدي. حدد إن تم استرجاعه.');
  }
  if (input.cashRefundRecovered) return SalesReturnRefundMethod.CASH_OUT;
  if (!input.cashRefundNote || input.cashRefundNote.trim().length < 5) {
    throw new ValidationError('Write a note saying who holds the refunded cash / اكتب ملاحظة توضح لدى من المبلغ');
  }
  return SalesReturnRefundMethod.NONE;
}

async function assertCreditUnspent(original: SalesReturnRecord, tx: Prisma.TransactionClient) {
  if (!original.customerCredit) return;
  if (await tx.customerCreditApplication.count({ where: { customerCreditId: original.customerCredit.id } })) {
    throw new SalesConflictError('The store credit from this return was already spent, so the return cannot be reversed / تم استخدام رصيد هذا المرتجع');
  }
}

/**
 * Mirrors every line and takes restocked units back out. Units are alike, so
 * "resold" uses first-in-first-out: the returned units are still here only if
 * net sales since the return have not used up more than the stock that was
 * already on the shelf before it.
 */
async function takeUnitsBackOut(
  original: SalesReturnRecord,
  header: { id: string; returnNumber: string },
  user: SalesMutationUser,
  now: Date,
  tx: Prisma.TransactionClient
) {
  const restocked = original.items.filter((item) => item.stockMovementId || item.recoveryStockMovementId);
  const groups = new Map<string, { productId: string; branchId: string | null; quantity: number; before: number; since: Date; name: string }>();
  for (const item of restocked) {
    const movement = await tx.stockMovement.findUniqueOrThrow({ where: { id: (item.stockMovementId ?? item.recoveryStockMovementId)! } });
    const branchId = await BranchStockService.location(tx, movement.id, item.productId!);
    const key = `${item.productId}:${branchId ?? 'unassigned'}`;
    const group = groups.get(key);
    groups.set(key, { productId: item.productId!, branchId, quantity: (group?.quantity ?? 0) + item.quantity,
      before: Math.min(group?.before ?? movement.quantityBefore, movement.quantityBefore),
      since: new Date(Math.max(group?.since.getTime() ?? 0, movement.createdAt.getTime())), name: item.productNameSnapshot });
  }
  for (const group of groups.values()) {
    await BranchStockService.assertAccess(tx, user.userId, group.branchId, true);
    const sold = await tx.stockMovement.aggregate({
      where: { productId: group.productId, branchId: group.branchId, createdAt: { gt: group.since }, movementType: { in: [StockMovementType.SALE_FULFILLMENT, StockMovementType.SALE_CANCEL_RESTORE] } },
      _sum: { quantityChange: true },
    });
    const available = await BranchStockService.quantity(tx, group.productId, group.branchId);
    if (-(sold._sum.quantityChange ?? 0) > group.before || available < group.quantity) {
      throw new SalesConflictError(`${group.name}: the returned units were already sold again, so this return cannot be reversed. / تم بيع القطع المرتجعة من جديد، ولا يمكن عكس هذا المرتجع.`);
    }
  }

  const results: Array<Record<string, unknown>> = [];
  for (const item of original.items) {
    let stockMovementId: string | null = null;
    let costUsd = item.costUsd?.negated() ?? new Prisma.Decimal(0);
    let unitCostUsd = item.unitCostUsd ?? new Prisma.Decimal(0);
    let costBasis = item.costBasis ?? 'ESTIMATED';
    const sourceMovementId = item.stockMovementId ?? item.recoveryStockMovementId;
    if (sourceMovementId && item.productId) {
      const product = await InventoryRepository.findProduct(item.productId, tx);
      if (!product) throw new NotFoundError('Product not found');
      const result = await BranchStockService.change(tx, {
        productId: product.id, originalMovementId: sourceMovementId, quantityChange: -item.quantity,
        movementType: StockMovementType.SALE_RETURN_REVERSAL, userId: user.userId,
        valuation: {kind: 'SAVED', costUsd: item.costUsd?.abs(), costBasis: item.costBasis as CostBasis | null},
        reason: `Return reversed ${header.returnNumber} / عكس مرتجع ${header.returnNumber}`,
        referenceType: 'SALES_RETURN_ITEM', referenceId: item.id,
      });
      const before = result.quantityBefore, after = result.quantityAfter, movement = result.movement!;
      stockMovementId = movement.id;
      costUsd = movement.costUsd!;
      unitCostUsd = movement.unitCostUsd!;
      costBasis = movement.costBasis!;
      results.push({ productId: product.id, quantity: -item.quantity, before, after, movementId: movement.id });
    }
    await SalesReturnsRepository.createItem({
      salesReturnId: header.id,
      salesOrderItemId: item.salesOrderItemId,
      salesOrderStockFulfillmentId: item.salesOrderStockFulfillmentId,
      productId: item.productId,
      quantity: -item.quantity,
      costUsd,
      unitCostUsd,
      costBasis,
      damagedLossUsd: item.damagedLossUsd.negated(),
      productNameSnapshot: item.productNameSnapshot,
      productModelSnapshot: item.productModelSnapshot,
      skuSnapshot: item.skuSnapshot,
      soldQuantitySnapshot: item.soldQuantitySnapshot,
      unitPriceSnapshot: item.unitPriceSnapshot,
      ...negate(item, ['discountAmount', 'subtotalExVat', 'vatAmount', 'totalIncVat', 'baseSubtotalExVat', 'baseVatAmount', 'baseTotalIncVat']),
      taxRateSnapshot: item.taxRateSnapshot,
      taxCodeSnapshot: item.taxCodeSnapshot,
      stockDisposition: item.stockDisposition,
      conditionNote: item.conditionNote,
      stockMovementId,
      createdAt: now,
    }, tx);
  }
  return results;
}

async function setReviewed(id: string, userId: string, name: string, at: Date, tx: Prisma.TransactionClient) {
  const changed = await tx.salesReturn.updateMany({
    where: { id, reviewStatus: SalesReturnReviewStatus.PENDING_REVIEW },
    data: { reviewStatus: SalesReturnReviewStatus.REVIEWED, reviewedById: userId, reviewedByName: name, reviewedAt: at },
  });
  if (changed.count !== 1) throw new SalesConflictError('This return is not waiting for review');
}

function negate<T, K extends keyof T>(record: T, keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => {
    const value = record[key] as Prisma.Decimal | null;
    return [key, value === null ? null : value.negated()];
  })) as Pick<T, K>;
}

function alreadyReversed() {
  return new SalesConflictError('This return was already reversed / تم عكس هذا المرتجع مسبقاً');
}
