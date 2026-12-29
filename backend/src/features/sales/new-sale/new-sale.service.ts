import { randomUUID } from 'node:crypto';
import { Currency, PaymentMethod, Prisma, Role, SalesChannel, SalesOrderFulfillmentStatus } from '@prisma/client';
import { AppError, AuthorizationError, ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import type { BranchScope } from '../../branches/branch-scope';
import { writeBranch } from '../../branches/branch-scope';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { moneyToApiString, parseMoney, sumMoney, toBaseAmount } from '../../financial/domain/money';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { recordReceivedCheque } from '../../treasury/cheques';
import { payNewSaleWithDeposits } from '../../treasury/deposits/deposit-links';
import { receiveSalePayment, resolveSaleBox, saleBoxOptions, type SalePaymentMethod } from '../../treasury/sale-boxes';
import { treasuryWriteBranch } from '../../treasury/treasury-policy';
import type { SalesMutationUser, SalesRequestContext } from '../domain/sales-types';
import { deductStockInTransaction } from '../sales-orders/sales-order-inventory.service';
import { shopFloorOf } from '../../inventory/warehouses/warehouse-places';
import type { SalesOrderRecord } from '../sales-orders/sales-orders.repository';
import { counterReceiptSnapshot, SalesOrdersService } from '../sales-orders/sales-orders.service';
import type { CreateSalesOrderInput } from '../sales-orders/sales-orders.validator';
import { inSaleCurrency, paidInSaleCurrency, paymentRate } from './new-sale-money';
import { conversionRate, saleDayRate } from './new-sale-rate';
import type { NewSaleInput, NewSaleLine } from './new-sale.validator';

type Tx = Prisma.TransactionClient;
const DEBT_ROLES = new Set<string>([Role.ADMIN, Role.ACCOUNTANT]);
const STAFF_QUICK_ONLY = 'Staff make quick sales, paid in full now. Ask an accountant or an admin for an invoice with a debt. / الموظف يسجل بيعًا سريعًا مدفوعًا بالكامل. اطلب من المحاسب أو المسؤول فاتورة بدين.';
const NOT_FULLY_PAID = 'A quick sale is paid in full now. Make an invoice for a partly paid sale or a debt. / البيع السريع يُدفع كاملًا الآن. أنشئ فاتورة للبيع المدفوع جزئيًا أو بالدين.';
const ABOVE_TOTAL = 'Payments and deposits are more than the total. Lower one of them. / الدفعات والعربون أكثر من المجموع. خفّض أحدهما.';

/**
 * M10 New sale (PC page and phone): one request makes the sale on the existing
 * sales order engine, records every split payment into its box, and applies the
 * stock plan line by line, all in one transaction. Nothing is half-done.
 */
export class NewSaleService {
  static async checkout(input: NewSaleInput, user: SalesMutationUser, context: SalesRequestContext, scope: BranchScope) {
    const sellingBranchId = writeBranch(scope);
    if (input.payments.length || input.deposits.length) treasuryWriteBranch(scope);
    if (input.mode === 'INVOICE' && !DEBT_ROLES.has(String(user.role))) throw new AuthorizationError(STAFF_QUICK_ONLY);
    // The day's rate converts split payments; a custom rate (admin only) is the engine's own check.
    // Split payments in the other currency convert at the screen's rate when it was in force that day, else the day's rate (one rule: new-sale-rate).
    const crossCurrency = input.payments.some((payment) => payment.currency !== input.currency);
    const lbpRate = input.exchangeRate && input.currency === Currency.LBP
      ? input.exchangeRate
      : await conversionRate(input.orderDate, crossCurrency ? input.paymentRate : undefined);
    // Deposits in the other currency follow the same rule: the screen's rate, if it was in force that day.
    const depositRate = input.deposits.length && input.paymentRate ? await conversionRate(input.orderDate, input.paymentRate) ?? undefined : undefined;
    if (crossCurrency && !lbpRate) {
      throw new ValidationError('No USD to LBP exchange rate is set for today. Ask an admin to set the day\'s rate. / لا يوجد سعر صرف لليوم. اطلب من المسؤول تحديده.');
    }
    const paidAmount = paidInSaleCurrency(input.payments, input.currency, lbpRate ?? '1');
    const engineInput = toEngineInput(input, paidAmount);
    const depositTotal = moneyToApiString(sumMoney(input.deposits.map((deposit) => deposit.amount), input.currency), input.currency);
    // What the customer still owes once the deposits are used.
    const leftAfterDeposits = (remaining: Prisma.Decimal | string) => parseMoney(remaining.toString(), input.currency).minus(depositTotal);
    const { deposits, ...withoutDeposits } = input;

    return SalesOrdersService.create(engineInput, user, context, scope, {
      // The key is left out when unused, so requests saved before deposits still replay.
      fingerprintInput: deposits.length ? input : withoutDeposits,
      walkIn: input.mode === 'QUICK',
      depositTotal,
      checkTotals: (remaining) => {
        const left = leftAfterDeposits(remaining);
        if (left.isZero()) return;
        if (left.isNegative()) throw new ValidationError(ABOVE_TOTAL);
        if (input.mode === 'QUICK') throw new ValidationError(NOT_FULLY_PAID);
        if (!DEBT_ROLES.has(String(user.role))) throw new AuthorizationError(STAFF_QUICK_ONLY);
      },
      record: async (tx, order, fingerprint) => {
        if (order.branchId !== sellingBranchId) throw new AppError('The sale was not made in the selected branch', 409, 'BRANCH_SELECTION_REQUIRED');
        const left = leftAfterDeposits(order.remainingAmount);
        if (input.mode === 'QUICK' && !left.isZero()) throw new ValidationError(NOT_FULLY_PAID);
        if (left.greaterThan(0) && !DEBT_ROLES.has(String(user.role))) throw new AuthorizationError(STAFF_QUICK_ONLY);
        const paymentIds = await recordPayments(tx, order, input, user, fingerprint, lbpRate);
        await payNewSaleWithDeposits(tx, { order, deposits, userId: user.userId, saleKey: input.idempotencyKey, lbpRate: depositRate });
        const stockPlan = await applyStockPlan(tx, order, input, user, context, sellingBranchId);
        return { paymentIds, stockPlan };
      },
    });
  }

  /** The boxes this user may pick for one payment, default first (never empty). */
  static async boxes(userId: string, scope: BranchScope, currency: Currency, method: SalePaymentMethod) {
    const branchId = writeBranch(scope);
    return prisma.$transaction((tx) => saleBoxOptions(tx, userId, branchId, currency, method));
  }

  /** Today's USD to LBP rate for any seller (the admin rate list is admin only), or null when none is set. */
  static async rate(orderDate = todayInBusinessTimezone()) {
    const record = await saleDayRate(orderDate);
    return record && { fromCurrency: 'USD' as const, toCurrency: 'LBP' as const, rate: record.rate.toFixed(6), effectiveFrom: record.effectiveFrom.toISOString() };
  }

  /** Sellable stock of each product in every active branch, and where it stands inside
   * the branch. `quantity` stays the branch total. */
  static async stock(productIds: string[]) {
    const [branches, rows, warehouses, held] = await Promise.all([
      prisma.branch.findMany({ where: { isActive: true }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }),
      prisma.productBranchStock.findMany({ where: { productId: { in: productIds }, branch: { isActive: true } }, select: { productId: true, branchId: true, quantity: true } }),
      prisma.warehouse.findMany({ where: { isActive: true, branch: { isActive: true } }, select: { id: true, name: true, branchId: true }, orderBy: { name: 'asc' } }),
      prisma.warehouseStock.findMany({ where: { productId: { in: productIds } }, select: { productId: true, warehouseId: true, quantity: true } }),
    ]);
    return productIds.map((productId) => ({
      productId,
      branches: branches.map((branch) => {
        const quantity = Math.max(0, rows.find((row) => row.productId === productId && row.branchId === branch.id)?.quantity ?? 0);
        const places = warehouses.filter((warehouse) => warehouse.branchId === branch.id)
          .map(({ id, name }) => ({ id, name, quantity: held.find((row) => row.productId === productId && row.warehouseId === id)?.quantity ?? 0 }));
        return { ...branch, quantity, shopFloor: shopFloorOf(quantity, places), warehouses: places };
      }),
    }));
  }
}

/** Quick sale: shop-direct, delivered now. Invoice: delivered now only when everything leaves now. */
export function toEngineInput(input: NewSaleInput, paidAmount: string): CreateSalesOrderInput {
  const leavesNow = input.items.every((item) => item.stockSource === 'HERE' || item.stockSource === 'FROM_BRANCH');
  const delivered = input.salesChannel === SalesChannel.SHOP_DIRECT && leavesNow;
  return {
    idempotencyKey: input.idempotencyKey,
    currency: input.currency,
    exchangeRate: input.exchangeRate,
    overrideReason: input.overrideReason,
    confirmBelowMinimumPrice: input.confirmBelowMinimumPrice,
    confirmCustomRate: input.confirmCustomRate,
    overrideCreditLimit: input.overrideCreditLimit,
    creditLimitOverrideReason: input.creditLimitOverrideReason,
    customerId: input.customerId ?? null,
    salesChannel: input.salesChannel,
    orderDate: input.orderDate,
    deliveryDate: input.deliveryDate ?? null,
    fulfillmentStatus: delivered ? SalesOrderFulfillmentStatus.DELIVERED : SalesOrderFulfillmentStatus.CONFIRMED,
    deliveryFee: input.deliveryFee ?? null,
    deliveryTaxTreatment: input.deliveryTaxTreatment,
    paidAmount,
    debtDueDate: input.debtDueDate ?? null,
    deliveryAddressSnapshot: input.deliveryAddressSnapshot ?? null,
    deliveryNotes: input.deliveryNotes ?? null,
    notes: input.notes ?? null,
    items: input.items.map((item) => ({
      productId: item.productId ?? null,
      manualProductName: item.manualProductName ?? null,
      manualProductModel: item.manualProductModel ?? null,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountAmount: item.discountAmount ?? null,
      notes: item.notes ?? null,
    })),
  } as CreateSalesOrderInput;
}

export async function recordPayments(tx: Tx, order: SalesOrderRecord, input: NewSaleInput, user: SalesMutationUser, fingerprint: string, lbpRate: string | null) {
  const ids: string[] = [];
  // The receipt is saved before the deposits are applied, so what they leave to pay is worked out here.
  const deposits = sumMoney(input.deposits.map((deposit) => deposit.amount), order.currency);
  const snapshot = { ...counterReceiptSnapshot(order), ...(deposits.gt(0) && {
    depositsApplied: moneyToApiString(deposits, order.currency),
    remainingAmount: moneyToApiString(Prisma.Decimal.max(0, order.remainingAmount.minus(deposits)), order.currency),
  }) };
  for (const [index, split] of input.payments.entries()) {
    const rate = split.currency === order.currency ? order.exchangeRate : paymentRate(split.currency, lbpRate ?? '1');
    const amount = parseMoney(split.amount, split.currency);
    const method = split.method as SalePaymentMethod;
    // Resolve (and so validate) the box before anything is written for this payment.
    const box = await resolveSaleBox(tx, user.userId, order.branchId, split.currency, method, split.boxId);
    const payment = await tx.payment.create({ data: {
      branchId: order.branchId, customerId: order.customerId, salesOrderId: order.id, totalAmount: amount,
      currency: split.currency, exchangeRate: rate, baseAmount: toBaseAmount(amount, split.currency, rate, Prisma.Decimal.ROUND_HALF_UP),
      paymentDate: order.orderDate, paymentMethod: method as PaymentMethod, reference: split.reference?.trim() || order.orderNumber,
      // What this split counts for in the sale's currency: the ledger credits the receivable with it (M10 review).
      sourceSnapshot: { ...snapshot, split: index + 1, splits: input.payments.length,
        saleCurrency: order.currency, saleAmount: inSaleCurrency(split, order.currency, lbpRate ?? '1').toFixed(order.currency === Currency.LBP ? 0 : 2),
        conversionRate: split.currency === order.currency ? null : lbpRate },
      idempotencyKey: `counter-create:${input.idempotencyKey}:${index + 1}`, idempotencyFingerprint: fingerprint, createdById: user.userId,
    } });
    if (method === 'CHECK') await recordReceivedCheque(tx, payment, split.cheque, { enforceStaffDate: false });
    else await receiveSalePayment(tx, payment, box);
    ids.push(payment.id);
  }
  return ids;
}

type PlannedLine = { item: SalesOrderRecord['items'][number]; line: NewSaleLine };

async function applyStockPlan(tx: Tx, order: SalesOrderRecord, input: NewSaleInput, user: SalesMutationUser, context: SalesRequestContext, sellingBranchId: string) {
  const planned = pairLines(order.items, input.items);
  const tracked = new Set((await tx.product.findMany({ where: { id: { in: planned.flatMap(({ item }) => item.productId ? [item.productId] : []) }, trackStock: true }, select: { id: true } })).map((row) => row.id));
  const stockLines = planned.filter(({ item }) => item.productId && tracked.has(item.productId));
  for (const { line } of stockLines) {
    if (line.stockBranchId === sellingBranchId) throw new ValidationError('Stock from the selling branch is "here"; choose another branch for a transfer');
  }

  // Sold straight from another branch: one received transfer per source place, then deducted here.
  const sourceOf = (kind: string, line: NewSaleLine) => `${kind}:${line.stockBranchId}${line.warehouseId ? `:${line.warehouseId}` : ''}`;
  const transfers = new Map<string, string>();
  for (const kind of ['FROM_BRANCH', 'TRANSFER'] as const) {
    const bySource = groupBy(stockLines.filter(({ line }) => line.stockSource === kind), ({ line }) => sourceOf(kind, line));
    for (const [source, lines] of bySource) {
      const { stockBranchId, warehouseId } = lines[0]!.line;
      const transferId = await makeTransfer(tx, { kind, sourceId: stockBranchId!, warehouseId, sellingBranchId, order, lines, user, key: `sale:${input.idempotencyKey}:${source}` });
      transfers.set(source, transferId);
    }
  }
  for (const { item, line } of stockLines) {
    await tx.salesOrderItem.update({ where: { id: item.id }, data: {
      stockSource: line.stockSource,
      stockSourceBranchId: line.stockBranchId ?? null,
      stockTransferId: line.stockBranchId ? transfers.get(sourceOf(line.stockSource, line)) ?? null : null,
    } });
  }
  const deductNow = stockLines.filter(({ line }) => line.stockSource === 'HERE' || line.stockSource === 'FROM_BRANCH').map(({ item }) => item.id);
  // Stock brought from another branch arrives on this shop floor, so only "here" lines name a place.
  const places = stockLines.flatMap(({ item, line }) => line.stockSource === 'HERE' && line.warehouseId ? [{ itemId: item.id, warehouseId: line.warehouseId }] : []);
  if (deductNow.length) await deductStockInTransaction(tx, order.id, sellingBranchId, { itemIds: deductNow, places }, user, context);
  return stockLines.map(({ item, line }) => ({ itemId: item.id, source: line.stockSource, branchId: line.stockBranchId ?? null })) as Prisma.InputJsonValue;
}

async function makeTransfer(tx: Tx, input: { kind: 'FROM_BRANCH' | 'TRANSFER'; sourceId: string; warehouseId?: string | null; sellingBranchId: string; order: SalesOrderRecord; lines: PlannedLine[]; user: SalesMutationUser; key: string }) {
  const source = await tx.branch.findFirst({ where: { id: input.sourceId, isActive: true }, select: { id: true, name: true } });
  if (!source) throw new ValidationError('Choose an active branch for the stock / اختر فرعًا نشطًا للمخزون');
  // Selling from another place moves its stock now, so it needs access there; a request does not.
  if (input.kind === 'FROM_BRANCH') await BranchStockService.assertAccess(tx, input.user.userId, input.sourceId);
  const quantities = new Map<string, number>();
  for (const { item } of input.lines) quantities.set(item.productId!, (quantities.get(item.productId!) ?? 0) + item.quantity);
  for (const [productId, quantity] of quantities) {
    const available = await BranchStockService.quantity(tx, productId, input.sourceId);
    if (available < quantity) throw new AppError(`Only ${Math.max(0, available)} in ${source.name}; choose another place or "Waiting for stock" / المتوفر في ${source.name} ${Math.max(0, available)} فقط`, 409, 'TRANSFER_CONFLICT');
  }
  const id = randomUUID();
  const now = new Date();
  const received = input.kind === 'FROM_BRANCH';
  const items = [...quantities].sort(([left], [right]) => left.localeCompare(right)).map(([productId, quantity]) => ({ id: randomUUID(), productId, quantity }));
  await tx.stockTransfer.create({ data: {
    id, number: `ST-${todayInBusinessTimezone().replaceAll('-', '')}-${id.slice(0, 8).toUpperCase()}`,
    idempotencyKey: input.key, requestFingerprint: input.key,
    fromBranchId: input.sourceId, toBranchId: input.sellingBranchId, createdById: input.user.userId,
    notes: received ? `Sold from ${source.name} on sale ${input.order.orderNumber}` : `Requested for sale ${input.order.orderNumber}`,
    items: { create: items },
  } });
  if (!received) return id;
  // The same steps as send then receive (M4), done at once: out of the source, into the selling branch.
  const reason = `Sold from ${source.name} on sale ${input.order.orderNumber}`;
  await tx.stockTransfer.update({ where: { id }, data: { status: 'SENT', sentAt: now, sentById: input.user.userId } });
  for (const line of items) {
    const out = await BranchStockService.change(tx, { productId: line.productId, branchId: input.sourceId, warehouseId: input.warehouseId, quantityChange: -line.quantity, valuation: { kind: 'LOCATION' }, movementType: 'TRANSFER_OUT', userId: input.user.userId, reason, referenceType: 'STOCK_TRANSFER_LINE', referenceId: line.id });
    const inbound = await BranchStockService.change(tx, { productId: line.productId, branchId: input.sellingBranchId, quantityChange: line.quantity, valuation: { kind: 'LOCATION' }, movementType: 'TRANSFER_IN', userId: input.user.userId, reason, referenceType: 'STOCK_TRANSFER_LINE', referenceId: line.id });
    await tx.stockTransferLine.update({ where: { id: line.id }, data: { outMovementId: out.movement!.id, inMovementId: inbound.movement!.id, receivedQuantity: line.quantity, shortQuantity: 0 } });
  }
  await tx.stockTransfer.update({ where: { id }, data: { status: 'RECEIVED', receivedAt: now, receivedById: input.user.userId, receiveFingerprint: input.key } });
  return id;
}

/** Pairs each requested line with the item the engine created for it (same product or name, same quantity). */
export function pairLines<I extends { id: string; productId: string | null; manualProductName: string | null; quantity: number }>(items: I[], lines: NewSaleLine[]) {
  if (items.length !== lines.length) throw new AppError('Sale lines changed while saving', 409, 'SALE_LINES_MISMATCH');
  const unused = new Set(items.map((item) => item.id));
  return lines.map((line) => {
    const item = items.find((candidate) => unused.has(candidate.id) && candidate.quantity === line.quantity
      && (line.productId ? candidate.productId === line.productId : candidate.manualProductName === line.manualProductName));
    if (!item) throw new AppError('Sale lines changed while saving', 409, 'SALE_LINES_MISMATCH');
    unused.delete(item.id);
    return { item, line };
  });
}

function groupBy<T>(values: T[], key: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) groups.set(key(value), [...(groups.get(key(value)) ?? []), value]);
  return groups;
}
