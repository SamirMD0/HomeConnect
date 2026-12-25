import {
  DebtStatus,
  DebtKind,
  InstallmentPlanStatus,
  InstallmentStatus,
  PaymentMethod,
} from '../../customer-financial/types/customer-financial.types';

export type FinancialLedgerTypeFilter =
  | 'ALL'
  | 'DEBT'
  | 'INSTALLMENT_PLAN'
  | 'PAYMENT'
  | 'OVERDUE';
export type FinancialLedgerStatusFilter = 'ACTIVE' | 'OVERDUE' | 'PAID_COMPLETED' | 'CANCELLED';
export type FinancialLedgerSortBy = 'date' | 'createdAt' | 'customer' | 'amount';
export type FinancialLedgerSortOrder = 'asc' | 'desc';

export interface FinancialLedgerFilters {
  type?: FinancialLedgerTypeFilter;
  status?: FinancialLedgerStatusFilter;
  customerId?: string;
  search?: string;
  dueFrom?: string;
  dueTo?: string;
  paymentFrom?: string;
  paymentTo?: string;
  includeCancelled?: boolean;
  includeCompleted?: boolean;
  correctedOnly?: boolean;
  page?: number;
  limit?: number;
  sortBy?: FinancialLedgerSortBy;
  sortOrder?: FinancialLedgerSortOrder;
}

export interface FinancialLedgerCustomer {
  id: string;
  name: string;
  phone: string;
}

export interface FinancialLedgerSummary {
  basis: 'filtered';
  totalOutstanding: string;
  totalPaid: string;
  activeDebtCount: number;
  activePlanCount: number;
  activeCustomerCount: number;
  overdueDebtCount: number;
  overdueInstallmentCount: number;
}

export interface FinancialLedgerCorrection {
  hasCorrections: boolean;
  correctionCount: number;
  lastCorrectedAt: string | null;
}

export interface FinancialLedgerDebtItem {
  branchId?: string;
  type: 'DEBT';
  kind: DebtKind;
  currency?: 'USD' | 'LBP';
  id: string;
  customer: FinancialLedgerCustomer;
  description: string;
  originalAmount: string;
  totalPaid: string;
  remainingBalance: string;
  adminDebt: string;
  dueDate: string;
  status: DebtStatus;
  /** Added in 1.1.4. Optional so a cached or older API response cannot crash the row. */
  displayStatus?: DebtStatus;
  /** Added in 1.1.4. Counter deposit on the linked sale; display only, never a payment. */
  saleDepositAmount?: string | null;
  storedStatus: DebtStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  cancellation: {
    cancelledAt: string;
    reason: string | null;
  } | null;
  correction: FinancialLedgerCorrection;
}

export interface FinancialLedgerPlanItem {
  branchId?: string;
  type: 'INSTALLMENT_PLAN';
  currency?: 'USD' | 'LBP';
  id: string;
  customer: FinancialLedgerCustomer;
  description: string;
  totalAmount: string;
  totalPaid: string;
  remainingBalance: string;
  startDate: string;
  installmentCount: number;
  frequency: 'MONTHLY' | 'WEEKLY';
  completedInstallmentCount: number;
  overdueInstallmentCount: number;
  nextDueDate: string | null;
  status: InstallmentPlanStatus;
  storedStatus: InstallmentPlanStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  cancellation: {
    cancelledAt: string;
    reason: string | null;
  } | null;
  scheduleSummary: {
    totalInstallments: number;
    completedInstallments: number;
    remainingInstallments: number;
    nextInstallment: {
      id: string;
      installmentNumber: number;
      dueDate: string;
      remainingAmount: string;
      status: InstallmentStatus;
    } | null;
  };
  periodSummary: {
    dueFrom: string | null;
    dueTo: string | null;
    installmentCount: number;
    totalDue: string;
    totalPaid: string;
    totalRemaining: string;
  } | null;
  correction: FinancialLedgerCorrection;
}

export interface FinancialLedgerPaymentItem {
  branchId?: string;
  currency?: 'USD' | 'LBP';
  exchangeRate?: string;
  baseAmount?: string;
  sourceSalesOrderId?: string | null;
  type: 'PAYMENT';
  id: string;
  customer: FinancialLedgerCustomer | null;
  amount: string;
  paymentDate: string;
  paymentMethod: PaymentMethod;
  status: 'COMPLETED' | 'VOIDED';
  reference: string | null;
  notes: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  voidedAt: string | null;
  allocations: Array<{
    id: string;
    targetType: 'DEBT' | 'INSTALLMENT' | 'UNKNOWN';
    debtId: string | null;
    installmentId: string | null;
    planId: string | null;
    description: string | null;
    amount: string;
    currency?: 'USD' | 'LBP';
    createdAt: string;
  }>;
  correction: FinancialLedgerCorrection;
}

export type FinancialLedgerItem =
  | FinancialLedgerDebtItem
  | FinancialLedgerPlanItem
  | FinancialLedgerPaymentItem;

export interface FinancialLedgerResponseData {
  summary: FinancialLedgerSummary;
  items: FinancialLedgerItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface FinancialLedgerResponse {
  success: boolean;
  data: FinancialLedgerResponseData;
  meta?: {
    timestamp?: string;
  };
}
