import type { MonthlyReviewMeta, MonthlyReviewQuery } from './monthly-review.types';
import type { InventoryLossReport } from './inventory-cost.types';

export type ReportSlice =
  | 'management-profit-loss'
  | 'collections-follow-up'
  | 'customers-new'
  | 'customers-debts'
  | 'customers-payments'
  | 'customers-aging'
  | 'customers-not-paid'
  | 'customers-paid'
  | 'suppliers-debts'
  | 'suppliers-receiving'
  | 'suppliers-aging'
  | 'sales-orders'
  | 'sales-unpaid'
  | 'inventory-movements'
  | 'inventory-reconciliation'
  | 'customers-financial-integrity'
  | 'suppliers-financial-integrity'
  | 'products-cost-changes'
  | 'products-bought'
  | 'sales-summary'
  | 'sales-by-product'
  | 'sales-by-customer'
  | 'profit'
  | 'cash-flow'
  | 'inventory-valuation'
  | 'inventory-low-stock'
  | 'suppliers-paid'
  | 'suppliers-not-paid'
  | 'products-sent-to-company';

export interface ReportRowsEnvelope<Row = ReportRow> {
  meta: MonthlyReviewMeta;
  data: {
    summary: Record<string, string | number | boolean | Record<string, unknown>>;
    rows: Row[];
    /** Present when a page was asked for; the totals still cover every row. */
    pagination?: { page: number; pageSize: number; totalRows: number; totalPages: number };
    label?: string;
    labelAr?: string;
    details?: ManagementProfitDetail[];
    fxBasis?: string;
    currency?: 'USD';
    costBasis?: string;
    branchScope?: { mode: string; branchIds: string[]; includeUnassigned?: boolean };
    losses?: InventoryLossReport;
    missingCostProducts?: Array<{ id: string; name: string; sku: string }>;
    /** M9: units held in open stock exceptions, still owned and valued. */
    held?: Array<{
      exceptionId: string; kind: string; status: string; branchId: string; branchName: string;
      productId: string; product: { name: string; sku: string }; quantity: number;
      stockValue?: string | null; unitCost?: string | null; costBasis?: string;
    }>;
    inTransit?: Array<{
      productId: string;
      product: { name: string; sku: string };
      quantity: number;
      stockValue?: string | null;
      costBasis?: string;
      transfer: {
        id: string;
        number: string;
        fromBranch: { name: string };
        toBranch: { name: string };
      };
    }>;
    operationalSnapshot?: boolean;
    categorySource?: 'CURRENT_CATALOGUE';
  };
}

export interface NamedParty {
  id: string;
  name: string;
  phone?: string;
  companyName?: string | null;
}

export type ReportRow =
  | ManagementProfitLine
  | {
      id: string;
      supplier: NamedParty;
      receiptNumber: string | null;
      transactionDate: string;
      dueDate: string | null;
      currency: string;
      transactionAmount: string;
      originalAmount: string;
      fifoSettledAmount: string;
      remainingAmount: string;
      daysOverdue: number;
      bucket: string;
      status: string;
    }
  | { id: string; name: string; phone: string; isActive: boolean; createdOn: string }
  | {
      customer: NamedParty;
      totalOutstanding: string;
      amountDueByCutoff: string;
      overdueAmountAtCutoff: string;
      lastPaymentDate: string | null;
    }
  | {
      id: string;
      customer: NamedParty | null;
      amount: string;
      currency?: 'USD' | 'LBP';
      exchangeRate?: string;
      baseAmount?: string;
      sourceSalesOrder?: { id: string; orderNumber: string } | null;
      paymentDate: string;
      paymentMethod: string;
      reference: string | null;
    }
  | {
      id: string;
      supplier: NamedParty;
      type: string;
      direction: string;
      amount: string;
      transactionDate: string;
      description: string;
      reference: string | null;
      receiptNumber: string | null;
    }
  | {
      id: string;
      supplier: NamedParty | null;
      referenceNumber: string | null;
      receivedOn: string;
      status: string;
      lineCount: number;
      totalQuantity: number;
      linkedDebt: { id: string; amount: string } | null;
    }
  | {
      id: string;
      orderNumber: string;
      orderDate: string;
      customer: NamedParty | null;
      paymentStatus: string;
      fulfillmentStatus: string;
      totalAmount: string;
      paidAmount: string;
      remainingAmount: string;
    }
  | ({
      id: string;
      product: { id: string; name: string; sku: string };
      movementType: string;
      quantityChange: number;
      quantityBefore: number;
      quantityAfter: number;
      reason: string;
      createdAt: string;
    } & CategoryClassification)
  | ({
      receivingId: string;
      referenceNumber: string | null;
      receivedOn: string;
      supplier: NamedParty | null;
      sku: string;
      productName: string;
      quantity: number;
      status: 'OK' | 'MISMATCH';
      issues: string[];
    } & CategoryClassification)
  | {
      customer: NamedParty;
      obligationTotal: string;
      allocationTotal: string;
      reportedOutstanding: string;
      independentOutstanding: string;
      difference: string;
      status: 'OK' | 'MISMATCH';
      issues: string[];
    }
  | {
      supplier: NamedParty;
      increaseTotal: string;
      decreaseTotal: string;
      reportedBalance: string;
      independentBalance: string;
      difference: string;
      status: 'OK' | 'MISMATCH';
      issues: string[];
    }
  | ({
      id: string;
      changedAt: string;
      product: { id: string; name: string; sku: string };
      oldCost: string | null;
      newCost: string | null;
      percentageChange: string | null;
      source: 'SUPPLIER_PURCHASE' | 'MANUAL';
      receiptNumber: string | null;
      reason: string;
      changedBy: { fullName: string; username: string };
    } & CategoryClassification)
  | {
      debtId: string;
      customer: NamedParty;
      description: string;
      reference: string | null;
      createdOn: string;
      dueDate: string;
      originalAmount: string;
      paidAmount: string;
      remainingAmount: string;
      daysUnpaid: number;
      bucket: string;
      lastPaymentDate: string | null;
      status: string;
    }
  | {
      customer: NamedParty;
      total: string;
      paid: string;
      remaining: string;
      lastPaymentDate: string | null;
      status?: 'PAID_IN_FULL' | 'PARTLY_PAID';
    }
  | ({
      itemId: string;
      product: { id: string; name: string; sku: string };
      sku: string;
      barcode: string | null;
      currentStock: number;
      supplier: NamedParty | null;
      receivingId: string;
      referenceNumber: string | null;
      receivedOn: string;
      quantity: number;
      status: 'ACTIVE' | 'REVERSED';
      soldInPeriod: number;
      linkedDebt: { id: string; amount: string } | null;
    } & CategoryClassification);

export interface CategoryClassification {
  categoryId?: string | null;
  categoryPath?: string | null;
}
export interface ManagementProfitLine {
  key: string;
  label: string;
  labelAr: string;
  amountUsd: string;
  detailRoute: string;
  belowProfit: boolean;
  estimated: boolean;
}
export interface ManagementProfitDetail {
  id: string;
  line: string;
  date: string;
  label: string;
  amountUsd: string;
  route: string;
  categoryId?: string;
  estimated?: boolean;
}
export type ReportRowsQuery = MonthlyReviewQuery & { page?: number; pageSize?: number };

export interface ReportSliceDefinition {
  slice: ReportSlice;
  label: string;
  operational?: boolean;
}
