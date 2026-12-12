import type { BranchScope } from '../../branches/branch-scope';
import { loadErpReport } from '../rows/erp-reports';
import type { ResolvedReportsPeriod } from './reports-period';
import type { inventoryLossReport } from './inventory-loss-report';

export interface PeriodProfit {
  currency: 'USD';
  costOfGoods: string;
  netSales: string;
  grossProfit: string;
  costBasis: 'ACTUAL' | 'ESTIMATED' | 'MIXED';
  estimatedLineCount: number;
  estimatedSalesValue: string;
  productsWithoutCost: number;
  losses: Awaited<ReturnType<typeof inventoryLossReport>>;
}

/** Review and analysis use the same saved-cost calculation as the profit report. */
export async function getPeriodProfit(period: ResolvedReportsPeriod, scope: BranchScope): Promise<PeriodProfit> {
  const report = await loadErpReport('profit', period, scope);
  if (!('losses' in report) || !report.losses) throw new Error('Profit report is missing its loss section');
  const summary = report.summary as Record<string, unknown>;
  return {currency: 'USD', costOfGoods: summary.costOfGoods as string, netSales: summary.netSales as string,
    grossProfit: summary.grossProfit as string, costBasis: summary.costBasis as PeriodProfit['costBasis'],
    estimatedLineCount: summary.estimatedLineCount as number, estimatedSalesValue: summary.estimatedSalesValue as string,
    productsWithoutCost: summary.productsWithoutCost as number, losses: report.losses};
}
