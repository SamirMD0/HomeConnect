import { SERVICE_STATUS_LABELS } from '../../../../../shared/service-statuses';
import { lowStockLimit } from '../../../../../shared/low-stock';
import { supplierLedger } from '../../suppliers/domain/supplier-ledger';
/**
 * Standard ERP / accounting reports: sales summary, sales by product and by
 * customer, cash flow, gross profit, stock valuation, low stock, and which
 * suppliers were or were not paid.
 *
 * Every amount is in base USD, from the base columns the ledger already
 * stores, so these reports agree with the rest of the reporting module.
 */
import {
  Currency, PaymentMethod, SalesOrderFulfillmentStatus, SalesReturnRefundMethod,
  SupplierTransactionDirection, SupplierTransactionStatus, SupplierTransactionType, type ServiceJob,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { prisma } from '../../../lib/prisma';
import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import {
  businessDateToPrisma, moneyToApiString, prismaDateToBusinessDate, subtractMoney, sumMoney, toBaseAmount, todayInBusinessTimezone, ZERO_MONEY,
} from '../../financial';
import { addDays, differenceInDays } from '../../dashboard/shared/dashboard-range';
import type { ResolvedReportsPeriod } from '../shared/reports-period';
import { currentCostShare, type CostBasis } from '../../inventory/inventory-cost';
import { inventoryLossReport } from '../shared/inventory-loss-report';

export const ERP_REPORT_SLICES = [
  'sales-summary', 'sales-by-product', 'sales-by-customer', 'cash-flow', 'profit',
  'inventory-valuation', 'inventory-low-stock', 'suppliers-paid', 'suppliers-not-paid', 'products-sent-to-company',
] as const;
export type ErpReportSlice = (typeof ERP_REPORT_SLICES)[number];

/** Stock reports describe the shared catalogue, so they are not split by branch. */
export const ERP_STOCK_SLICES = new Set<ErpReportSlice>(['inventory-valuation', 'inventory-low-stock']);

export function isErpReportSlice(slice: string): slice is ErpReportSlice {
  return (ERP_REPORT_SLICES as readonly string[]).includes(slice);
}

const excludedSalesStatuses = [SalesOrderFulfillmentStatus.DRAFT, SalesOrderFulfillmentStatus.CANCELLED];
const money = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const total = (values: Decimal[]) => sumMoney(values.length ? values : [ZERO_MONEY]);
const toBase = (amount: Decimal, currency: Currency, rate: Decimal) => toBaseAmount(amount, currency, rate, Decimal.ROUND_HALF_UP);
const round2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const percent = (part: Decimal, whole: Decimal) => (whole.isZero() ? null : part.div(whole).mul(100).toFixed(1));
const CostDecimal = Decimal.clone({precision: 50, rounding: Decimal.ROUND_HALF_UP});
const sumCosts = (values: Decimal[]) => values.reduce((sum, value) => sum.plus(value), new CostDecimal(0));
const reportBasis = (actual: number, estimated: number) => estimated ? actual ? 'MIXED' : 'ESTIMATED' : 'ACTUAL';
/** A sold or returned line has no known cost: its saved cost came from a product with no cost (saved as 0), or nothing was saved and the product has no cost. */
export const saleLineMissingCost = (saved: {costUsd: unknown; costBasis: string | null}[], product: {costBasis: string} | null) =>
  saved.length > 0 && saved.every(row => row.costUsd != null)
    ? saved.some(row => row.costBasis === 'MISSING')
    : !product || product.costBasis === 'MISSING';

const estimatedCost = (product: {valuedQuantity: number; inventoryValueUsd: Decimal; costBasis: string} | null, quantity: number) =>
  !product || !quantity ? new CostDecimal(0) : currentCostShare({...product, costBasis: product.costBasis as CostBasis}, Math.abs(quantity)).mul(Math.sign(quantity));

function boundaries(period: ResolvedReportsPeriod) {
  return { from: businessDateToPrisma(period.from), toExclusive: businessDateToPrisma(addDays(period.to, 1)) };
}

/** Every business date in the period, so daily tables show quiet days too. */
function daysOf(period: ResolvedReportsPeriod): string[] {
  const days: string[] = [];
  for (let day = period.from; day <= period.to && days.length < 400; day = addDays(day, 1)) days.push(day);
  return days;
}

export async function loadErpReport(slice: ErpReportSlice, period: ResolvedReportsPeriod, scope: BranchScope) {
  const report = await calculateErpReport(slice, period, scope);
  return {...report, currency: 'USD' as const, period: {from: period.from, to: period.to},
    branchScope: {mode: scope.mode, branchIds: scope.branchIds, includeUnassigned: Boolean(scope.includeUnassigned)},
    costBasis: 'costBasis' in report.summary ? report.summary.costBasis : 'ACTUAL'};
}
async function calculateErpReport(slice: ErpReportSlice, period: ResolvedReportsPeriod, scope: BranchScope) {
  switch (slice) {
    case 'sales-summary': return salesSummary(period, scope);
    case 'sales-by-product': return salesByProduct(period, scope, false);
    case 'profit': return salesByProduct(period, scope, true);
    case 'sales-by-customer': return salesByCustomer(period, scope);
    case 'cash-flow': return cashFlow(period, scope);
    case 'inventory-valuation': return inventoryValuation(scope);
    case 'inventory-low-stock': return lowStock(period, scope);
    case 'suppliers-paid':
    case 'suppliers-not-paid': return supplierPayments(slice, period, scope);
    case 'products-sent-to-company': return sentToCompany(period, scope);
  }
}

// ---------------------------------------------------------------- sales

async function salesSummary(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  const [orders, returns, payments] = await Promise.all([
    prisma.salesOrder.findMany({
      where: { ...scopeWhere(scope), orderDate: { gte: from, lt: toExclusive }, fulfillmentStatus: { notIn: excludedSalesStatuses } },
      select: { orderDate: true, baseTotalAmount: true, basePaidAmount: true, baseRemainingAmount: true },
    }),
    prisma.salesReturn.findMany({
      where: { ...scopeWhere(scope), returnDate: { gte: from, lt: toExclusive } },
      select: { returnDate: true, baseTotalIncVat: true },
    }),
    prisma.payment.findMany({
      where: { ...scopeWhere(scope), paymentDate: { gte: from, lt: toExclusive }, voidedAt: null },
      select: { paymentDate: true, baseAmount: true },
    }),
  ]);
  const byDay = new Map(daysOf(period).map((day) => [day, {
    orders: 0, gross: [] as Decimal[], returns: [] as Decimal[], collected: [] as Decimal[], unpaid: [] as Decimal[],
  }]));
  const at = (date: Date) => byDay.get(prismaDateToBusinessDate(date));
  for (const order of orders) {
    const day = at(order.orderDate); if (!day) continue;
    day.orders += 1; day.gross.push(order.baseTotalAmount); day.unpaid.push(order.baseRemainingAmount);
  }
  for (const item of returns) at(item.returnDate)?.returns.push(item.baseTotalIncVat);
  for (const payment of payments) at(payment.paymentDate)?.collected.push(payment.baseAmount);

  const rows = [...byDay.entries()].map(([date, day]) => {
    const gross = total(day.gross);
    const returned = total(day.returns);
    return {
      date, orderCount: day.orders, grossSales: money(gross), returns: money(returned),
      netSales: money(subtractMoney(gross, returned)), collected: money(total(day.collected)),
      leftUnpaid: money(total(day.unpaid)),
    };
  });
  const sum = (key: 'grossSales' | 'returns' | 'netSales' | 'collected' | 'leftUnpaid') => money(total(rows.map((row) => new Decimal(row[key]))));
  const orderCount = rows.reduce((count, row) => count + row.orderCount, 0);
  const net = new Decimal(sum('netSales'));
  return {
    summary: {
      orderCount, grossSales: sum('grossSales'), returns: sum('returns'), netSales: sum('netSales'),
      collected: sum('collected'), leftUnpaid: sum('leftUnpaid'),
      averageOrder: money(orderCount ? round2(net.div(orderCount)) : ZERO_MONEY),
    },
    rows,
  };
}

interface ProductAggregate {
  productId: string | null; sku: string | null; name: string; model: string | null;
  units: number; returnedUnits: number; sales: Decimal[]; vat: Decimal[]; returns: Decimal[];
  costs: Decimal[]; estimatedLineCount: number; estimatedSales: Decimal[]; actualLineCount: number; missingCost: boolean;
}

/** Sales per product. With `withProfit`, adds cost of goods and gross margin. */
async function salesByProduct(period: ResolvedReportsPeriod, scope: BranchScope, withProfit: boolean) {
  const { from, toExclusive } = boundaries(period);
  const [items, returnItems] = await Promise.all([
    prisma.salesOrderItem.findMany({
      where: { salesOrder: { ...scopeWhere(scope), orderDate: { gte: from, lt: toExclusive }, fulfillmentStatus: { notIn: excludedSalesStatuses } } },
      select: {
        productId: true, productNameSnapshot: true, productModelSnapshot: true, skuSnapshot: true,
        quantity: true, lineTotalIncVat: true, vatAmount: true,
        product: {select: {valuedQuantity: true, inventoryValueUsd: true, costBasis: true}},
        stockFulfillments: {where: {status: 'ACTIVE'}, select: {costUsd: true, costBasis: true}},
        salesOrder: { select: { currency: true, exchangeRate: true } },
      },
    }),
    prisma.salesReturnItem.findMany({
      where: { salesReturn: { ...scopeWhere(scope), returnDate: { gte: from, lt: toExclusive } } },
      select: { productId: true, quantity: true, baseSubtotalExVat: true, costUsd: true, costBasis: true,
        product: {select: {valuedQuantity: true, inventoryValueUsd: true, costBasis: true}},
        salesOrderItem: { select: { productNameSnapshot: true, productModelSnapshot: true, skuSnapshot: true } } },
    }),
  ]);
  const groups = new Map<string, ProductAggregate>();
  const group = (productId: string | null, name: string, model: string | null, sku: string | null) => {
    const key = productId ?? `manual:${name}|${model ?? ''}`;
    let entry = groups.get(key);
    if (!entry) { entry = { productId, sku, name, model, units: 0, returnedUnits: 0, sales: [], vat: [], returns: [], costs: [], estimatedLineCount: 0, estimatedSales: [], actualLineCount: 0, missingCost: false }; groups.set(key, entry); }
    return entry;
  };
  for (const item of items) {
    const entry = group(item.productId, item.productNameSnapshot, item.productModelSnapshot, item.skuSnapshot);
    const { currency, exchangeRate } = item.salesOrder;
    const vat = toBase(item.vatAmount, currency, exchangeRate);
    entry.units += item.quantity;
    entry.sales.push(subtractMoney(toBase(item.lineTotalIncVat, currency, exchangeRate), vat));
    entry.vat.push(vat);
    if (withProfit) {
      const saved = item.stockFulfillments.length > 0 && item.stockFulfillments.every(row => row.costUsd != null);
      entry.costs.push(saved ? sumCosts(item.stockFulfillments.map(row => row.costUsd!)) : estimatedCost(item.product, item.quantity));
      if (saved && item.stockFulfillments.every(row => row.costBasis === 'ACTUAL')) entry.actualLineCount++;
      else { entry.estimatedLineCount++; entry.estimatedSales.push(entry.sales[entry.sales.length - 1]); }
      entry.missingCost ||= saleLineMissingCost(item.stockFulfillments, item.product);
    }
  }
  for (const item of returnItems) {
    const entry = group(item.productId, item.salesOrderItem.productNameSnapshot, item.salesOrderItem.productModelSnapshot, item.salesOrderItem.skuSnapshot);
    entry.returnedUnits += item.quantity;
    entry.returns.push(item.baseSubtotalExVat);
    if (withProfit) {
      entry.costs.push((item.costUsd ?? estimatedCost(item.product, item.quantity)).negated());
      if (item.costUsd != null && item.costBasis === 'ACTUAL') entry.actualLineCount++;
      else { entry.estimatedLineCount++; entry.estimatedSales.push(item.baseSubtotalExVat.negated()); }
      entry.missingCost ||= saleLineMissingCost([{costUsd: item.costUsd, costBasis: item.costBasis}], item.product);
    }
  }
  const adjustments = withProfit ? await prisma.inventoryCostAdjustment.findMany({where: {kind: 'COST_ADJUSTMENT',
    branchId: {in: scope.branchIds}, createdAt: {gte: from, lt: toExclusive}}, include: {product: {select: {name: true, model: true, sku: true}}}}) : [];
  for (const adjustment of adjustments) {
    const entry = group(adjustment.productId, adjustment.product.name, adjustment.product.model, adjustment.product.sku);
    entry.costs.push(adjustment.amountUsd);
  }

  const rows = [...groups.values()].map((entry) => {
    const netSales = subtractMoney(total(entry.sales), total(entry.returns));
    const netUnits = entry.units - entry.returnedUnits;
    const base = {
      productId: entry.productId, product: { id: entry.productId, sku: entry.sku, name: entry.name, model: entry.model },
      unitsSold: entry.units, unitsReturned: entry.returnedUnits, netUnits,
      salesExVat: money(total(entry.sales)), vat: money(total(entry.vat)), returns: money(total(entry.returns)),
      netSales: money(netSales), averagePrice: entry.units ? money(round2(total(entry.sales).div(entry.units))) : null,
    };
    if (!withProfit) return base;
    const costOfGoods = sumCosts(entry.costs);
    const grossProfit = new CostDecimal(netSales).minus(costOfGoods);
    const unitCost = netUnits ? costOfGoods.div(netUnits) : null;
    return {
      ...base, unitCost: unitCost ? money(unitCost) : null, costOfGoods: costOfGoods ? money(costOfGoods) : null,
      grossProfit: grossProfit ? money(grossProfit) : null, marginPercent: grossProfit ? percent(grossProfit, netSales) : null,
      costBasis: reportBasis(entry.actualLineCount, entry.estimatedLineCount), estimatedLineCount: entry.estimatedLineCount,
      estimatedSalesValue: money(sumCosts(entry.estimatedSales)), missingCost: entry.missingCost,
    };
  }).sort((left, right) => new Decimal(right.netSales).comparedTo(left.netSales));

  const netSales = total(rows.map((row) => new Decimal(row.netSales)));
  const summary: Record<string, unknown> = {
    productCount: rows.length, unitsSold: rows.reduce((sum, row) => sum + row.unitsSold, 0),
    netUnits: rows.reduce((sum, row) => sum + row.netUnits, 0),
    salesExVat: money(total(rows.map((row) => new Decimal(row.salesExVat)))), vat: money(total(rows.map((row) => new Decimal(row.vat)))),
    returns: money(total(rows.map((row) => new Decimal(row.returns)))), netSales: money(netSales),
  };
  if (withProfit) {
    const entries = [...groups.values()];
    const costOfGoods = sumCosts(entries.flatMap(entry => entry.costs));
    const grossProfit = new CostDecimal(netSales).minus(costOfGoods);
    const estimatedLineCount = entries.reduce((sum, entry) => sum + entry.estimatedLineCount, 0);
    Object.assign(summary, {
      costOfGoods: money(costOfGoods), grossProfit: money(grossProfit), marginPercent: percent(grossProfit, netSales),
      productsWithoutCost: entries.filter(entry => entry.missingCost).length,
      costBasis: reportBasis(entries.reduce((sum, entry) => sum + entry.actualLineCount, 0), estimatedLineCount),
      estimatedLineCount, estimatedSalesValue: money(sumCosts(entries.flatMap(entry => entry.estimatedSales))),
    });
  }
  return { summary, rows, ...(withProfit ? {losses: await inventoryLossReport(from, toExclusive, scope)} : {}) };
}

async function salesByCustomer(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  const orders = await prisma.salesOrder.findMany({
    where: { ...scopeWhere(scope), orderDate: { gte: from, lt: toExclusive }, fulfillmentStatus: { notIn: excludedSalesStatuses } },
    select: { orderDate: true, baseTotalAmount: true, basePaidAmount: true, baseRemainingAmount: true, customer: { select: { id: true, name: true, phone: true } },
      debt: {select: {status: true, baseOriginalAmount: true, ...currentSettlements}},
      installmentPlan: {select: {status: true, installments: {select: {status: true, baseAmountDue: true, ...currentSettlements}}}},
    },
  });
  const groups = new Map<string, { customer: { id: string | null; name: string; phone: string | null }; orders: number; sales: Decimal[]; paid: Decimal[]; owed: Decimal[]; now: Decimal[]; last: string }>();
  for (const order of orders) {
    const key = order.customer?.id ?? 'walk-in';
    const date = prismaDateToBusinessDate(order.orderDate);
    const entry = groups.get(key) ?? { customer: order.customer ?? { id: null, name: 'Walk-in customers', phone: null }, orders: 0, sales: [], paid: [], owed: [], now: [], last: date };
    entry.orders += 1; entry.sales.push(order.baseTotalAmount); entry.paid.push(order.basePaidAmount); entry.owed.push(order.baseRemainingAmount);
    entry.now.push(order.debt && order.debt.status !== 'CANCELLED' ? currentRemaining(order.debt.baseOriginalAmount, order.debt)
      : order.installmentPlan && order.installmentPlan.status !== 'CANCELLED' ? total(order.installmentPlan.installments
        .filter(row => row.status !== 'CANCELLED').map(row => currentRemaining(row.baseAmountDue, row))) : ZERO_MONEY);
    if (date > entry.last) entry.last = date;
    groups.set(key, entry);
  }
  const grand = total(orders.map((order) => order.baseTotalAmount));
  const rows = [...groups.values()].map((entry) => ({
    customer: entry.customer, orderCount: entry.orders, sales: money(total(entry.sales)), paid: money(total(entry.paid)),
    stillOwed: money(total(entry.owed)), owedNow: money(total(entry.now)), lastOrderDate: entry.last, shareOfSales: percent(total(entry.sales), grand),
  })).sort((left, right) => new Decimal(right.sales).comparedTo(left.sales));
  return {
    summary: {
      customerCount: rows.filter((row) => row.customer.id).length, orderCount: orders.length, sales: money(grand),
      paid: money(total(rows.map((row) => new Decimal(row.paid)))), stillOwed: money(total(rows.map((row) => new Decimal(row.stillOwed)))),
      owedNow: money(total(rows.map(row => new Decimal(row.owedNow)))),
    },
    rows,
  };
}

const currentSettlements = {
  paymentAllocations: {select: {amount: true, paymentAmount: true, fxDifferenceUsd: true, voidedAt: true, payment: {select: {voidedAt: true, currency: true, exchangeRate: true}}}},
  returnAllocations: {select: {baseAmount: true}},
  creditApplications: {select: {baseAmount: true}},
  advanceApplications: {where: {voidedAt: null}, select: {baseUsd: true, fxDifferenceUsd: true}},
} as const;
function currentRemaining(original: Decimal, row: {
  paymentAllocations: Array<{amount: Decimal; paymentAmount: Decimal; fxDifferenceUsd?: Decimal | null; voidedAt: Date | null; payment: {voidedAt: Date | null; currency: Currency; exchangeRate: Decimal}}>;
  returnAllocations: Array<{baseAmount: Decimal}>; creditApplications: Array<{baseAmount: Decimal}>;
  advanceApplications?: Array<{baseUsd: Decimal; fxDifferenceUsd: Decimal | null}>;
}) {
  return subtractMoney(original, total([
    ...row.paymentAllocations.filter(item => !item.voidedAt && !item.payment.voidedAt).map(item => toBase(item.paymentAmount ?? item.amount, item.payment.currency, item.payment.exchangeRate).minus(item.fxDifferenceUsd ?? 0)),
    ...row.returnAllocations.map(item => item.baseAmount), ...row.creditApplications.map(item => item.baseAmount),
    ...(row.advanceApplications ?? []).map(item => item.baseUsd.minus(item.fxDifferenceUsd ?? 0)),
  ]));
}

// ---------------------------------------------------------------- cash flow

const CUSTOMER_METHOD_LABELS: Record<PaymentMethod, string> = { CASH: 'Cash', CARD: 'Card', BANK_TRANSFER: 'Bank transfer', OTHER: 'Other', CHECK: 'Cheque' };
const SUPPLIER_METHOD_LABELS: Record<string, string> = { CASH_USD: 'Cash (USD)', CASH_LBP: 'Cash (LBP)', CHEQUE: 'Cheque', BANK_TRANSFER: 'Bank transfer', UNSPECIFIED: 'Not specified' };

/**
 * Cash-basis statement: money actually received from customers against money
 * actually paid to suppliers and refunded to customers, day by day.
 */
async function cashFlow(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  const [payments, supplierPayments, refunds] = await Promise.all([
    prisma.payment.findMany({
      where: { ...scopeWhere(scope), paymentDate: { gte: from, lt: toExclusive }, voidedAt: null },
      select: { paymentDate: true, baseAmount: true, paymentMethod: true },
    }),
    prisma.supplierTransaction.findMany({
      where: { ...scopeWhere(scope), status: SupplierTransactionStatus.ACTIVE, type: SupplierTransactionType.SUPPLIER_PAYMENT, transactionDate: { gte: from, lt: toExclusive } },
      select: { transactionDate: true, baseAmount: true, paymentMethod: true },
    }),
    prisma.salesReturn.findMany({
      where: { ...scopeWhere(scope), returnDate: { gte: from, lt: toExclusive }, refundMethod: SalesReturnRefundMethod.CASH_OUT },
      select: { returnDate: true, baseRefundableAmount: true },
    }),
  ]);
  const byDay = new Map(daysOf(period).map((day) => [day, { received: [] as Decimal[], supplierPaid: [] as Decimal[], refunded: [] as Decimal[] }]));
  const inByMethod = new Map<string, Decimal[]>();
  const outByMethod = new Map<string, Decimal[]>();
  const push = (map: Map<string, Decimal[]>, key: string, value: Decimal) => map.set(key, [...(map.get(key) ?? []), value]);
  for (const payment of payments) {
    byDay.get(prismaDateToBusinessDate(payment.paymentDate))?.received.push(payment.baseAmount);
    push(inByMethod, CUSTOMER_METHOD_LABELS[payment.paymentMethod], payment.baseAmount);
  }
  for (const payment of supplierPayments) {
    byDay.get(prismaDateToBusinessDate(payment.transactionDate))?.supplierPaid.push(payment.baseAmount);
    push(outByMethod, `Supplier payments · ${SUPPLIER_METHOD_LABELS[payment.paymentMethod ?? 'UNSPECIFIED']}`, payment.baseAmount);
  }
  for (const refund of refunds) {
    byDay.get(prismaDateToBusinessDate(refund.returnDate))?.refunded.push(refund.baseRefundableAmount);
    push(outByMethod, 'Cash refunds to customers', refund.baseRefundableAmount);
  }
  let running = ZERO_MONEY;
  const rows = [...byDay.entries()].map(([date, day]) => {
    const moneyIn = total(day.received);
    const moneyOut = sumMoney([total(day.supplierPaid), total(day.refunded)]);
    const net = subtractMoney(moneyIn, moneyOut);
    running = sumMoney([running, net]);
    return {
      date, customerPayments: money(moneyIn), supplierPayments: money(total(day.supplierPaid)), customerRefunds: money(total(day.refunded)),
      moneyIn: money(moneyIn), moneyOut: money(moneyOut), netCashFlow: money(net), cumulativeNet: money(running),
    };
  });
  const breakdown = (map: Map<string, Decimal[]>) => [...map.entries()].map(([label, values]) => ({ label, amount: money(total(values)) }))
    .sort((left, right) => new Decimal(right.amount).comparedTo(left.amount));
  const moneyIn = total(rows.map((row) => new Decimal(row.moneyIn)));
  const moneyOut = total(rows.map((row) => new Decimal(row.moneyOut)));
  return {
    summary: {
      moneyIn: money(moneyIn), moneyOut: money(moneyOut), netCashFlow: money(subtractMoney(moneyIn, moneyOut)),
      supplierPayments: money(total(rows.map((row) => new Decimal(row.supplierPayments)))),
      customerRefunds: money(total(rows.map((row) => new Decimal(row.customerRefunds)))),
      inByMethod: breakdown(inByMethod), outByMethod: breakdown(outByMethod),
    },
    rows,
  };
}

// ---------------------------------------------------------------- stock

async function inventoryValuation(scope: BranchScope) {
  const products = await prisma.product.findMany({
    where: { isActive: true, trackStock: true, valuedQuantity: { gt: 0 } },
    select: { id: true, sku: true, name: true, model: true, stockQuantity: true, unassignedQuantity: true, branchStock: { include: { branch: { select: { name: true } } } },
      valuedQuantity: true, inventoryValueUsd: true, averageCostUsd: true, costBasis: true, price: true, priceCurrency: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const locations = products.flatMap(product => [
    ...product.branchStock.filter(row => scope.branchIds.includes(row.branchId) && row.quantity > 0).map(row => ({ ...product, stockQuantity: row.quantity, branchId: row.branchId, branchName: row.branch.name, location: 'BRANCH' })),
    ...(scope.mode === 'all' && scope.includeUnassigned && product.unassignedQuantity > 0 ? [{ ...product, stockQuantity: product.unassignedQuantity, branchId: null, branchName: 'Unassigned stock / مخزون غير موزع', location: 'UNASSIGNED' }] : []),
  ]);
  const transit = await prisma.stockTransferLine.findMany({ where: { transfer: { status: 'SENT', OR: [{ fromBranchId: { in: scope.branchIds } }, { toBranchId: { in: scope.branchIds } }] } }, select: { productId: true, product: { select: { name: true, sku: true, valuedQuantity: true, inventoryValueUsd: true, averageCostUsd: true, costBasis: true } }, quantity: true, transfer: { select: { id: true, number: true, fromBranchId: true, toBranchId: true, fromBranch: { select: { name: true } }, toBranch: { select: { name: true } } } } } });
  const rows = locations.map((product) => {
    const usd = product.priceCurrency === Currency.USD;
    const cost = product.costBasis !== 'MISSING' ? product.averageCostUsd : null;
    const value = estimatedCost(product, product.stockQuantity);
    const price = usd && product.price ? product.price : null;
    return {
      branchId: product.branchId, branchName: product.branchName, location: product.location,
      productId: product.id, product: { id: product.id, sku: product.sku, name: product.name, model: product.model },
      onHand: product.stockQuantity, unitCost: cost ? money(cost) : null, stockValue: cost ? money(value) : null,
      costBasis: product.costBasis, missingCost: product.costBasis === 'MISSING', exactValue: value,
      unitPrice: price ? money(price) : null, retailValue: price ? money(price.mul(product.stockQuantity)) : null,
    };
  }).sort((left, right) => new Decimal(right.stockValue ?? '0').comparedTo(left.stockValue ?? '0'));
  const stockValue = sumCosts(rows.map(row => row.exactValue));
  const retailValue = total(rows.flatMap((row) => (row.retailValue ? [new Decimal(row.retailValue)] : [])));
  const transitRows = transit.map(line => ({...line, costBasis: line.product.costBasis,
    unitCost: line.product.costBasis === 'MISSING' ? null : line.product.averageCostUsd ? money(line.product.averageCostUsd) : null,
    stockValue: line.product.costBasis === 'MISSING' ? null : money(estimatedCost(line.product, line.quantity))}));
  const transitValue = sumCosts(transit.map(line => estimatedCost(line.product, line.quantity)));
  // M9: units held in open stock exceptions (Missing, Not sellable) are still owned and valued.
  const heldEntries = await prisma.stockException.findMany({ where: { closedAt: null, heldQuantity: { gt: 0 }, branchId: { in: scope.branchIds } },
    select: { id: true, kind: true, status: true, heldQuantity: true, branchId: true, branch: { select: { name: true } }, productId: true,
      product: { select: { name: true, sku: true, valuedQuantity: true, inventoryValueUsd: true, averageCostUsd: true, costBasis: true } } }, orderBy: { reportedAt: 'asc' } });
  const heldRows = heldEntries.map(entry => ({ exceptionId: entry.id, kind: entry.kind, status: entry.status, branchId: entry.branchId, branchName: entry.branch.name,
    productId: entry.productId, product: { name: entry.product.name, sku: entry.product.sku }, quantity: entry.heldQuantity, costBasis: entry.product.costBasis,
    unitCost: entry.product.costBasis === 'MISSING' || !entry.product.averageCostUsd ? null : money(entry.product.averageCostUsd),
    stockValue: entry.product.costBasis === 'MISSING' ? null : money(estimatedCost(entry.product, entry.heldQuantity))}));
  const heldValue = sumCosts(heldEntries.map(entry => estimatedCost(entry.product, entry.heldQuantity)));
  const allProducts = [...locations, ...transit.map(line => ({...line.product, id: line.productId}))];
  const missingIds = new Set(allProducts.filter(row => row.costBasis === 'MISSING').map(row => row.id));
  const branchIds = [...new Set(rows.map(row => row.branchId))];
  return {
    operationalSnapshot: true,
    summary: {
      productCount: new Set(allProducts.map(row => row.id)).size, inTransitUnits: transit.reduce((sum,line) => sum + line.quantity, 0), unitsOnHand: rows.reduce((sum, row) => sum + row.onHand, 0),
      stockValue: money(stockValue), retailValue: money(retailValue),
      potentialProfit: rows.some(row => row.retailValue == null || row.missingCost) ? null : money(new CostDecimal(retailValue).minus(stockValue)),
      inTransitValue: money(transitValue), heldUnits: heldEntries.reduce((sum, entry) => sum + entry.heldQuantity, 0), heldValue: money(heldValue),
      totalInventoryValue: money(stockValue.plus(transitValue).plus(heldValue)),
      productsWithoutCost: missingIds.size,
      costBasis: reportBasis(allProducts.filter(row => row.costBasis === 'ACTUAL').length, allProducts.filter(row => row.costBasis !== 'ACTUAL').length),
    },
    rows: rows.map(({exactValue, ...row}) => row), inTransit: transitRows, held: heldRows,
    locations: branchIds.map(branchId => ({branchId, branchName: rows.find(row => row.branchId === branchId)!.branchName,
      unitsOnHand: rows.filter(row => row.branchId === branchId).reduce((sum, row) => sum + row.onHand, 0),
      stockValue: money(sumCosts(rows.filter(row => row.branchId === branchId).map(row => row.exactValue)))})),
    missingCostProducts: allProducts.filter((row, index, list) => row.costBasis === 'MISSING' && list.findIndex(item => item.id === row.id) === index)
      .map(row => ({id: row.id, name: row.name})),
  };
}

async function lowStock(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  const [products, sold] = await Promise.all([
    prisma.product.findMany({
      where: { isActive: true, trackStock: true },
      select: { id: true, sku: true, name: true, model: true, stockQuantity: true, unassignedQuantity: true, branchStock: { select: { branchId: true, quantity: true, openedAt: true } }, lowStockThreshold: true, costPrice: true, priceCurrency: true },
    }),
    prisma.stockMovement.groupBy({
      by: ['productId'], where: { branchId: { in: scope.branchIds }, movementType: 'SALE_FULFILLMENT', createdAt: { gte: from, lt: toExclusive } }, _sum: { quantityChange: true },
    }),
  ]);
  const soldBy = new Map(sold.map((row) => [row.productId, Math.abs(row._sum.quantityChange ?? 0)]));
  const scopedProducts = products.map(product => ({ ...product, counted: product.branchStock.some(row => scope.branchIds.includes(row.branchId) && !!row.openedAt), stockQuantity: product.branchStock.filter(row => scope.branchIds.includes(row.branchId)).reduce((sum,row) => sum + row.quantity, 0) + (scope.mode === 'all' && scope.includeUnassigned ? product.unassignedQuantity : 0) }));
  // An uncounted product is neither low nor out; no limit set means the shared default.
  const rows = scopedProducts.filter((product) => product.counted && product.stockQuantity <= lowStockLimit(product.lowStockThreshold)).map((product) => {
    const threshold = lowStockLimit(product.lowStockThreshold);
    // Bring stock back to twice the alert level, a common simple reorder rule.
    const suggestedOrder = Math.max(0, threshold * 2 - product.stockQuantity);
    const cost = product.priceCurrency === Currency.USD ? product.costPrice : null;
    return {
      productId: product.id, product: { id: product.id, sku: product.sku, name: product.name, model: product.model },
      onHand: product.stockQuantity, reorderLevel: threshold, soldInPeriod: soldBy.get(product.id) ?? 0,
      suggestedOrder, estimatedCost: cost ? money(cost.mul(suggestedOrder)) : null,
      status: product.stockQuantity <= 0 ? 'OUT_OF_STOCK' : 'LOW',
    };
  }).sort((left, right) => left.onHand - right.onHand || right.soldInPeriod - left.soldInPeriod);
  return {
    operationalSnapshot: true,
    summary: {
      count: rows.length, outOfStock: rows.filter((row) => row.status === 'OUT_OF_STOCK').length,
      suggestedUnits: rows.reduce((sum, row) => sum + row.suggestedOrder, 0),
      estimatedCost: money(total(rows.flatMap((row) => (row.estimatedCost ? [new Decimal(row.estimatedCost)] : [])))),
    },
    rows,
  };
}

// ---------------------------------------------------------------- suppliers

/** Per supplier: what we owed at the start, new bills, what we paid, and what we owe now. */
async function supplierPayments(slice: 'suppliers-paid' | 'suppliers-not-paid', period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  const transactions = await prisma.supplierTransaction.findMany({
    where: { ...scopeWhere(scope), status: SupplierTransactionStatus.ACTIVE, transactionDate: { lt: toExclusive } },
    select: { id: true, amount: true, currency: true, createdAt: true, transactionDate: true, baseAmount: true, direction: true, type: true, supplier: { select: { id: true, name: true, phone: true } } },
  });
  const ledgers = new Map([...new Set(transactions.map(row => row.supplier.id))].map(id => [id, supplierLedger(transactions.filter(row => row.supplier.id === id))]));
  const groups = new Map<string, { supplier: { id: string; name: string; phone: string }; opening: Decimal; billed: Decimal[]; paid: Decimal[]; credits: Decimal[]; payments: number; lastPayment: string | null }>();
  for (const row of transactions) {
    const entry = groups.get(row.supplier.id) ?? { supplier: row.supplier, opening: ZERO_MONEY, billed: [], paid: [], credits: [], payments: 0, lastPayment: null };
    const signed = ledgers.get(row.supplier.id)!.entries.get(row.id)!.bookEffect;
    const date = prismaDateToBusinessDate(row.transactionDate);
    if (row.type === SupplierTransactionType.SUPPLIER_PAYMENT && (!entry.lastPayment || date > entry.lastPayment)) entry.lastPayment = date;
    if (row.transactionDate < from) entry.opening = sumMoney([entry.opening, signed]);
    else if (row.type === SupplierTransactionType.SUPPLIER_PAYMENT) { entry.paid.push(row.baseAmount); entry.payments += 1; }
    else if (row.direction === SupplierTransactionDirection.INCREASE_OWED) entry.billed.push(row.baseAmount);
    else entry.credits.push(row.baseAmount);
    groups.set(row.supplier.id, entry);
  }
  const rows = [...groups.values()].map((entry) => {
    const closing = new Decimal(ledgers.get(entry.supplier.id)!.balanceUsd);
    return {
      supplier: entry.supplier, balanceByCurrency: ledgers.get(entry.supplier.id)!.balances, valuationMethod: 'WEIGHTED_OPENING_BOOK_RATE_PER_CURRENCY', openingBalance: money(entry.opening), billed: money(total(entry.billed)), paid: money(total(entry.paid)),
      credits: money(total(entry.credits)), closingBalance: money(closing), paymentCount: entry.payments, lastPaymentDate: entry.lastPayment,
    };
  }).filter((row) => (slice === 'suppliers-paid' ? row.paymentCount > 0 : row.paymentCount === 0 && new Decimal(row.closingBalance).greaterThan(ZERO_MONEY)))
    .sort((left, right) => new Decimal(right.closingBalance).comparedTo(left.closingBalance));
  const sum = (key: 'openingBalance' | 'billed' | 'paid' | 'credits' | 'closingBalance') => money(total(rows.map((row) => new Decimal(row[key]))));
  return {
    summary: {
      count: rows.length, openingBalance: sum('openingBalance'), billed: sum('billed'), paid: sum('paid'), closingBalance: sum('closingBalance'),
      ...(slice === 'suppliers-paid' ? { paymentCount: rows.reduce((count, row) => count + row.paymentCount, 0) } : {}),
    },
    rows,
  };
}

// ---------------------------------------------------------------- repairs at the company

/** Repairs sent to a company in the period (or handed back for credit in it without a sending), by company. */
async function sentToCompany(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  const within = { gte: from, lt: toExclusive };
  const jobs = await prisma.serviceJob.findMany({
    where: { ...scopeWhere(scope), AND: [{ OR: [{ sentToCompanyDate: within }, { sentToCompanyDate: null, returnedToCompanyDate: within }] }] },
    select: {
      id: true, quantity: true, serialNumber: true, status: true, companyName: true, warrantyStatus: true,
      manualProductName: true, manualProductModel: true, sentToCompanyDate: true, receivedFromCompanyDate: true, returnedToCompanyDate: true,
      product: { select: { name: true, model: true } }, supplier: { select: { name: true } }, customer: { select: { id: true, name: true } },
      returnNote: { select: { baseAmount: true, status: true } },
    },
  });
  return summarizeSentToCompany(jobs, todayInBusinessTimezone());
}

type SentJob = Pick<ServiceJob, 'id' | 'quantity' | 'serialNumber' | 'status' | 'companyName' | 'warrantyStatus' | 'manualProductName' | 'manualProductModel'
  | 'sentToCompanyDate' | 'receivedFromCompanyDate' | 'returnedToCompanyDate'> & {
  product: { name: string; model: string | null } | null; supplier: { name: string } | null; customer: { id: string; name: string };
  returnNote: { baseAmount: Decimal; status: SupplierTransactionStatus } | null;
};
const WARRANTY_WORDS = { UNDER_WARRANTY: 'Under warranty', NO_WARRANTY: 'Paid repair', UNKNOWN: 'Not checked' };

export function summarizeSentToCompany(jobs: SentJob[], today: string) {
  const day = (value: Date | null) => (value ? prismaDateToBusinessDate(value) : null);
  const credits: Decimal[] = [];
  const rows = jobs.map((job) => {
    const sent = day(job.sentToCompanyDate), back = day(job.receivedFromCompanyDate);
    // Days are counted only while the company still holds the product, or up to the day it came back.
    const until = back ?? (job.status === 'SENT_TO_COMPANY' ? today : null);
    // A debit note removed from the supplier's account is no longer credit.
    const credit = job.returnNote?.status === SupplierTransactionStatus.ACTIVE ? job.returnNote.baseAmount : null;
    if (credit) credits.push(credit);
    const product = job.product ?? { name: job.manualProductName, model: job.manualProductModel };
    return {
      id: job.id, company: { name: job.supplier?.name ?? job.companyName ?? 'No company written' },
      item: { name: product.name, model: product.model, serialNumber: job.serialNumber }, quantity: job.quantity, customer: job.customer,
      sentOn: sent ?? day(job.returnedToCompanyDate), backOn: back, daysOut: sent && until ? differenceInDays(sent, until) : null,
      warranty: WARRANTY_WORDS[job.warrantyStatus], statusLabel: SERVICE_STATUS_LABELS[job.status], debitNote: credit ? money(credit) : null,
    };
  }).sort((left, right) => left.company.name.localeCompare(right.company.name) || String(right.sentOn).localeCompare(String(left.sentOn)));
  const units = (list: { quantity: number }[]) => list.reduce((sum, row) => sum + row.quantity, 0);
  return {
    summary: {
      count: rows.length, units: units(rows), stillThere: units(jobs.filter((job) => job.status === 'SENT_TO_COMPANY')),
      returnedForCredit: units(jobs.filter((job) => job.returnedToCompanyDate)), debitNotes: money(total(credits)),
    },
    rows,
  };
}

// ---------------------------------------------------------------- CSV

type CsvCell = string | number | boolean | null | undefined;
const name = (value: unknown) => (value as { name?: string } | null)?.name;
const sku = (value: unknown) => (value as { sku?: string | null } | null)?.sku;

export const ERP_CSV: Record<ErpReportSlice, { headers: string[]; values: (row: Record<string, unknown>) => CsvCell[] }> = {
  'sales-summary': { headers: ['Date', 'Orders', 'Gross sales', 'Returns', 'Net sales', 'Collected', 'Left unpaid'], values: (r) => [r.date as string, r.orderCount as number, r.grossSales as string, r.returns as string, r.netSales as string, r.collected as string, r.leftUnpaid as string] },
  'sales-by-product': { headers: ['SKU', 'Product', 'Units sold', 'Units returned', 'Net units', 'Sales ex VAT', 'VAT', 'Returns', 'Net sales', 'Average price'], values: (r) => [sku(r.product), name(r.product), r.unitsSold as number, r.unitsReturned as number, r.netUnits as number, r.salesExVat as string, r.vat as string, r.returns as string, r.netSales as string, r.averagePrice as string | null] },
  'sales-by-customer': { headers: ['Customer', 'Phone', 'Orders', 'Sales (USD)', 'Paid at sale (USD)', 'Owed at sale (USD)', 'Owed now (USD)', 'Last order', 'Share %'], values: (r) => [name(r.customer), (r.customer as { phone?: string | null }).phone, r.orderCount as number, r.sales as string, r.paid as string, r.stillOwed as string, r.owedNow as string, r.lastOrderDate as string, r.shareOfSales as string | null] },
  'cash-flow': { headers: ['Date', 'Customer payments', 'Supplier payments', 'Customer refunds', 'Money in', 'Money out', 'Net cash flow', 'Cumulative net'], values: (r) => [r.date as string, r.customerPayments as string, r.supplierPayments as string, r.customerRefunds as string, r.moneyIn as string, r.moneyOut as string, r.netCashFlow as string, r.cumulativeNet as string] },
  profit: { headers: ['Row type', 'SKU', 'Product', 'Net units', 'Net sales ex VAT (USD)', 'Unit cost (USD)', 'Cost of goods (USD)', 'Gross profit (USD)', 'Margin %', 'Cost basis', 'Estimated lines', 'Estimated sales value (USD)', 'Loss (USD)'], values: (r) => [r.rowKind as string ?? 'SALES', sku(r.product), name(r.product), r.netUnits as number, r.netSales as string, r.unitCost as string | null, r.costOfGoods as string | null, r.grossProfit as string | null, r.marginPercent as string | null, r.costBasis as string, r.estimatedLineCount as number, r.estimatedSalesValue as string, r.lossAmountUsd as string | null] },
  'inventory-valuation': { headers: ['Branch / location', 'SKU', 'Product', 'Units', 'Unit cost (USD)', 'Stock value (USD)', 'Unit price (USD)', 'Retail value (USD)', 'Cost basis'], values: (r) => [r.branchName as string, sku(r.product), name(r.product), r.onHand as number, r.unitCost as string | null, r.stockValue as string | null, r.unitPrice as string | null, r.retailValue as string | null, r.costBasis as string] },
  'inventory-low-stock': { headers: ['SKU', 'Product', 'On hand', 'Reorder level', 'Sold in period', 'Suggested order', 'Estimated cost', 'Status'], values: (r) => [sku(r.product), name(r.product), r.onHand as number, r.reorderLevel as number, r.soldInPeriod as number, r.suggestedOrder as number, r.estimatedCost as string | null, r.status as string] },
  'suppliers-paid': { headers: ['Supplier', 'Phone', 'Opening balance', 'Billed', 'Paid', 'Credits', 'Balance now', 'Payments', 'Last payment'], values: supplierCsv },
  'suppliers-not-paid': { headers: ['Supplier', 'Phone', 'Opening balance', 'Billed', 'Paid', 'Credits', 'Balance now', 'Payments', 'Last payment'], values: supplierCsv },
  'products-sent-to-company': { headers: ['Company', 'Product', 'Model', 'Serial number', 'Quantity', 'Customer', 'Date sent', 'Date back', 'Days out', 'Warranty', 'Status', 'Debit note (USD)'], values: (r) => { const item = r.item as { name: string; model: string | null; serialNumber: string | null }; return [name(r.company), item.name, item.model, item.serialNumber, r.quantity as number, name(r.customer), r.sentOn as string, r.backOn as string | null, r.daysOut as number | null, r.warranty as string, r.statusLabel as string, r.debitNote as string | null]; } },
};

function supplierCsv(r: Record<string, unknown>): CsvCell[] {
  const supplier = r.supplier as { name: string; phone: string };
  return [supplier.name, supplier.phone, r.openingBalance as string, r.billed as string, r.paid as string, r.credits as string, r.closingBalance as string, r.paymentCount as number, r.lastPaymentDate as string | null];
}
