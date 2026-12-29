import { paymentBookRelief } from '../../financial/domain/fx-settlement';
import { managementProfit } from './management-profit';
import { settlementCredits } from '../../financial/domain/settlement-credits';
import { branchFields, branchLabel } from '../../branches/branch-breakdown';
import { CollectionsService } from '../../financial/collections/collections.service';
import { withEnvelopeBranchBreakdown } from '../../branches/branch-breakdown';
import { type BranchScope } from '../../branches/branch-scope';
import { Currency, StockMovementType, SupplierReceivingItemStatus, SupplierReceivingStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import {
  calculateDebtBalance, calculateInstallmentBalance, isPaymentAllocationVoided, toBaseAmount,
  moneyToApiString,
  parseBusinessDate,
  prismaDateToBusinessDate,
  splitBusinessDate,
  subtractMoney,
  sumMoney,
  todayInBusinessTimezone,
  ZERO_MONEY,
} from '../../financial';
import { addDays, differenceInDays } from '../../dashboard/shared/dashboard-range';
import { ReceivablesService } from '../../financial/receivables/receivables.service';
import { SuppliersRepository } from '../../suppliers/suppliers/suppliers.repository';
import { SupplierPayablesService } from '../../suppliers/payables/supplier-payables.service';
import { ReportsMetricsService } from '../metrics/reports-metrics.service';
import { MonthlyDebtsService } from '../monthly-debts/monthly-debts.service';
import { buildCsv, type CsvValue } from '../shared/csv';
import { buildAgingRows, summariseAging } from '../shared/receivables-aging';
import { resolveReportsPeriod } from '../shared/reports-period';
import { ReportRowsRepository } from './report-rows.repository';
import { categoryPath } from '../../categories/category-hierarchy';
import type { ReportSlice } from './report-rows.types';
import { ERP_CSV, isErpReportSlice, loadErpReport } from './erp-reports';
import { pageOf, type PageRequest, type ReportPagination } from './report-pages';
import type { ReportRowsQueryInput } from './report-rows.validator';

interface ReportRowsOptions { businessDate?: string; generatedAt?: Date }

/** Payment gap beyond which a balance reads as genuinely stale, not merely late. */
const STALE_PAYMENT_DAYS = 60;
/** Balance at or above which a customer is called out regardless of payment behaviour. */
const HIGH_BALANCE = new Decimal('500.00');
const CATEGORY_REPORTS = new Set<ReportSlice>(['products-bought', 'products-cost-changes', 'inventory-movements', 'inventory-reconciliation', 'inventory-valuation', 'inventory-low-stock']);

export interface CustomerMovementRow {
  advanceReceived?: string;
  advancesApplied?: string;
  advanceHeld?: { USD: string; LBP: string };
  branchId?:string; branchName?:string;
  customer: { id: string; name: string; phone: string };
  openingBalance: string;
  newDebt: string;
  returnCredits?: string;
  paidInPeriod: string;
  closingBalance: string;
  paymentCount: number;
  unpaidDebtCount: number;
  lastPaymentDate: string | null;
  daysSinceLastPayment: number | null;
  riskLabels: string[];
}

export class ReportRowsService {
  static async get(slice: ReportSlice, query: ReportRowsQueryInput, options: ReportRowsOptions = {}, scope: BranchScope) {
    // A page is the PC screen's read: it never shows the per-branch copy of the report,
    // so that copy (the whole calculation again for each branch) is not made.
    if (CATEGORY_REPORTS.has(slice) || query.pageSize) return this.calculateGet(slice, query, options, scope);
    return withEnvelopeBranchBreakdown(scope, scope => this.calculateGet(slice, query, options, scope));
  }

  static async calculateGet(slice: ReportSlice, query: ReportRowsQueryInput, options: ReportRowsOptions = {}, scope: BranchScope) {
    const businessDate = options.businessDate ?? todayInBusinessTimezone();
    const period = resolveReportsPeriod(query, businessDate);
    const generatedAt = (options.generatedAt ?? new Date()).toISOString();
    // The profit statement is a fixed set of lines, so it is never cut into pages.
    const request = query.pageSize && slice !== 'management-profit-loss' ? { page: query.page ?? 1, pageSize: query.pageSize } : undefined;
    const loaded = slice === 'suppliers-aging'
      ? { ...await SupplierPayablesService.get(businessDate, scope), operationalSnapshot: true }
      : await this.load(slice, period, scope, businessDate, request);
    const payload = request && !('pagination' in loaded) ? cutPage(loaded, request) : loaded;
    const classifications = CATEGORY_REPORTS.has(slice) && payload.rows.length
      ? await ReportRowsRepository.productCategories([...new Set(payload.rows.map((row) => reportProductId(row)).filter((id): id is string => Boolean(id)))])
      : [];
    const byId = new Map(classifications.map((row) => [row.id, row]));
    const data = CATEGORY_REPORTS.has(slice) ? { ...payload, categorySource: 'CURRENT_CATALOGUE' as const, rows: payload.rows.map((row) => {
      const product = byId.get(reportProductId(row) ?? '');
      return { ...row, categoryId: product?.categoryId ?? null, categoryPath: product?.category ? categoryPath(product.category) : null };
    }) } : payload;
    return {
      meta: { ...period, generatedAt, currency: 'USD' as const, branchScope: {...scope} },
      data: CATEGORY_REPORTS.has(slice) ? {...data, inventoryScope: slice.startsWith('inventory-') && scope.mode === 'single' ? 'branch' as const : 'all-branches' as const} : data,
    };
  }

  static async exportCsv(slice: ReportSlice, query: ReportRowsQueryInput, options: ReportRowsOptions = {}, scope: BranchScope) {
    const report = await this.get(slice, query, options, scope);
    const data = report.data as typeof report.data & {inTransit?: Array<{productId: string; product: unknown; quantity: number; stockValue: string | null; unitCost: string | null; costBasis: string}>;
      losses?: {rows: Array<{productId: string | null; kind: string; amountUsd: string; costBasis: string}>}; costBasis?: string};
    const rows = [...data.rows] as Array<Record<string, unknown>>;
    if (slice === 'inventory-valuation') rows.push(...(data.inTransit ?? []).map(line => ({...line,
      branchName: 'In transit / قيد النقل', location: 'TRANSIT', onHand: line.quantity})));
    if (slice === 'profit') rows.push(...(data.losses?.rows ?? []).map(loss => ({rowKind: 'LOSS', productId: loss.productId,
      product: {name: loss.kind}, costBasis: loss.costBasis, lossAmountUsd: loss.amountUsd})));
    const definition = csvDefinition(slice, rows);
    const scopeLabel = isErpReportSlice(slice) ? await branchLabel(scope) : null;
    const headers = CATEGORY_REPORTS.has(slice) ? definition.headers : ['Branch', ...definition.headers];
    const csvRows = CATEGORY_REPORTS.has(slice) ? definition.rows : definition.rows.map((row, index) => [(rows[index].branchName as string) ?? scopeLabel, ...row]);
    const metadata = isErpReportSlice(slice) ? [report.meta.currency, report.meta.from, report.meta.to, scopeLabel, data.costBasis ?? 'ACTUAL'] : [];
    return {
      filename: `${slice}-${report.meta.from}-to-${report.meta.to}.csv`,
      csv: buildCsv(metadata.length ? [...headers, 'Currency', 'Period from', 'Period to', 'Branch scope', 'Report cost basis'] : headers,
        csvRows.map(row => [...row, ...metadata])),
    };
  }

  /**
   * Per-customer movement across the period: what they owed at the start, what
   * they took on, what they paid, and where they ended.
   *
   * Opening and closing balances come from the existing debt-snapshot service —
   * the single authority for "what was outstanding at a cutoff", including
   * installment plans — rather than being recomputed here. New debt and
   * payments come from the same service's activity view, so this report can
   * never disagree with the Customer Debts report about the same customer.
   */
  static async customerMovements(period: ReturnType<typeof resolveReportsPeriod>, scope: BranchScope): Promise<CustomerMovementRow[]> {
    const dayBeforePeriod = addDays(parseBusinessDate(period.from), -1);
    const snapshotQuery = {
      month: period.from.slice(0, 7), mode: 'SNAPSHOT' as const, includeZero: true,
      includeCancelled: false, overdueOnly: false, page: 1, limit: 10000,
      sortBy: 'OUTSTANDING' as const, sortOrder: 'DESC' as const,
    };
    const [opening, closing, activity, handedBack] = await Promise.all([
      MonthlyDebtsService.getDebtReportForRange(snapshotQuery, dayBeforePeriod, dayBeforePeriod, scope),
      MonthlyDebtsService.getDebtReportForRange(snapshotQuery, period.from, period.to, scope),
      MonthlyDebtsService.getFinancialActivityForRange(
        { month: period.from.slice(0, 7), page: 1, limit: 10000 }, period.from, period.to, scope),
      ReportRowsRepository.depositsHandedBack(period, scope),
    ]);

    const handedBackIds = new Set(handedBack);
    const openingByCustomer = new Map(opening.rows.map((row) => [row.customer.id, row]));
    const closingByCustomer = new Map(closing.rows.map((row) => [row.customer.id, row]));
    const emptyMovement = () => ({ newDebt: ZERO_MONEY, paid: ZERO_MONEY, paymentCount: 0, returnCredits: ZERO_MONEY, advanceReceived: ZERO_MONEY, advancesApplied: ZERO_MONEY });
    const activityByCustomer = new Map<string, ReturnType<typeof emptyMovement>>();
    for (const item of activity.items) {
      if (!item.customer || (item.type === 'PAYMENT_RECEIVED' && handedBackIds.has(item.id))) continue;
      const entry = activityByCustomer.get(item.customer.id) ?? emptyMovement();
      if (item.type === 'PAYMENT_RECEIVED') {
        entry.paid = sumMoney([entry.paid, new Decimal(item.amount)]);
        entry.paymentCount += 1;
      } else if (item.type === 'SALES_RETURN') {
        entry.returnCredits = subtractMoney(entry.returnCredits, item.amount);
      } else if (item.type === 'ADVANCE_RECEIVED') {
        entry.advanceReceived = entry.advanceReceived.plus(item.amount);
      } else if (item.type === 'ADVANCE_APPLIED') {
        entry.advancesApplied = entry.advancesApplied.plus(item.amount);
      } else if (item.type === 'DEBT_CREATED' || item.type === 'INSTALLMENT_PLAN_CREATED') {
        entry.newDebt = sumMoney([entry.newDebt, new Decimal(item.amount)]);
      }
      activityByCustomer.set(item.customer.id, entry);
    }

    const customerIds = new Set([...openingByCustomer.keys(), ...closingByCustomer.keys(), ...activityByCustomer.keys()]);
    const rows: CustomerMovementRow[] = [];

    for (const customerId of customerIds) {
      const closingRow = closingByCustomer.get(customerId);
      const openingRow = openingByCustomer.get(customerId);
      const customer = closingRow?.customer ?? openingRow?.customer
        ?? activity.items.find((item) => item.customer?.id === customerId)?.customer;
      if (!customer) continue;

      const entry = activityByCustomer.get(customerId) ?? emptyMovement();
      const openingBalance = new Decimal(openingRow?.totalOutstanding ?? '0.00');
      const closingBalance = new Decimal(closingRow?.totalOutstanding ?? '0.00');
      // Without a payment that counts in this period, the last one is from before it.
      const lastPaymentDate = (entry.paymentCount > 0 ? closingRow?.lastPaymentDate : null) ?? openingRow?.lastPaymentDate ?? null;
      const daysSinceLastPayment = lastPaymentDate ? differenceInDays(lastPaymentDate, period.to) : null;

      // A customer with nothing owed and no activity is not part of this story.
      const advanceHeld = closingRow?.advanceHeld;
      const hasAdvanceHeld = advanceHeld && (new Decimal(advanceHeld.USD).gt(0) || new Decimal(advanceHeld.LBP).gt(0));
      if (closingBalance.equals(ZERO_MONEY) && openingBalance.equals(ZERO_MONEY) && entry.paymentCount === 0 && entry.returnCredits.equals(ZERO_MONEY)
        && entry.advancesApplied.eq(0) && entry.advanceReceived.eq(0) && !hasAdvanceHeld) continue;

      rows.push({
        ...branchFields(closingRow ?? openingRow ?? activity.items.find(item => item.customer?.id === customerId) ?? {}),
        customer,
        openingBalance: moneyToApiString(openingBalance),
        newDebt: moneyToApiString(entry.newDebt),
        ...(!entry.advanceReceived.eq(0) ? { advanceReceived: moneyToApiString(entry.advanceReceived) } : {}),
        ...(!entry.advancesApplied.eq(0) ? { advancesApplied: moneyToApiString(entry.advancesApplied) } : {}),
        ...(hasAdvanceHeld ? { advanceHeld } : {}),
        ...(entry.returnCredits.greaterThan(ZERO_MONEY) ? { returnCredits: moneyToApiString(entry.returnCredits) } : {}),
        paidInPeriod: moneyToApiString(entry.paid),
        closingBalance: moneyToApiString(closingBalance),
        paymentCount: entry.paymentCount,
        unpaidDebtCount: (closingRow?.activeDebtCount ?? 0) + (closingRow?.activePlanCount ?? 0),
        lastPaymentDate,
        daysSinceLastPayment,
        riskLabels: riskLabelsFor({ entry, openingBalance, closingBalance, daysSinceLastPayment, lastPaymentDate }),
      });
    }

    return rows.sort((left, right) =>
      new Decimal(right.closingBalance).comparedTo(left.closingBalance)
      || left.customer.name.localeCompare(right.customer.name));
  }

  /**
   * Who still has to be chased for this period: they owed before it began (so
   * someone added during it waits for the next one), have paid nothing from
   * its first day until now, and still owe today. Nobody is here and in Who paid.
   */
  private static async customersWhoDidNotPay(period: ReturnType<typeof resolveReportsPeriod>, scope: BranchScope, businessDate: string) {
    const today = parseBusinessDate(businessDate);
    const [movements, payers, owingNow] = await Promise.all([
      this.customerMovements(period, scope),
      ReportRowsRepository.customersPaidSince(period.from, scope),
      // A period still running already ends with today's balances.
      period.to >= today ? null : MonthlyDebtsService.getDebtReportForRange({
        month: today.slice(0, 7), mode: 'SNAPSHOT', includeZero: false, includeCancelled: false,
        overdueOnly: false, page: 1, limit: 10000, sortBy: 'OUTSTANDING', sortOrder: 'DESC',
      }, today, today, scope),
    ]);
    const paid = new Set(payers);
    const owing = owingNow && new Set(owingNow.rows.map((row) => row.customer.id));
    return movements.filter((row) => row.paymentCount === 0 && !paid.has(row.customer.id)
      && new Decimal(row.openingBalance).greaterThan(ZERO_MONEY)
      && new Decimal(row.closingBalance).greaterThan(ZERO_MONEY)
      && (!owing || owing.has(row.customer.id)));
  }

  /** Old summary keys for phones on the pre-7419b4d8 bundle (OTA on hold); remove after the next OTA. */
  private static legacyMovementSummary(slice: ReportSlice, rows: CustomerMovementRow[]) {
    const total = (key: keyof CustomerMovementRow) =>
      moneyToApiString(sumMoney(rows.map((row) => new Decimal(row[key] as string))));
    return {
      openingBalance: total('openingBalance'),
      newDebt: total('newDebt'),
      returnCredits: moneyToApiString(sumMoney(rows.map((row) => row.returnCredits ?? ZERO_MONEY))),
      advanceReceived: moneyToApiString(sumMoney(rows.map(row => row.advanceReceived ?? ZERO_MONEY))),
      advancesApplied: moneyToApiString(sumMoney(rows.map(row => row.advancesApplied ?? ZERO_MONEY))),
      paidInPeriod: total('paidInPeriod'),
      closingBalance: total('closingBalance'),
      ...(slice === 'customers-paid'
        ? { paymentCount: rows.reduce((sum, row) => sum + row.paymentCount, 0) }
        : { withOldBalance: rows.filter((row) => row.riskLabels.includes('OLD_UNPAID_BALANCE')).length }),
    };
  }

  private static async load(slice: ReportSlice, period: ReturnType<typeof resolveReportsPeriod>, scope: BranchScope, businessDate: string, request?: PageRequest) {
    if (slice === 'management-profit-loss') return managementProfit(period, scope);
    if (slice === 'collections-follow-up') return CollectionsService.monthlyReport(period.from, period.to, scope);
    if (isErpReportSlice(slice)) return loadErpReport(slice, period, scope);
    if (slice === 'customers-new') {
      const paged = request && pageOf(request, await ReportRowsRepository.newCustomersCount(period, scope));
      const records = await ReportRowsRepository.newCustomers(period, scope, paged?.window);
      const rows = records.map((record) => ({
        ...branchFields(record), id: record.id, name: record.name, phone: record.phone, isActive: record.isActive,
        createdOn: prismaDateToBusinessDate(record.createdAt),
      }));
      return { summary: { count: paged?.pagination.totalRows ?? rows.length }, rows, ...paginated(paged) };
    }

    if (slice === 'customers-debts') {
      const report = await MonthlyDebtsService.getDebtReportForRange({
        month: period.from.slice(0, 7), mode: 'SNAPSHOT', includeZero: false,
        includeCancelled: false, overdueOnly: false, page: 1, limit: 10000,
        sortBy: 'OUTSTANDING', sortOrder: 'DESC',
      }, period.from, period.to, scope);
      return { summary: report.summary, rows: report.rows };
    }

    if (slice === 'customers-payments') {
      const totals = request && await ReportRowsRepository.customerPaymentsTotals(period, scope);
      const paged = request && totals && pageOf(request, totals._count._all);
      const records = await ReportRowsRepository.customerPayments(period, scope, paged?.window);
      const rows = records.map((record) => ({
        ...branchFields(record), id: record.id, customer: record.customer, amount: moneyToApiString(record.totalAmount, record.currency),
        currency: record.currency, exchangeRate: record.exchangeRate?.toFixed(6) ?? '1.000000',
        baseAmount: moneyToApiString(record.baseAmount ?? record.totalAmount), sourceSalesOrder: record.salesOrder ?? null,
        paymentDate: prismaDateToBusinessDate(record.paymentDate), paymentMethod: record.paymentMethod,
        reference: record.reference, notes: record.notes, receivedBy: record.createdBy,
      }));
      const summary = totals
        ? { count: totals._count._all, totalAmount: moneyToApiString(totals._sum.baseAmount ?? ZERO_MONEY) }
        : { count: rows.length, totalAmount: moneyToApiString(sumMoney(records.map((record) => record.baseAmount ?? record.totalAmount))) };
      return { summary, rows, ...paginated(paged) };
    }

    if (slice === 'customers-aging') {
      const nextDay = nextDayAfter(period.to);
      const debts = await ReportRowsRepository.openDebtsAsOf(nextDay, scope);
      const rows = buildAgingRows(debts, period.to, nextDay);
      return { summary: { ...summariseAging(rows), asOf: period.to, scope: 'STANDARD_DEBTS_ONLY' }, rows };
    }

    if (slice === 'customers-not-paid' || slice === 'customers-paid') {
      const movements = slice === 'customers-paid'
        ? (await this.customerMovements(period, scope)).filter(row => row.paymentCount > 0)
        : await this.customersWhoDidNotPay(period, scope, businessDate);
      const rows = movements
        .map(row => {
          const paid = new Decimal(row.paidInPeriod);
          const remaining = Decimal.max(new Decimal(row.closingBalance), ZERO_MONEY);
          return {
            // Legacy movement fields kept for phones on the pre-7419b4d8 bundle (OTA on hold),
            // which still render Opening/Paid/Closing from these keys; remove after the next OTA.
            ...row,
            customer: row.customer, ...branchFields(row),
            paid: moneyToApiString(paid), remaining: moneyToApiString(remaining),
            total: moneyToApiString(sumMoney([paid, remaining])), lastPaymentDate: row.lastPaymentDate,
            ...(slice === 'customers-paid' ? { status: remaining.equals(ZERO_MONEY) ? 'PAID_IN_FULL' : 'PARTLY_PAID' } : {}),
          };
        })
        .sort((left, right) => new Decimal(right.remaining).comparedTo(left.remaining) || left.customer.name.localeCompare(right.customer.name));
      const total = (key: 'paid' | 'remaining' | 'total') => moneyToApiString(sumMoney(rows.map(row => row[key])));
      return {
        summary: {
          ...this.legacyMovementSummary(slice, rows),
          count: rows.length, remaining: total('remaining'),
          ...(slice === 'customers-paid' ? { total: total('total'), paid: total('paid') } : {}),
        },
        rows,
      };
    }

    if (slice === 'products-bought') {
      const [records, soldByProduct] = await Promise.all([
        ReportRowsRepository.receivedProducts(period),
        ReportRowsRepository.soldQuantityByProduct(period),
      ]);
      const rows = records.map((record) => {
        const reversed = record.status === SupplierReceivingItemStatus.REVERSED
          || record.receiving.status === SupplierReceivingStatus.VOIDED;
        return {
          itemId: record.id,
          product: record.product,
          sku: record.product.sku,
          barcode: record.product.barcode,
          currentStock: record.product.stockQuantity,
          supplier: record.receiving.supplier,
          receivingId: record.receiving.id,
          referenceNumber: record.receiving.referenceNumber,
          receivedOn: prismaDateToBusinessDate(record.receiving.receivedOn),
          receivedBy: record.receiving.receivedBy,
          quantity: record.quantity,
          // A reversed line still appears, marked, so a reader sees the receipt
          // was undone rather than finding it silently absent.
          status: reversed ? 'REVERSED' as const : 'ACTIVE' as const,
          receivingStatus: record.receiving.status,
          linkedDebt: record.receiving.transactions[0]
            ? { id: record.receiving.transactions[0].id, amount: moneyToApiString(record.receiving.transactions[0].amount) }
            : null,
          soldInPeriod: soldByProduct.get(record.product.id) ?? 0,
        };
      });
      const active = rows.filter((row) => row.status === 'ACTIVE');
      const unitsByProduct = new Map<string, { name: string; sku: string; units: number }>();
      const unitsBySupplier = new Map<string, { name: string; units: number }>();
      for (const row of active) {
        const product = unitsByProduct.get(row.product.id) ?? { name: row.product.name, sku: row.sku, units: 0 };
        unitsByProduct.set(row.product.id, { ...product, units: product.units + row.quantity });
        if (row.supplier) {
          const supplier = unitsBySupplier.get(row.supplier.id) ?? { name: row.supplier.name, units: 0 };
          unitsBySupplier.set(row.supplier.id, { ...supplier, units: supplier.units + row.quantity });
        }
      }
      return {
        summary: {
          count: rows.length,
          activeLines: active.length,
          reversedLines: rows.length - active.length,
          distinctProducts: unitsByProduct.size,
          totalUnits: active.reduce((total, row) => total + row.quantity, 0),
          receivedNotSold: active.filter((row) => row.soldInPeriod === 0).length,
          // Quantities only. Receiving carries no cost, so this report never
          // claims a purchase value.
          valuation: 'NOT_AVAILABLE' as const,
          topProducts: rank(unitsByProduct, (entry) => ({ name: entry.name, sku: entry.sku, units: entry.units })),
          topSuppliers: rank(unitsBySupplier, (entry) => ({ name: entry.name, units: entry.units })),
        },
        rows,
      };
    }

    if (slice === 'products-cost-changes') {
      const records = await ReportRowsRepository.productCostChanges(period);
      const rows = records.map((record) => {
        const currency = record.priceCurrency === Currency.LBP ? Currency.LBP : Currency.USD;
        const oldCost = record.oldCost == null ? null : moneyToApiString(record.oldCost, currency);
        const newCost = record.newCost == null ? null : moneyToApiString(record.newCost, currency);
        const percentageChange = oldCost && newCost && !new Decimal(oldCost).equals(ZERO_MONEY)
          ? new Decimal(newCost).minus(oldCost).div(oldCost).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
          : null;
        return {
          id: record.auditId,
          changedAt: record.changedAt.toISOString(),
          product: { id: record.productId, name: record.productName, sku: record.productSku },
          oldCost,
          newCost,
          oldSellingPrice: record.oldSellingPrice == null ? null : moneyToApiString(record.oldSellingPrice, currency),
          newSellingPrice: record.newSellingPrice == null ? null : moneyToApiString(record.newSellingPrice, currency),
          sellingPriceSource: record.sellingPriceSource,
          sellingPriceChanged: record.sellingPriceChanged ?? false,
          priceCurrency: currency,
          percentageChange,
          source: record.costSource === 'SUPPLIER_PURCHASE' ? 'SUPPLIER_PURCHASE' as const : 'MANUAL' as const,
          supplierTransactionId: record.supplierTransactionId,
          supplierReceivingId: record.supplierReceivingId,
          receiptNumber: record.receiptNumber,
          changedBy: { fullName: record.changedByName, username: record.changedByUsername },
          reason: record.reason,
        };
      });
      return {
        summary: {
          count: rows.length,
          increases: rows.filter((row) => row.oldCost != null && row.newCost != null && new Decimal(row.newCost).greaterThan(row.oldCost)).length,
          decreases: rows.filter((row) => row.oldCost != null && row.newCost != null && new Decimal(row.newCost).lessThan(row.oldCost)).length,
          fromPurchases: rows.filter((row) => row.source === 'SUPPLIER_PURCHASE').length,
        },
        rows,
      };
    }

    if (slice === 'suppliers-debts') {
      const totals = request && await ReportRowsRepository.supplierTransactionsTotals(period, scope);
      const paged = request && totals && pageOf(request, totals.reduce((count, group) => count + group._count._all, 0));
      const records = await ReportRowsRepository.supplierTransactions(period, scope, paged?.window);
      const amounts = (direction: 'INCREASE_OWED' | 'DECREASE_OWED') => sumMoney(totals
        ? totals.filter((group) => group.direction === direction).map((group) => group._sum.baseAmount ?? ZERO_MONEY)
        : records.filter((record) => record.direction === direction).map((record) => record.baseAmount));
      const increased = amounts('INCREASE_OWED');
      const decreased = amounts('DECREASE_OWED');
      const rows = records.map(({branch, baseAmount: _baseAmount, ...record}) => ({
        ...record, branchName:branch?.name, amount: moneyToApiString(record.amount),
        transactionDate: prismaDateToBusinessDate(record.transactionDate),
      }));
      return {
        summary: {
          count: paged?.pagination.totalRows ?? rows.length,
          increased: moneyToApiString(increased),
          decreased: moneyToApiString(decreased),
          netChange: moneyToApiString(subtractMoney(increased, decreased)),
        },
        rows,
        ...paginated(paged),
      };
    }

    if (slice === 'suppliers-receiving') {
      const totals = request && await ReportRowsRepository.supplierReceivingsTotals(period, scope);
      const paged = request && totals && pageOf(request, totals.reduce((count, group) => count + group._count._all, 0));
      const records = await ReportRowsRepository.supplierReceivings(period, scope, paged?.window);
      const rows = records.map((record) => ({
        ...branchFields(record), id: record.id, referenceNumber: record.referenceNumber,
        receivedOn: prismaDateToBusinessDate(record.receivedOn), status: record.status,
        supplier: record.supplier, receivedBy: record.receivedBy,
        lineCount: record.items.length,
        totalQuantity: record.items.reduce((total, item) => total + item.quantity, 0),
        linkedDebt: record.transactions[0] ? {
          id: record.transactions[0].id, amount: moneyToApiString(record.transactions[0].amount),
        } : null,
      }));
      const inState = (status: string) => totals
        ? totals.find((group) => group.status === status)?._count._all ?? 0
        : rows.filter((row) => row.status === status).length;
      return { summary: { count: paged?.pagination.totalRows ?? rows.length, posted: inState('POSTED'), voided: inState('VOIDED') }, rows, ...paginated(paged) };
    }

    if (slice === 'sales-orders') {
      // The order count of the totals is the length of the list: same dates, same statuses.
      const metrics = await ReportsMetricsService.get(period, scope);
      const paged = request && pageOf(request, metrics.sales.orderCount);
      const records = await ReportRowsRepository.salesOrders(period, scope, paged?.window);
      const rows = records.map(serializeSalesOrder);
      return { summary: metrics.sales, rows, ...paginated(paged) };
    }

    if (slice === 'sales-unpaid') {
      const records = await ReportRowsRepository.unpaidSalesOrders(scope);
      const rows = records.map((record) => {
        const balanceInput = (obligation: NonNullable<typeof record.debt> | NonNullable<typeof record.installmentPlan>['installments'][number]) => ({
          allocations: obligation.paymentAllocations.map((allocation) => ({
            amount: paymentBookRelief(allocation),
            isVoided: isPaymentAllocationVoided(allocation),
          })),
          credits: settlementCredits(obligation).map((allocation) => ({ amount: allocation.baseAmount })),
        });
        const remaining = record.debt
          ? calculateDebtBalance({ originalAmount: record.debt.baseOriginalAmount, ...balanceInput(record.debt) }).remainingBalance
          : record.installmentPlan
            ? sumMoney(record.installmentPlan.installments.map((installment) => calculateInstallmentBalance({ amountDue: installment.baseAmountDue, ...balanceInput(installment) }).remainingBalance))
            : Decimal.max(ZERO_MONEY, subtractMoney(record.baseRemainingAmount ?? record.remainingAmount, sumMoney((record.returns ?? []).map((returned) => returned.baseReceivableReliefAmount))));
        const { debt: _debt, installmentPlan: _plan, returns: _returns, ...sale } = record;
        return { ...serializeSalesOrder(sale), remainingAmount: moneyToApiString(remaining) };
      }).filter((row) => new Decimal(row.remainingAmount).greaterThan(ZERO_MONEY));
      return {
        operationalSnapshot: true,
        summary: {
          count: rows.length,
          remainingAmount: moneyToApiString(sumMoney(rows.map((row) => row.remainingAmount))),
        },
        rows,
      };
    }

    if (slice === 'inventory-movements') {
      const totals = request && await ReportRowsRepository.stockMovementsTotals(period, scope);
      const paged = request && totals && pageOf(request, totals.reduce((count, group) => count + group._count._all, 0));
      const records = await ReportRowsRepository.stockMovements(period, scope, paged?.window);
      const rows = records.map((record) => ({
        ...record, branchName: record.branch?.name ?? 'Before branch stock / قبل مخزون الفروع', createdAt: record.createdAt.toISOString(),
      }));
      const movementsByType = Object.fromEntries(Object.values(StockMovementType).map((type) => {
        const group = totals?.find((item) => item.movementType === type);
        const ofType = totals ? [] : records.filter((record) => record.movementType === type);
        return [type, {
          count: totals ? group?._count._all ?? 0 : ofType.length,
          quantityChange: totals ? group?._sum.quantityChange ?? 0 : ofType.reduce((total, record) => total + record.quantityChange, 0),
        }];
      }));
      return { summary: { count: paged?.pagination.totalRows ?? rows.length, movementsByType }, rows, ...paginated(paged) };
    }

    if (slice === 'customers-financial-integrity') {
      const evidence = await ReportRowsRepository.customerFinancialIntegrity(scope);
      const reported = await ReceivablesService.computeReceivableProjections({
        scope,
        customerIds: evidence.map((row) => row.customerId),
      });
      const rows = evidence.map((record) => {
        const obligationTotal = new Decimal(record.obligationTotal);
        const allocationTotal = new Decimal(record.allocationTotal);
        const independentOutstanding = subtractMoney(obligationTotal, allocationTotal);
        const projection = reported.get(record.customerId);
        const reportedOutstanding = new Decimal(projection?.outstanding ?? '0.00');
        const difference = subtractMoney(reportedOutstanding, independentOutstanding);
        const issues: string[] = [];
        if (!projection) issues.push('Customer is missing from the reported receivables projection');
        if (allocationTotal.greaterThan(obligationTotal)) issues.push('Non-voided allocations exceed non-cancelled obligations');
        if (!difference.equals(ZERO_MONEY)) issues.push('Reported outstanding does not match obligations minus allocations');
        return {
          ...branchFields(record), customer: { id: record.customerId, name: record.customerName, phone: record.customerPhone },
          obligationTotal: moneyToApiString(obligationTotal),
          allocationTotal: moneyToApiString(allocationTotal),
          reportedOutstanding: moneyToApiString(reportedOutstanding),
          independentOutstanding: moneyToApiString(independentOutstanding),
          difference: moneyToApiString(difference),
          obligationCount: record.obligationCount,
          allocationCount: record.allocationCount,
          status: issues.length === 0 ? 'OK' as const : 'MISMATCH' as const,
          issues,
        };
      });
      return { operationalSnapshot: true, summary: financialIntegritySummary(rows, 'reportedOutstanding', 'independentOutstanding'), rows };
    }

    if (slice === 'suppliers-financial-integrity') {
      const evidence = await ReportRowsRepository.supplierFinancialIntegrity(scope);
      const reported = await SuppliersRepository.balances(evidence.map((row) => row.supplierId));
      const rows = evidence.map((record) => {
        const increaseTotal = new Decimal(record.increaseTotal);
        const decreaseTotal = new Decimal(record.decreaseTotal);
        const independentBalance = subtractMoney(increaseTotal, decreaseTotal);
        const balance = reported.get(record.supplierId);
        const reportedBalance = subtractMoney(balance?.increase ?? '0.00', balance?.decrease ?? '0.00');
        const difference = subtractMoney(reportedBalance, independentBalance);
        const issues: string[] = [];
        if (!difference.equals(ZERO_MONEY)) issues.push('Reported balance does not match active increases minus active decreases');
        return {
          ...branchFields(record), supplier: { id: record.supplierId, name: record.supplierName, phone: record.supplierPhone },
          increaseTotal: moneyToApiString(increaseTotal),
          decreaseTotal: moneyToApiString(decreaseTotal),
          reportedBalance: moneyToApiString(reportedBalance),
          independentBalance: moneyToApiString(independentBalance),
          difference: moneyToApiString(difference),
          transactionCount: record.transactionCount,
          status: issues.length === 0 ? 'OK' as const : 'MISMATCH' as const,
          issues,
        };
      });
      return { operationalSnapshot: true, summary: financialIntegritySummary(rows, 'reportedBalance', 'independentBalance'), rows };
    }

    const records = await ReportRowsRepository.receivingReconciliation(period, scope);
    const rows = records.flatMap((receiving) => receiving.items.map((item) => {
      const issues = reconciliationIssues(receiving, item);
      return {
        receivingId: receiving.id, referenceNumber: receiving.referenceNumber,
        receivedOn: prismaDateToBusinessDate(receiving.receivedOn), receivingStatus: receiving.status,
        supplier: receiving.supplier, itemId: item.id, productId: item.productId,
        productName: item.product.name, sku: item.product.sku, quantity: item.quantity,
        itemStatus: item.status, movementId: item.stockMovement.id,
        reversalMovementId: item.reversalStockMovement?.id ?? null,
        status: issues.length === 0 ? 'OK' as const : 'MISMATCH' as const, issues,
      };
    }));
    return { summary: { count: rows.length, ok: rows.filter((row) => row.status === 'OK').length, mismatches: rows.filter((row) => row.status === 'MISMATCH').length }, rows };
  }
}

function paginated(paged: { pagination: ReportPagination } | undefined) {
  return paged ? { pagination: paged.pagination } : {};
}

/** A calculated list: the totals already cover every row, so only the rows are cut. */
function cutPage<T extends { rows: unknown[] }>(payload: T, request: PageRequest) {
  const { pagination, window } = pageOf(request, payload.rows.length);
  return { ...payload, rows: payload.rows.slice(window.skip, window.skip + window.take) as T['rows'], pagination };
}

// Reports classify products from the current catalogue, never from monetary snapshots.
type SalesOrderRowRecord =
  | Awaited<ReturnType<typeof ReportRowsRepository.salesOrders>>[number]
  | Omit<Awaited<ReturnType<typeof ReportRowsRepository.unpaidSalesOrders>>[number], 'debt' | 'installmentPlan' | 'returns'>;

function serializeSalesOrder(record: SalesOrderRowRecord) {
  const {branch, ...fields} = record;
  return {
    ...fields, branchName:branch.name, orderDate: prismaDateToBusinessDate(record.orderDate),
    totalAmount: moneyToApiString(record.baseTotalAmount ?? record.totalAmount), paidAmount: moneyToApiString(record.basePaidAmount ?? record.paidAmount),
    remainingAmount: moneyToApiString(record.baseRemainingAmount ?? record.remainingAmount),
  };
}

function reportProductId(row: unknown): string | undefined {
  const record = row as { productId?: string; product?: { id?: string } };
  return record.productId ?? record.product?.id;
}

function reconciliationIssues(
  receiving: Awaited<ReturnType<typeof ReportRowsRepository.receivingReconciliation>>[number],
  item: Awaited<ReturnType<typeof ReportRowsRepository.receivingReconciliation>>[number]['items'][number]
) {
  const issues: string[] = [];
  const original = item.stockMovement;
  if (original.movementType !== StockMovementType.PURCHASE_RECEIPT) issues.push('Original movement type is not PURCHASE_RECEIPT');
  if (original.productId !== item.productId) issues.push('Original movement product does not match receiving item');
  if (original.quantityChange !== item.quantity) issues.push('Original movement quantity does not match receiving item');
  if (original.referenceType !== 'SUPPLIER_RECEIVING_ITEM' || original.referenceId !== item.id) issues.push('Original movement reference does not match receiving item');

  const expectsReversal = receiving.status === SupplierReceivingStatus.VOIDED || item.status === SupplierReceivingItemStatus.REVERSED;
  const reversal = item.reversalStockMovement;
  if (expectsReversal && !reversal) issues.push('Voided or reversed item has no reversal movement');
  if (!expectsReversal && reversal) issues.push('Active posted item unexpectedly has a reversal movement');
  if (reversal) {
    if (reversal.movementType !== StockMovementType.PURCHASE_RECEIPT_REVERSAL) issues.push('Reversal movement type is not PURCHASE_RECEIPT_REVERSAL');
    if (reversal.productId !== item.productId) issues.push('Reversal movement product does not match receiving item');
    if (reversal.quantityChange !== -item.quantity) issues.push('Reversal movement quantity does not offset receiving item');
    if (reversal.referenceType !== 'SUPPLIER_RECEIVING_ITEM' || reversal.referenceId !== item.id) issues.push('Reversal movement reference does not match receiving item');
  }
  return issues;
}

function financialIntegritySummary<Row extends { status: 'OK' | 'MISMATCH' }>(
  rows: Row[],
  reportedKey: keyof Row,
  independentKey: keyof Row
) {
  const money = (key: keyof Row) => moneyToApiString(sumMoney(rows.map((row) => new Decimal(String(row[key])))));
  const reportedTotal = money(reportedKey);
  const independentTotal = money(independentKey);
  return {
    count: rows.length,
    ok: rows.filter((row) => row.status === 'OK').length,
    mismatches: rows.filter((row) => row.status === 'MISMATCH').length,
    reportedTotal,
    independentTotal,
    difference: moneyToApiString(subtractMoney(reportedTotal, independentTotal)),
  };
}

function csvDefinition(slice: ReportSlice, rows: Array<Record<string, unknown>>): { headers: CsvValue[]; rows: CsvValue[][] } {
  const definitions: Record<ReportSlice, { headers: string[]; values: (row: Record<string, unknown>) => CsvValue[] }> = {
    'management-profit-loss': { headers: ['Report', 'Line', 'Arabic', 'Amount USD', 'Estimated', 'Owner movement', 'Detail'],
      values: r => ['Management report — not the official accounts', r.label as string, r.labelAr as string, r.amountUsd as string, r.estimated as boolean, r.belowProfit as boolean, r.detailRoute as string] },
    'collections-follow-up': { headers: ['Customer', 'Phone', 'Contacts', 'No answer', 'Promised', 'Kept', 'Broken', 'Collected', 'Status at month end'], values: row => { const customer = row.customer as { name: string; phone: string }; return [customer.name, customer.phone, row.contacts as number, row.noAnswer as number, row.promised as string, row.kept as string, row.broken as number, row.collected as string, row.status as string]; } },
    'customers-new': { headers: ['Date', 'Customer', 'Phone', 'Active'], values: (r) => [r.createdOn as string, r.name as string, r.phone as string, r.isActive as boolean] },
    'customers-debts': { headers: ['Customer', 'Phone', 'Outstanding', 'Due by cutoff', 'Overdue', 'Last payment'], values: (r) => { const c = r.customer as Record<string, unknown>; return [c.name as string, c.phone as string, r.totalOutstanding as string, r.amountDueByCutoff as string, r.overdueAmountAtCutoff as string, r.lastPaymentDate as string | null]; } },
    'customers-payments': { headers: ['Date', 'Customer', 'Phone', 'Amount', 'Currency', 'Exchange rate', 'Base USD', 'Method', 'Reference'], values: (r) => { const c = r.customer as Record<string, unknown> | null; return [r.paymentDate as string, c?.name as string ?? 'Walk-in / زبون عابر', c?.phone as string ?? '', r.amount as string, r.currency as string, r.exchangeRate as string, r.baseAmount as string, r.paymentMethod as string, r.reference as string | null]; } },
    'customers-aging': { headers: ['Customer', 'Phone', 'Reference', 'Created', 'Due', 'Original', 'Paid', 'Remaining', 'Days unpaid', 'Bucket', 'Last payment', 'Status'], values: (r) => { const c = r.customer as Record<string, unknown>; return [c.name as string, c.phone as string, r.reference as string | null, r.createdOn as string, r.dueDate as string, r.originalAmount as string, r.paidAmount as string, r.remainingAmount as string, r.daysUnpaid as number, r.bucket as string, r.lastPaymentDate as string | null, r.status as string]; } },
    'customers-not-paid': { headers: ['Customer', 'Phone', 'Remaining', 'Last payment'], values: row => collectionCsvRow(row, false) },
    'customers-paid': { headers: ['Customer', 'Phone', 'Total', 'Paid', 'Remaining', 'Last payment', 'Status'], values: row => collectionCsvRow(row, true) },
    'products-bought': { headers: ['Date', 'SKU', 'Product', 'Supplier', 'Reference', 'Quantity', 'Current stock', 'Sold in period', 'Line status', 'Received by', 'Linked debt'], values: (r) => { const p = r.product as Record<string, unknown>; const s = r.supplier as Record<string, unknown> | null; const b = r.receivedBy as Record<string, unknown> | null; const d = r.linkedDebt as Record<string, unknown> | null; return [r.receivedOn as string, p.sku as string, p.name as string, s?.name as string | undefined, r.referenceNumber as string | null, r.quantity as number, r.currentStock as number, r.soldInPeriod as number, r.status as string, b?.fullName as string | undefined, d?.amount as string | undefined]; } },
    'products-cost-changes': { headers: ['Changed at', 'SKU', 'Product', 'Currency', 'Old cost', 'New cost', 'Old selling price', 'New selling price', 'Selling price source', 'Selling price changed', 'Change %', 'Source', 'Receipt', 'Changed by', 'Reason'], values: (r) => { const p = r.product as Record<string, unknown>; const a = r.changedBy as Record<string, unknown>; return [r.changedAt as string, p.sku as string, p.name as string, r.priceCurrency as string, r.oldCost as string | null, r.newCost as string | null, r.oldSellingPrice as string | null, r.newSellingPrice as string | null, r.sellingPriceSource as string | null, r.sellingPriceChanged as boolean, r.percentageChange as string | null, r.source as string, r.receiptNumber as string | null, a.fullName as string, r.reason as string]; } },
    'suppliers-debts': { headers: ['Date', 'Supplier', 'Type', 'Direction', 'Amount', 'Description', 'Reference', 'Receipt'], values: (r) => { const s = r.supplier as Record<string, unknown>; return [r.transactionDate as string, s.name as string, r.type as string, r.direction as string, r.amount as string, r.description as string, r.reference as string | null, r.receiptNumber as string | null]; } },
    'suppliers-aging': { headers: ['Supplier', 'Receipt', 'Transaction date', 'Due date', 'Currency', 'Original transaction amount', 'Original base USD', 'FIFO settled base USD', 'Remaining base USD', 'Days overdue', 'Bucket', 'Status'], values: (r) => { const s = r.supplier as Record<string, unknown>; return [s.name as string, r.receiptNumber as string | null, r.transactionDate as string, r.dueDate as string | null, r.currency as string, r.transactionAmount as string, r.originalAmount as string, r.fifoSettledAmount as string, r.remainingAmount as string, r.daysOverdue as number, r.bucket as string, r.status as string]; } },
    'suppliers-receiving': { headers: ['Date', 'Supplier', 'Reference', 'Status', 'Lines', 'Quantity', 'Linked debt'], values: (r) => { const s = r.supplier as Record<string, unknown> | null; const d = r.linkedDebt as Record<string, unknown> | null; return [r.receivedOn as string, s?.name as string | undefined, r.referenceNumber as string | null, r.status as string, r.lineCount as number, r.totalQuantity as number, d?.amount as string | undefined]; } },
    'sales-orders': { headers: ['Date', 'Order', 'Customer', 'Payment status', 'Fulfillment', 'Total', 'Paid', 'Remaining'], values: salesCsvRow },
    'sales-unpaid': { headers: ['Date', 'Order', 'Customer', 'Payment status', 'Fulfillment', 'Total', 'Paid', 'Remaining'], values: salesCsvRow },
    'inventory-movements': { headers: ['Timestamp', 'SKU', 'Product', 'Type', 'Change', 'Before', 'After', 'Reason', 'Reference'], values: (r) => { const p = r.product as Record<string, unknown>; return [r.createdAt as string, p.sku as string, p.name as string, r.movementType as string, r.quantityChange as number, r.quantityBefore as number, r.quantityAfter as number, r.reason as string, r.referenceId as string | null]; } },
    'inventory-reconciliation': { headers: ['Date', 'Receiving', 'Supplier', 'SKU', 'Product', 'Quantity', 'Status', 'Issues'], values: (r) => { const s = r.supplier as Record<string, unknown> | null; return [r.receivedOn as string, r.referenceNumber as string | null, s?.name as string | undefined, r.sku as string, r.productName as string, r.quantity as number, r.status as string, (r.issues as string[]).join('; ')]; } },
    'customers-financial-integrity': { headers: ['Customer', 'Phone', 'Obligations', 'Non-voided allocations', 'Reported outstanding', 'Independent outstanding', 'Difference', 'Status', 'Issues'], values: (r) => { const c = r.customer as Record<string, unknown>; return [c.name as string, c.phone as string, r.obligationTotal as string, r.allocationTotal as string, r.reportedOutstanding as string, r.independentOutstanding as string, r.difference as string, r.status as string, (r.issues as string[]).join('; ')]; } },
    ...ERP_CSV,
    'suppliers-financial-integrity': { headers: ['Supplier', 'Phone', 'Active increases', 'Active decreases', 'Reported balance', 'Independent balance', 'Difference', 'Status', 'Issues'], values: (r) => { const s = r.supplier as Record<string, unknown>; return [s.name as string, s.phone as string, r.increaseTotal as string, r.decreaseTotal as string, r.reportedBalance as string, r.independentBalance as string, r.difference as string, r.status as string, (r.issues as string[]).join('; ')]; } },
  };
  const definition = definitions[slice];
  return CATEGORY_REPORTS.has(slice)
    ? { headers: [...definition.headers, 'Category (current catalogue)'], rows: rows.map((row) => [...definition.values(row), (row.categoryPath as string | null) ?? 'Uncategorized']) }
    : { headers: definition.headers, rows: rows.map(definition.values) };
}

function collectionCsvRow(row: Record<string, unknown>, paid: boolean): CsvValue[] {
  const customer = row.customer as Record<string, unknown>;
  return [customer.name as string, customer.phone as string,
    ...(paid ? [row.total as string, row.paid as string] : []), row.remaining as string,
    (row.lastPaymentDate as string | null) ?? 'Never',
    ...(paid ? [row.status === 'PAID_IN_FULL' ? 'Paid in full' : 'Partly paid'] : [])];
}

function nextDayAfter(businessDate: string): Date {
  const { year, month, day } = splitBusinessDate(businessDate);
  return new Date(Date.UTC(year, month - 1, day + 1));
}

function rank<T>(entries: Map<string, T>, project: (entry: T) => { units: number } & Record<string, unknown>, limit = 5) {
  return [...entries.entries()]
    .map(([id, entry]) => ({ id, ...project(entry) }))
    .sort((left, right) => right.units - left.units)
    .slice(0, limit);
}

/** Deterministic, explainable labels — no scoring, no AI. */
function riskLabelsFor(input: {
  entry: { newDebt: Decimal; paid: Decimal; paymentCount: number; returnCredits: Decimal; advancesApplied?: Decimal };
  openingBalance: Decimal;
  closingBalance: Decimal;
  daysSinceLastPayment: number | null;
  lastPaymentDate: string | null;
}): string[] {
  const labels: string[] = [];
  const owesMoney = input.closingBalance.greaterThan(ZERO_MONEY);
  if (owesMoney && input.entry.paymentCount === 0 && !input.entry.advancesApplied?.gt(0)) labels.push('NO_PAYMENT_THIS_PERIOD');
  if (owesMoney && (input.lastPaymentDate === null || (input.daysSinceLastPayment ?? 0) > STALE_PAYMENT_DAYS)) {
    labels.push('OLD_UNPAID_BALANCE');
  }
  if (input.closingBalance.greaterThan(input.openingBalance)) labels.push('DEBT_INCREASED');
  if (input.closingBalance.greaterThanOrEqualTo(HIGH_BALANCE)) labels.push('HIGH_BALANCE');
  return labels;
}

function salesCsvRow(row: Record<string, unknown>): CsvValue[] {
  const customer = row.customer as Record<string, unknown> | null;
  return [row.orderDate as string, row.orderNumber as string, customer?.name as string | undefined, row.paymentStatus as string, row.fulfillmentStatus as string, row.totalAmount as string, row.paidAmount as string, row.remainingAmount as string];
}
