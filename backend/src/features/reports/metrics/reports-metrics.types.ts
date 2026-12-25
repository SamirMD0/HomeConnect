export interface ReportsCustomerMetrics {
  newCustomers: number;
  activeCustomers: number;
  paidCount: number;
}

export interface ReportsSalesPeriodMetrics {
  orderCount: number;
  returnsAmount: string;
  cashRefunds: string;
  storeCreditIssued: string;
  netSalesAmount: string;
  totalAmount: string;
  paidAmount: string;
  unpaidAmount: string;
  averageOrderValue: string;
}

export interface ReportsCoreMetrics {
  sales: ReportsSalesPeriodMetrics;
  customers: ReportsCustomerMetrics;
}
