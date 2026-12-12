export interface InventoryLossReport {
  currency: 'USD';
  totalLossUsd: string;
  estimatedLineCount: number;
  rows: Array<{id: string; kind: string; amountUsd: string; costBasis: string; productId?: string | null; branchId?: string | null}>;
}

export interface PeriodProfit {
  currency: 'USD';
  costOfGoods: string;
  netSales: string;
  grossProfit: string;
  costBasis: 'ACTUAL' | 'ESTIMATED' | 'MIXED';
  estimatedLineCount: number;
  estimatedSalesValue: string;
  productsWithoutCost: number;
  losses: InventoryLossReport;
}
