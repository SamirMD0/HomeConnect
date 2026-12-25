import { api } from '../../../services/api';
import type { StockView, PaginationMeta } from '../types/inventory.types';

export interface TransferLine { id: string; productId: string; quantity: number; receivedQuantity: number | null; shortQuantity: number | null; product: { name: string; model?: string; sku: string }; outMovement?: PlaceMovement | null; inMovement?: PlaceMovement | null }
export interface PlaceMovement { warehouse: { name: string } | null }
export interface StockTransfer {
  id: string; number: string; status: 'DRAFT' | 'SENT' | 'RECEIVED' | 'CANCELLED';
  fromBranchId: string; toBranchId: string; fromBranch: { name: string }; toBranch: { name: string };
  notes: string | null; shortReason: string | null; cancelReason: string | null;
  createdAt: string; sentAt: string | null; receivedAt: string | null; cancelledAt: string | null;
  createdBy: { fullName: string } | null; sentBy: { fullName: string } | null; receivedBy: { fullName: string } | null; cancelledBy: { fullName: string } | null;
  items: TransferLine[];
}
export interface TransferListFilters { status?: StockTransfer['status']; dateFrom?: string; dateTo?: string }
export interface UnassignedProduct { id: string; name: string; model?: string; sku: string; stock: StockView }
const data = async <T>(promise: Promise<{ data: { data: T } }>) => (await promise).data.data;
export const branchStockApi = {
  branches: () => data<{ destinations: Array<{ id: string; name: string }>; sources: Array<{ id: string; name: string }> }>(api.get('/inventory/transfers/branches')),
  list: async (page: number, pageSize = 25, filters: TransferListFilters = {}) => { const response = await api.get('/inventory/transfers', { params: { page, pageSize, ...filters } }); return { items: response.data.data as StockTransfer[], pagination: response.data.meta.pagination as PaginationMeta }; },
  get: (id: string) => data<StockTransfer>(api.get(`/inventory/transfers/${id}`)),
  create: (input: { fromBranchId: string; toBranchId: string; items: Array<{ productId: string; quantity: number }>; notes: string; idempotencyKey: string }) => data<StockTransfer>(api.post('/inventory/transfers', input)),
  send: (id: string, places?: Array<{ lineId: string; warehouseId: string }>) => data<StockTransfer>(places?.length ? api.post(`/inventory/transfers/${id}/send`, { places }) : api.post(`/inventory/transfers/${id}/send`)),
  receive: (id: string, input: { items: Array<{ lineId: string; receivedQuantity: number; shortQuantity: number; warehouseId?: string }>; shortReason: string }) => data<StockTransfer>(api.post(`/inventory/transfers/${id}/receive`, input)),
  cancel: (id: string, reason: string) => data<StockTransfer>(api.post(`/inventory/transfers/${id}/cancel`, { reason })),
  unassigned: () => data<UnassignedProduct[]>(api.get('/inventory/unassigned')),
  placeAll: (input: { idempotencyKey: string; warehouseId?: string; items: Array<{ productId: string; quantity: number }> }) => data<{ products: number; units: number }>(api.post('/inventory/unassigned/place-all', input)),
  place: (kind: 'place' | 'write-off', input: { productId: string; quantity: number; reason: string; idempotencyKey: string; warehouseId?: string }) => data<unknown>(api.post(`/inventory/unassigned/${kind}`, input)),
};
