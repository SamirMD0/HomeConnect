import type { ErpReportSlice } from './erp-reports';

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
  | 'suppliers-aging'
  | 'suppliers-receiving'
  | 'sales-orders'
  | 'sales-unpaid'
  | 'inventory-movements'
  | 'inventory-reconciliation'
  | 'customers-financial-integrity'
  | 'suppliers-financial-integrity'
  | 'products-cost-changes'
  | 'products-bought'
  | ErpReportSlice;

export interface ReportRowsData<Row = unknown, Summary = Record<string, unknown>> {
  summary: Summary;
  rows: Row[];
  operationalSnapshot?: boolean;
  categorySource?: 'CURRENT_CATALOGUE';
}
