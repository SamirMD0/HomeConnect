import type { CreditLimitOverride } from '../../customer-financial/components/CreditLimitWarning';
import { api } from '../../../services/api';
import type {
  CreateSalesOrderInput, DeductSalesOrderStockInput, RestoreSalesOrderStockInput, SalesAudit, SalesOrder,
  SalesOrderFilters, SalesOrderPagination, SalesOrderStockActionResult, SalesOrderSummary,
  ReturnOutcome, ReturnSalesOrderInput, ReviewedSalesReturn, SalesOrderCancelPreview, SalesReturnRefundMethod, SalesReturnRequest, SalesReturn, UpdateSalesOrderInput,
} from '../types/sales-orders.types';

export function salesOrderParams(filters: SalesOrderFilters = {}) {
  return Object.fromEntries(Object.entries(filters).flatMap(([key, value]) => {
    if (value === undefined || value === '') return [];
    return [[key, Array.isArray(value) ? value.join(',') : value]];
  }));
}

export const salesOrdersApi = {
  list: async (filters: SalesOrderFilters = {}): Promise<{ items: SalesOrder[]; pagination: SalesOrderPagination }> => {
    const response = await api.get('/sales-orders', { params: salesOrderParams(filters) });
    return { items: response.data.data, pagination: response.data.meta.pagination };
  },
  listCustomer: async (customerId: string, filters: SalesOrderFilters = {}): Promise<{ items: SalesOrder[]; pagination: SalesOrderPagination }> => {
    const response = await api.get(`/customers/${customerId}/sales-orders`, { params: salesOrderParams(filters) });
    return { items: response.data.data, pagination: response.data.meta.pagination };
  },
  get: async (id: string): Promise<SalesOrder> => (await api.get(`/sales-orders/${id}`)).data.data,
  summary: async (range: { dateFrom?: string; dateTo?: string } = {}): Promise<SalesOrderSummary> =>
    (await api.get('/sales-orders/summary', { params: range })).data.data,
  create: async (input: CreateSalesOrderInput): Promise<SalesOrder> => (await api.post('/sales-orders', input)).data.data,
  update: async (id: string, input: UpdateSalesOrderInput): Promise<SalesOrder> => (await api.patch(`/sales-orders/${id}`, input)).data.data,
  addItem: async (id: string, input: object): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/items`, input)).data.data,
  updateItem: async (id: string, itemId: string, input: object): Promise<SalesOrder> => (await api.patch(`/sales-orders/${id}/items/${itemId}`, input)).data.data,
  removeItem: async (id: string, itemId: string, input: object): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/items/${itemId}/remove`, input)).data.data,
  deductStock: async (id: string, input: DeductSalesOrderStockInput): Promise<SalesOrderStockActionResult> =>
    (await api.post(`/sales-orders/${id}/deduct-stock`, input)).data.data,
  restoreStock: async (id: string, input: RestoreSalesOrderStockInput): Promise<SalesOrderStockActionResult> =>
    (await api.post(`/sales-orders/${id}/restore-stock`, input)).data.data,
  status: async (id: string, input: { status: string; reason?: string }): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/fulfillment-status`, input)).data.data,
  payment: async (id: string, input: CreditLimitOverride & { idempotencyKey?: string; paidAmount: string; debtDueDate?: string | null; reason: string }): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/payment`, input)).data.data,
  cancelPreview: async (id: string): Promise<SalesOrderCancelPreview> => (await api.get(`/sales-orders/${id}/cancel-preview`)).data.data,
  cancel: async (id: string, input: { linkedFinancialAction?: 'CANCEL_WITH_ORDER' }): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/cancel`, input)).data.data,
  restore: async (id: string, input: { status: string; reason: string }): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/restore`, input)).data.data,
  returnOrder: async (id: string, input: ReturnSalesOrderInput): Promise<ReturnOutcome> => {
    const response = await api.post(`/sales-orders/${id}/return`, input);
    return response.status === 202 ? { requested: response.data.data } : { posted: response.data.data };
  },
  createDebt: async (id: string, input: CreditLimitOverride & { dueDate: string; description?: string; notes?: string | null }): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/create-debt`, input)).data.data,
  createInstallmentPlan: async (id: string, input: { startDate: string; installmentCount: number; frequency?: 'MONTHLY' | 'WEEKLY'; description?: string; notes?: string | null }): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/create-installment-plan`, input)).data.data,
  unlinkFinancial: async (id: string, input: { reason: string }): Promise<SalesOrder> => (await api.post(`/sales-orders/${id}/unlink-financial`, input)).data.data,
  audit: async (id: string): Promise<SalesAudit[]> => (await api.get(`/sales-orders/${id}/audit`)).data.data,
};

export const salesReturnsApi = {
  returnToStock: async (id: string, itemId: string, reason: string, warehouseId?: string): Promise<SalesReturn> =>
    (await api.post(`/sales-returns/${id}/items/${itemId}/return-to-stock`, {reason, ...(warehouseId && { warehouseId })})).data.data,
  get: async (id: string): Promise<SalesReturn> => (await api.get(`/sales-returns/${id}`)).data.data,
  requests: async (status?: SalesReturnRequest['status']): Promise<SalesReturnRequest[]> => (await api.get('/sales-returns/requests', { params: status ? { status } : {} })).data.data,
  approve: async (id: string, input: { reason?: string; overrideReturnWindow?: boolean; windowOverrideReason?: string; refundMethod?: SalesReturnRefundMethod; treasuryBoxId?: string }): Promise<unknown> =>
    (await api.post(`/sales-returns/requests/${id}/approve`, input)).data.data,
  reject: async (id: string, input: { reason?: string }): Promise<unknown> => (await api.post(`/sales-returns/requests/${id}/reject`, input)).data.data,
  reviewList: async (status?: ReviewedSalesReturn['reviewStatus']): Promise<ReviewedSalesReturn[]> => (await api.get('/sales-returns/review', { params: status ? { status } : {} })).data.data,
  counts: async (): Promise<{ pendingRequests: number; awaitingReview: number; total: number }> => (await api.get('/sales-returns/counts')).data.data,
  markReviewed: async (id: string): Promise<unknown> => (await api.post(`/sales-returns/${id}/review`)).data.data,
  reverse: async (id: string, input: { reason?: string; cashRefundRecovered?: boolean; cashRefundNote?: string }): Promise<SalesReturn> =>
    (await api.post(`/sales-returns/${id}/reverse`, input)).data.data,
};
