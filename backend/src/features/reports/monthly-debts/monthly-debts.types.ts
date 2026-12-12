export type MonthlyDebtReportMode = 'SNAPSHOT';
export type MonthlyDebtSortBy = 'CUSTOMER' | 'OUTSTANDING' | 'OVERDUE' | 'LAST_PAYMENT';
export type MonthlyDebtSortOrder = 'ASC' | 'DESC';

export interface MonthlyDebtCustomer {
  branchId?:string; branch?:{name:string};
  id: string;
  name: string;
  phone: string;
}

export interface MonthlyDebtReportRow {
  advanceHeld?: { USD: string; LBP: string };
  advanceHeldUsd?: string;
  branchId?:string; branchName?:string;
  customer: MonthlyDebtCustomer;
  singleDebtOutstanding: string;
  installmentPlanOutstanding: string;
  totalOutstanding: string;
  amountDueByCutoff: string;
  overdueAmountAtCutoff: string;
  activeDebtCount: number;
  activePlanCount: number;
  overdueDebtCount: number;
  overdueInstallmentCount: number;
  lastPaymentDate: string | null;
  nextDueDateAfterCutoff: string | null;
}

export interface MonthlyDebtReportSummary {
  advanceHeld?: { USD: string; LBP: string };
  advanceHeldUsd?: string;
  month: string;
  cutoffDate: string;
  customerCount: number;
  totalOutstanding: string;
  singleDebtOutstandingTotal: string;
  installmentPlanOutstandingTotal: string;
  totalAmountDueByCutoff: string;
  totalOverdueAtCutoff: string;
  totalPaymentsReceivedDuringMonth: string;
  customersWithOverdueDebt: number;
  customersWithActiveInstallmentPlans: number;
}

export interface MonthlyDebtReport {
  mode: MonthlyDebtReportMode;
  summary: MonthlyDebtReportSummary;
  rows: MonthlyDebtReportRow[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface MonthlyFinancialActivityItem {
  branchId?:string; branchName?:string;
  cashRefundAmount?: string;
  storeCreditAmount?: string;
  id: string;
  customer: MonthlyDebtCustomer | null;
  type: 'DEBT_CREATED' | 'INSTALLMENT_PLAN_CREATED' | 'PAYMENT_RECEIVED' | 'SALES_RETURN' | 'ADVANCE_RECEIVED' | 'ADVANCE_APPLIED';
  date: string;
  description: string;
  amount: string;
}

export interface MonthlyFinancialActivitySummary {
  advanceReceived?: string;
  advancesApplied?: string;
  advanceRefunds?: string;
  advanceHeld?: { USD: string; LBP: string };
  month: string;
  startDate: string;
  endDate: string;
  newSingleDebtAmount: string;
  newInstallmentPlanAmount: string;
  paymentsReceived: string;
  counterReceipts?: string;
  returnCredits?: string;
  cashRefunds?: string;
  storeCreditIssued?: string;
  netCashCollected?: string;
  netFinancialChange: string;
  debtsCreated: number;
  plansCreated: number;
  payments: number;
  customerCountAffected: number;
}

export interface MonthlyFinancialActivityReport {
  summary: MonthlyFinancialActivitySummary;
  items: MonthlyFinancialActivityItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
