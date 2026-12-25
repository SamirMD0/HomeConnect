import { authedHeaders, HcApiError, requestJson, type AuthedClient } from '../api/hc-client';
import { lookupGet, lookupParams } from '../api/lookup-http';

/** The PC's warehouse routes (/inventory/warehouses). In cloud mode the same reads come from the phone's data. */

export interface Warehouse {
  id: string; branchId: string; name: string; contact: string | null; phone: string | null;
  capacity: number | null; isActive: boolean; createdAt: string;
  branchName: string; used: number; products: number; utilization: number | null;
}
export interface WarehouseProduct { productId: string; name: string; model: string | null; sku: string | null; barcode: string | null; quantity: number; branchTotal: number }
export interface PlaceAmount { id: string; name: string; quantity: number }
/** One branch's stock of one product by place. Only active warehouses are named. */
export interface BranchPlaces { branchId: string; branchName: string; total: number; shopFloor: number; warehouses: PlaceAmount[] }
export interface ProductPlaces { productId: string; branches: BranchPlaces[] }
export interface WarehouseMoveRow {
  id: string; branchId: string; productId: string; productName: string; quantity: number;
  fromWarehouseId: string | null; toWarehouseId: string | null; from: string; to: string; byName: string; createdAt: string;
}
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface MoveStockPayload { productId: string; quantity: number; fromWarehouseId: string | null; toWarehouseId: string | null }
export interface WarehousePayload { name: string; contact: string | null; phone: string | null; capacity: number | null; isActive?: boolean }

const PATH = '/inventory/warehouses';

/** A read for one branch, which may not be the selected one (a sale from another branch, a return). */
const scoped = <T>(client: AuthedClient, path: string, branchId: string) =>
  requestJson<T>(`${client.baseUrl}/api/v1${path}`, {
    method: 'GET',
    headers: { ...authedHeaders(client), ...(branchId ? { 'X-Branch-Scope': branchId } : {}) },
  });

/** A PC from before warehouses has no such route: it has none, which is not a failure. */
const orNone = <T>(none: T) => (error: unknown): T => {
  if (error instanceof HcApiError && error.status === 404) return none;
  throw error;
};

export const listWarehouses = (client: AuthedClient) =>
  lookupGet<Warehouse[]>(client, PATH).catch(orNone<Warehouse[]>([]));

export const branchPlaces = (client: AuthedClient, productId: string, branchId: string) =>
  scoped<ProductPlaces>(client, `${PATH}/products/${encodeURIComponent(productId)}`, branchId)
    .then((places) => places.branches.find((branch) => branch.branchId === branchId) ?? null)
    .catch(orNone<BranchPlaces | null>(null));

export const warehouseProducts = (client: AuthedClient, warehouseId: string, params: { search?: string; page?: number; pageSize?: number }) => {
  const query = lookupParams(params);
  return lookupGet<Page<WarehouseProduct>>(client, `${PATH}/${encodeURIComponent(warehouseId)}/products${query ? `?${query}` : ''}`);
};

export const warehouseMoves = (client: AuthedClient, params: { warehouseId?: string; productId?: string; page?: number; pageSize?: number }) =>
  lookupGet<Page<WarehouseMoveRow>>(client, `${PATH}/moves`, params);

const send = <T>(client: AuthedClient, path: string, method: 'POST' | 'PATCH', body: object, branchId: string) =>
  requestJson<T>(`${client.baseUrl}/api/v1${path}`, {
    method,
    headers: { ...authedHeaders(client), ...(branchId ? { 'X-Branch-Scope': branchId } : {}) },
    body: JSON.stringify(body),
  });

/** Shop Wi-Fi only. The key makes a repeat of the same move move the goods once. */
export const moveStockNow = (client: AuthedClient, payload: MoveStockPayload, idempotencyKey: string, branchId: string) =>
  send<unknown>(client, `${PATH}/moves`, 'POST', { ...payload, idempotencyKey }, branchId);

/** Admin, shop Wi-Fi only: there is no queued action for creating or editing a warehouse. */
export const createWarehouse = (client: AuthedClient, payload: WarehousePayload, branchId: string) =>
  send<Warehouse>(client, PATH, 'POST', payload, branchId);
export const updateWarehouse = (client: AuthedClient, id: string, payload: WarehousePayload, branchId: string) =>
  send<Warehouse>(client, `${PATH}/${encodeURIComponent(id)}`, 'PATCH', payload, branchId);
