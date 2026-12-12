import type { CollectionMetadata, CollectionFilter } from '../../collections/collections.api';
export type ReceivableTier = 'NO_ACTIVITY' | 'CURRENT' | 'WATCH' | 'LATE' | 'SEVERE' | 'CRITICAL';

export type ReceivableSortBy = 'standing' | 'outstanding' | 'overdue' | 'name' | 'lastPayment';
export type ReceivableSortOrder = 'asc' | 'desc';

export interface ReceivableFilters {
  followUp?: CollectionFilter;
  search?: string;
  /** YYYY-MM. Scopes amounts to obligations due and payments made in that month. */
  month?: string;
  tier?: ReceivableTier[];
  onlyWithBalance?: boolean;
  /** Show the fully paid section instead of customers who owe. */
  paid?: boolean;
  includeInactive?: boolean;
  page?: number;
  limit?: number;
  sortBy?: ReceivableSortBy;
  sortOrder?: ReceivableSortOrder;
}

export interface ReceivableCustomer {
  id: string;
  name: string;
  phone: string;
  isActive: boolean;
}

export interface ReceivableItem extends CollectionMetadata {
  advanceHeld?: { USD: string; LBP: string };
  advanceHeldUsd?: string;
  storeCreditHeld?: { USD: string; LBP: string };
  branchId?: string;
  customer: ReceivableCustomer;
  tier: ReceivableTier;
  tierReason: string;
  maxOverdueDays: number;
  totalObligated: string;
  totalPaid: string;
  outstanding: string;
  overdueAmount: string;
  paidRatioPercent: string;
  billsTotal: number;
  billsPaid: number;
  openDebtCount: number;
  activePlanCount: number;
  overdueItemCount: number;
  nextDueDate: string | null;
  lastPaymentDate: string | null;
  daysSinceLastPayment: number | null;
  paymentCount: number;
}

export interface ReceivablesSummary {
  /** YYYY-MM the collected figures cover. The figures below are missing from older servers. */
  collectedMonth?: string;
  collectedAmount?: string;
  collectedCustomers?: number;
  dueNext30Amount?: string;
  dueNext30Customers?: number;
  over90Amount?: string;
  over90Customers?: number;
  customerCount: number;
  customersWithBalance: number;
  customersOverdue: number;
  atRiskCount: number;
  totalOutstanding: string;
  totalOverdue: string;
}

export type ReceivableTierCounts = Record<ReceivableTier, number>;

export interface ReceivablesResponseData {
  businessDate: string;
  followUpCounts?: Partial<Record<CollectionFilter, number>>;
  summary: ReceivablesSummary;
  tierCounts: ReceivableTierCounts;
  /** Customers with bills and nothing left to pay; older servers omit it. */
  paidCount?: number;
  items: ReceivableItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ReceivablesResponse {
  success: boolean;
  data: ReceivablesResponseData;
  meta?: {
    timestamp?: string;
  };
}
