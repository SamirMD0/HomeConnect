import { branchLabel } from '../../branches/branch-breakdown';
import { withEnvelopeBranchesInTurn } from '../../branches/branch-breakdown';
import { type BranchScope } from '../../branches/branch-scope';
import { DashboardAlertsService } from '../../dashboard/alerts/dashboard-alerts.service';
import { CustomerAnalyticsService } from '../../dashboard/customer/customer-analytics.service';
import { MonthEndService } from '../../dashboard/month-end/month-end.service';
import { SalesAnalyticsService } from '../../dashboard/sales/sales-analytics.service';
import { resolveDashboardRange } from '../../dashboard/shared/dashboard-range';
import { inTurn, withSharedReads } from '../../dashboard/shared/shared-load';
import { SupplierAnalyticsService } from '../../dashboard/supplier/supplier-analytics.service';
import { todayInBusinessTimezone } from '../../financial';
import { InventoryService } from '../../inventory/inventory.service';
import { ReportsMetricsService } from '../metrics/reports-metrics.service';
import { ReportRowsService } from '../rows/report-rows.service';
import { resolveReportsPeriod } from '../shared/reports-period';
import { getPeriodProfit } from '../shared/period-profit';
import { buildCsv } from '../shared/csv';
import type { MonthlyReviewEnvelope } from './monthly-review.types';
import type { MonthlyReviewQueryInput } from './monthly-review.validator';

interface MonthlyReviewOptions {
  businessDate?: string;
  generatedAt?: Date;
}

export class MonthlyReviewService {
  static async get(
    query: MonthlyReviewQueryInput,
    options: MonthlyReviewOptions = {}, scope: BranchScope
  ) {
    // The period being compared with is read for its totals only, so its per-branch copies are not made.
    if (query.breakdown === 'none') return withSharedReads(() => this.calculateGet(query, options, scope));
    return withEnvelopeBranchesInTurn(scope, scope => this.calculateGet(query, options, scope));
  }

  /** The few figures beside the report names, worked out exactly as in the full review but without the rest of it. */
  static async headlines(options: MonthlyReviewOptions = {}, scope: BranchScope) {
    const businessDate = options.businessDate ?? todayInBusinessTimezone();
    const period = resolveReportsPeriod({ period: 'thisMonth' }, businessDate);
    return withSharedReads(async () => {
      const [metrics, monthEnd, notPaid] = await inTurn([
        () => ReportsMetricsService.get(period, scope),
        () => MonthEndService.get({ from: period.from, to: period.to }, scope),
        () => ReportRowsService.calculateGet('customers-not-paid', { period: 'thisMonth' }, options, scope),
      ]);
      const { orderCount, totalAmount, netSalesAmount, unpaidAmount } = metrics.sales;
      return {
        sales: { orderCount, totalAmount, netSalesAmount, unpaidAmount },
        customers: {
          newCustomers: metrics.customers.newCustomers,
          paidCount: metrics.customers.paidCount,
          didNotPayCount: notPaid.data.rows.length,
          movement: { closing: monthEnd.customers.closing, collected: monthEnd.customers.collected },
        },
        suppliers: { movement: { closing: monthEnd.suppliers.closing } },
      };
    });
  }

