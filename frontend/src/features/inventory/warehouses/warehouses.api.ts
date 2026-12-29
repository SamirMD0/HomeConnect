import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../../services/api';
import type { ProductImage } from '../../products/types/product.types';
import { withBranchScope } from '../../branches/scope/branch-scope-store';

export interface Warehouse {
  id: string; branchId: string; name: string; contact: string | null; phone: string | null;
  capacity: number | null; isActive: boolean; createdAt: string;
}
export interface WarehouseRow extends Warehouse { branchName: string; used: number; products: number; utilization: number | null }
export interface WarehouseInput { name: string; contact: string | null; phone: string | null; capacity: number | null; isActive: boolean }
export interface WarehouseProduct { productId: string; name: string; model: string | null; sku: string; barcode: string | null; quantity: number; branchTotal: number }
export interface WarehouseMoveRow { id: string; productId: string; productName: string; quantity: number; from: string; to: string; byName: string; createdAt: string }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface PlaceQuantity { id: string; name: string; quantity: number }
export interface BranchPlaces { branchId: string; branchName: string; total: number; shopFloor: number; warehouses: PlaceQuantity[] }
export interface MoveStockInput { productId: string; quantity: number; fromWarehouseId: string | null; toWarehouseId: string | null; idempotencyKey: string }

export interface MoveStockBatchInput { fromWarehouseId: string | null; toWarehouseId: string | null; idempotencyKey: string; lines: Array<{ productId: string; quantity: number }> }
export interface ProductAtPlaces {
  productId: string; name: string; model: string | null; sku: string; image: ProductImage | null;
  total: number; shopFloor: number; warehouses: Array<{ id: string; quantity: number }>;
}

/** The most lines one move may carry; the server refuses more. */
export const MAX_MOVE_LINES = 200;

/** The address of the Move stock page. `back` is where its Back link returns. */
export function moveStockPath({ branchId, from, productId, back }: { branchId: string; from?: string; productId?: string; back: string }) {
  const params = new URLSearchParams({ branch: branchId });
  if (from) params.set('from', from);
  if (productId) params.set('products', productId);
  params.set('back', back);
  return `/inventory/warehouses/move?${params}`;
}

const data = async <T>(promise: Promise<{ data: { data: T } }>) => (await promise).data.data;
const base = '/inventory/warehouses';
/** A branch given here wins over the header selector, so a record's own places are read and written. */
const scoped = (branchId: string | undefined, params?: object) => branchId
  ? withBranchScope(branchId, params ? { params } : {})
  : params ? { params } : {};

export const warehousesApi = {
  list: (branchId?: string) => data<WarehouseRow[]>(api.get(base, scoped(branchId))),
  create: (input: WarehouseInput) => data<Warehouse>(api.post(base, input)),
  update: (warehouse: Pick<Warehouse, 'id' | 'branchId'>, input: WarehouseInput) =>
    data<Warehouse>(api.patch(`${base}/${warehouse.id}`, input, withBranchScope(warehouse.branchId))),
  products: (id: string, params: { search?: string; page: number; pageSize: number }) =>
    data<Page<WarehouseProduct>>(api.get(`${base}/${id}/products`, { params })),
  moves: (params: { warehouseId?: string; productId?: string; page: number; pageSize: number }) =>
    data<Page<WarehouseMoveRow>>(api.get(`${base}/moves`, { params })),
  moveMany: (branchId: string, input: MoveStockBatchInput) => data<{ pieces: number }>(api.post(`${base}/moves/batch`, input, withBranchScope(branchId))),
  places: (branchId: string, productIds: string[]) =>
    data<{ items: ProductAtPlaces[] }>(api.get(`${base}/places`, withBranchScope(branchId, { params: { productIds: productIds.join(',') } }))),
  /** `all` covers every branch the viewer may see; a branch id only that one. */
  productPlaces: (productId: string, branchId = 'all') =>
    data<{ productId: string; branches: BranchPlaces[] }>(api.get(`${base}/products/${productId}`, withBranchScope(branchId))),
};

export const warehouseKeys = {
  all: ['inventory', 'warehouses'] as const,
  list: (branchId?: string) => [...warehouseKeys.all, 'list', branchId ?? 'view'] as const,
  product: (productId: string, branchId: string) => [...warehouseKeys.all, 'product', productId, branchId] as const,
  places: (branchId: string, productIds: string[]) => [...warehouseKeys.all, 'places', branchId, productIds.join(',')] as const,
  products: (id: string, params: object) => [...warehouseKeys.all, 'products', id, params] as const,
  moves: (params: object) => [...warehouseKeys.all, 'moves', params] as const,
};

/** Every screen that shows a quantity, after stock or a place changed. */
export const invalidateStockQueries = (client: QueryClient) => Promise.all(
  [['inventory'], ['products'], ['new-sale'], ['dashboard']].map((queryKey) => client.invalidateQueries({ queryKey })),
);
