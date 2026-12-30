import { api } from '../../../services/api';
import { branchRead } from './branch-read';
import type { ReportRowsEnvelope, ReportRowsQuery, ReportSlice } from '../types/report-rows.types';

const paths: Record<ReportSlice, string> = {
  'management-profit-loss': 'finance/profit-loss',
  'collections-follow-up': 'customers/collections-follow-up',
  'customers-new': 'customers/new',
  'customers-debts': 'customers/debts',
  'customers-payments': 'customers/payments',
  'customers-aging': 'customers/receivables-aging',
  'customers-not-paid': 'customers/not-paid',
  'customers-paid': 'customers/paid',
  'suppliers-debts': 'suppliers/debts',
  'suppliers-aging': 'suppliers/payables-aging',
  'suppliers-receiving': 'suppliers/receiving',
  'sales-orders': 'sales/orders',
  'sales-unpaid': 'sales/unpaid',
  'inventory-movements': 'inventory/movements',
  'inventory-reconciliation': 'inventory/reconciliation',
  'products-bought': 'products/bought',
  'products-cost-changes': 'products/cost-changes',
  'customers-financial-integrity': 'customers/financial-integrity',
  'suppliers-financial-integrity': 'suppliers/financial-integrity',
  'sales-summary': 'sales/summary',
  'sales-by-product': 'sales/by-product',
  'sales-by-customer': 'sales/by-customer',
  profit: 'sales/profit',
  'cash-flow': 'finance/cash-flow',
  'inventory-valuation': 'inventory/valuation',
  'inventory-low-stock': 'inventory/low-stock',
  'suppliers-paid': 'suppliers/paid',
  'suppliers-not-paid': 'suppliers/not-paid',
  'products-sent-to-company': 'suppliers/products-sent',
};

function params(query: ReportRowsQuery) {
  return {
    period: query.period,
    ...(query.period === 'custom' ? { from: query.from, to: query.to } : {}),
  };
}

export const reportRowsApi = {
  get: async (slice: ReportSlice, query: ReportRowsQuery): Promise<ReportRowsEnvelope> => {
    const response = await api.get<{ success: true } & ReportRowsEnvelope>(
      `/reports/${paths[slice]}`,
      branchRead(query.branchId, { params: { ...params(query), ...(query.pageSize ? { page: query.page, pageSize: query.pageSize } : {}) } })
    );
    return { meta: response.data.meta, data: response.data.data };
  },
  exportCsv: async (slice: ReportSlice, query: ReportRowsQuery): Promise<Blob> => {
    const response = await api.get<Blob>(`/reports/${paths[slice]}/export.csv`, branchRead(query.branchId, {
      params: params(query),
      responseType: 'blob' as const,
    }));
    return response.data;
  },
};