  static async calculateGet(
    query: MonthlyReviewQueryInput,
    options: MonthlyReviewOptions = {}, scope: BranchScope
  ): Promise<MonthlyReviewEnvelope> {
    const businessDate = options.businessDate ?? todayInBusinessTimezone();
    const generatedAt = (options.generatedAt ?? new Date()).toISOString();
    const period = resolveReportsPeriod(query, businessDate);
    const dashboardRange = resolveDashboardRange({
      range: 'custom',
      from: period.from,
      to: period.to,
      includeArchived: false,
    }, businessDate);

    const [monthEnd, metrics, customer, supplier, sales, inventory, risk, profit, notPaid] = await inTurn([
      () => MonthEndService.get({ from: period.from, to: period.to }, scope),
      () => ReportsMetricsService.get(period, scope),
      () => CustomerAnalyticsService.get(dashboardRange, {
        includeArchived: false,
        includeAdminData: true,
        businessDate,
      }, scope),
      () => SupplierAnalyticsService.get(dashboardRange, false, businessDate, scope),
      () => SalesAnalyticsService.get(dashboardRange, businessDate, scope),
      () => InventoryService.getInventorySummary(),
      () => DashboardAlertsService.get(dashboardRange, {
        includeArchived: false,
        includeAdminData: true,
        businessDate,
      }, scope),
      () => getPeriodProfit(period, scope),
      () => ReportRowsService.calculateGet('customers-not-paid', query, options, scope),
    ]);

    // The same list as the report, so the count and the page can never disagree.
    const didNotPay = (notPaid.data.rows as Array<{ customer: { id: string; name: string; phone: string } }>)
      .map(({ customer: { id, name, phone } }) => ({ id, name, phone }));

    return {
      meta: {
        from: period.from,
        to: period.to,
        previousFrom: period.previousFrom,
        previousTo: period.previousTo,
        preset: period.preset,
        generatedAt,
        currency: 'USD',
        branchScope: {...scope},
      },
      data: {
        sales: {
          ...metrics.sales,
          profit,
          salesByDay: sales.salesByDay,
          paymentStatusDistribution: sales.paymentStatusDistribution,
          fulfillmentStatusDistribution: sales.fulfillmentStatusDistribution,
          topProducts: sales.topProducts,
        },
        customers: {
          ...metrics.customers,
          didNotPayCount: didNotPay.length,
          didNotPay,
          movement: monthEnd.customers,
          operationalSnapshot: {
            generatedAt,
            ageDistribution: customer.ageDistribution,
            topDebtors: customer.topDebtors ?? [],
          },
        },
        suppliers: {
          movement: monthEnd.suppliers,
          operationalSnapshot: {
            generatedAt,
            owed: supplier.totals.owed,
            suppliersWithBalance: supplier.totals.suppliersWithBalance,
            topBalances: supplier.topBalances,
          },
        },
        inventory: { inventoryScope: 'all-branches' as const, operationalSnapshot: { generatedAt, summary: inventory } },
        risk: { ...risk, operationalSnapshotAt: generatedAt },
      },
    };
  }

  static async exportCsv(query: MonthlyReviewQueryInput, options: MonthlyReviewOptions = {}, scope: BranchScope) {
    const csvBranchName = await branchLabel(scope);
    const report = await this.get(query, options, scope);
    const { sales, customers, suppliers, inventory, risk } = report.data;
    const rows = [
      ['Sales', 'Orders', sales.orderCount],
      ['Profit (USD)', 'Cost of goods', sales.profit.costOfGoods],
      ['Profit (USD)', 'Gross profit', sales.profit.grossProfit],
      ['Profit (USD)', 'Cost basis', sales.profit.costBasis],
      ['Profit (USD)', 'Estimated lines', sales.profit.estimatedLineCount],
      ['Profit (USD)', 'Estimated sales value', sales.profit.estimatedSalesValue],
      ['Losses (USD)', 'Total losses', sales.profit.losses.totalLossUsd],
      ['Sales', 'Total sales', sales.totalAmount],
      ['Sales', 'Returns', sales.returnsAmount],
      ['Sales', 'Net sales', sales.netSalesAmount],
      ['Sales', 'Cash refunds', sales.cashRefunds],
      ['Sales', 'Store credit issued', sales.storeCreditIssued],
      ['Sales', 'Paid', sales.paidAmount],
      ['Sales', 'Unpaid', sales.unpaidAmount],
      ['Sales', 'Average order value', sales.averageOrderValue],
      ['Customers', 'New customers', customers.newCustomers],
      ['Customers', 'Opening receivable', customers.movement.opening],
      ['Customers', 'New debt', customers.movement.newAmount],
      ['Customers', 'Collected', customers.movement.collected],
      ...(customers.movement.nonReceivableCollected ? [['Customers', 'Counter cash (not receivable)', customers.movement.nonReceivableCollected]] : []),
      ['Customers', 'Return credits', customers.movement.returnCredits ?? '0.00'],
      ['Customers', 'Adjustments', customers.movement.adjustments],
      ['Customers', 'Closing receivable', customers.movement.closing],
      ['Suppliers', 'Opening payable', suppliers.movement.opening],
      ['Suppliers', 'New debt', suppliers.movement.newAmount],
      ['Suppliers', 'Paid or credited', suppliers.movement.collected],
      ['Suppliers', 'Adjustments', suppliers.movement.adjustments],
      ['Suppliers', 'Closing payable', suppliers.movement.closing],
      ['Inventory', 'Tracked products', inventory.operationalSnapshot.summary.trackedProducts],
      ['Inventory', 'Low stock products', inventory.operationalSnapshot.summary.lowStockProducts],
      ['Inventory', 'Out of stock products', inventory.operationalSnapshot.summary.outOfStockProducts],
      ['Risk', 'Findings', risk.total],
    ];
    return {
      filename: `monthly-review-${report.meta.from}-to-${report.meta.to}.csv`,
      csv: buildCsv(['Branch', ...['Domain', 'Metric', 'Value']], (rows).map(row => [csvBranchName, ...row])),
    };
  }
}
