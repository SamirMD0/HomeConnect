import { api } from '../../../services/api';
import type { PaginationMeta } from '../types/inventory.types';

/** M9 stock exceptions: units out of sellable stock, kept in their own lists with a reason. */
export type StockExceptionKind = 'MISSING' | 'NOT_SELLABLE';
export type NotSellableStatus = 'WAITING_REPAIR' | 'SENT_TO_SUPPLIER' | 'BACK_TO_STOCK' | 'WRITTEN_OFF';
export type MissingCloseReason = 'FOUND' | 'SALE' | 'LOST';
export type StockExceptionStatus = 'OPEN' | 'CLOSED' | NotSellableStatus;

export interface StockException {
  id: string;
  kind: StockExceptionKind;
  kindLabel: string;
  status: StockExceptionStatus;
  statusLabel: string;
  open: boolean;
  productId: string;
  product: { id: string; name: string; model: string | null; sku: string; barcode: string | null };
  branchId: string;
  branchName: string;
  quantity: number;
  heldQuantity: number;
  source: 'REPORT' | 'IMPORT';
  reason: string;
  notes: string | null;
  reportedAt: string;
  reportedById: string;
  reportedByName: string;
  closeReason: MissingCloseReason | null;
  closeReasonLabel: string | null;
  closeNote: string | null;
  closedAt: string | null;
  closedByName: string | null;
  salesOrderId: string | null;
  salesOrderNumber: string | null;
  ageDays: number;
  overdue: boolean;
  /** Admins only. */
  cost?: { unitCostUsd: string | null; heldValueUsd: string | null; lossUsd: string | null };
}
export interface StockExceptionEvent { id: string; action: 'REPORTED' | 'STATUS' | 'CLOSED'; fromStatus: string | null; toStatus: string; toStatusLabel: string; note: string | null; byName: string; at: string }
export interface StockExceptionDetail extends StockException { events: StockExceptionEvent[] }
export interface StockExceptionSummary { heldUnits: number; openMissing: number; openMissingUnits: number; overdueMissing: number; oldestMissingAt: string | null; overdueDays: number; openNotSellable: number; openNotSellableUnits: number }
export interface HeldForProduct { heldQuantity: number; branchId: string; kind: StockExceptionKind; quantity: number; entries: number }
export interface SaleCandidate { id: string; orderNumber: string; orderDate: string; total: string; currency: string; customerName: string | null }
export interface StockExceptionFilters { kind: StockExceptionKind; status?: string; branchId?: string; productId?: string; olderThanDays?: number; page?: number; pageSize?: number }
export interface ReportStockExceptionInput { productId: string; kind: StockExceptionKind; quantity: number; reason: string; notes?: string | null; status?: 'WAITING_REPAIR' | 'SENT_TO_SUPPLIER'; idempotencyKey: string }

const data = async <T>(promise: Promise<{ data: { data: T } }>) => (await promise).data.data;
const base = '/inventory/stock-exceptions';

export const stockExceptionsApi = {
  list: async (filters: StockExceptionFilters) => {
    const response = await api.get(base, { params: filters });
    return { items: response.data.data as StockException[], pagination: response.data.meta.pagination as PaginationMeta };
  },
  summary: () => data<StockExceptionSummary>(api.get(`${base}/summary`)),
  get: (id: string) => data<StockExceptionDetail>(api.get(`${base}/${id}`)),
  heldForProduct: (productId: string) => data<HeldForProduct[]>(api.get(`${base}/products/${productId}`)),
  saleCandidates: (id: string) => data<SaleCandidate[]>(api.get(`${base}/${id}/sale-candidates`)),
  report: (input: ReportStockExceptionInput) => data<StockException>(api.post(base, input)),
  changeStatus: (id: string, input: { status: NotSellableStatus; note?: string | null }) => data<StockException>(api.post(`${base}/${id}/status`, input)),
  close: (id: string, input: { reason: MissingCloseReason; note?: string | null; salesOrderId?: string | null }) => data<StockException>(api.post(`${base}/${id}/close`, input)),
};

export const stockExceptionKeys = {
  all: ['inventory', 'stock-exceptions'] as const,
  list: (filters: StockExceptionFilters) => ['inventory', 'stock-exceptions', 'list', filters] as const,
  detail: (id: string) => ['inventory', 'stock-exceptions', 'detail', id] as const,
  summary: ['inventory', 'stock-exceptions', 'summary'] as const,
  product: (productId: string) => ['inventory', 'stock-exceptions', 'product', productId] as const,
  saleCandidates: (id: string) => ['inventory', 'stock-exceptions', 'sale-candidates', id] as const,
};

export const statusLabels: Record<string, string> = {
  OPEN: 'Open / مفتوح',
  CLOSED: 'Closed / مغلق',
  WAITING_REPAIR: 'Waiting for repair / بانتظار التصليح',
  SENT_TO_SUPPLIER: 'Sent to supplier / أُرسل للمورد',
  BACK_TO_STOCK: 'Back to stock / عاد للمخزون',
  WRITTEN_OFF: 'Written off / شُطب',
};
export const closeReasonLabels: Record<MissingCloseReason, string> = {
  FOUND: 'Found / وُجد',
  SALE: 'It was a sale / كانت عملية بيع',
  LOST: 'Lost / مفقود',
};
export const kindLabels: Record<StockExceptionKind, string> = {
  MISSING: 'Missing – to check / ناقص – للتحقق',
  NOT_SELLABLE: 'Not sellable / غير صالح للبيع',
};
