/**
 * The PC's warehouse reads, answered from the phone's own copy. Only warehouse
 * quantities are stored: the shop floor is the branch total less the warehouses.
 * Records of these kinds were kept by older app versions too (the record store
 * takes any entity), so an update reads them without another copy from the PC.
 */
import { matchesSearch } from '@shared/search-fold';
import type { BranchPlaces, Warehouse, WarehouseMoveRow, WarehouseProduct } from '../stock/warehouse-api';

const SHOP_FLOOR = 'Shop floor';
type Query = (entity: string, where?: string, values?: string[]) => Promise<any[]>;
type Stock = { warehouseId: string; branchId: string; productId: string; quantity: number };

const heldIn = (stock: Stock[], warehouseId: string) =>
  stock.filter((row) => row.warehouseId === warehouseId).reduce((sum, row) => sum + row.quantity, 0);

/** `query` is already limited to the branches in view. Null: not a warehouse read. */
export function warehouseRead(path: string, params: URLSearchParams, query: Query, branches: string[]): Promise<unknown> | null {
  if (path === '/inventory/warehouses') return list(query);
  if (path === '/inventory/warehouses/moves') return moves(params, query);
  const places = /^\/inventory\/warehouses\/products\/([^/]+)$/.exec(path);
  if (places) return productPlaces(decodeURIComponent(places[1]!), query, branches);
  const products = /^\/inventory\/warehouses\/([^/]+)\/products$/.exec(path);
  if (products) return warehouseProductList(decodeURIComponent(products[1]!), params, query);
  return null;
}

async function list(query: Query): Promise<Warehouse[]> {
  const [warehouses, stock, branches] = await Promise.all([query('warehouse'), query('warehouse_stock'), query('branch')]);
  const names = new Map<string, string>(branches.map((branch) => [branch.id, branch.name]));
  return warehouses
    .map((row) => {
      const used = heldIn(stock, row.id);
      return {
        ...row,
        branchName: names.get(row.branchId) ?? 'Branch',
        used,
        products: (stock as Stock[]).filter((item) => item.warehouseId === row.id).length,
        utilization: row.capacity ? Math.round((used / row.capacity) * 1000) / 10 : null,
      } as Warehouse;
    })
    .sort((a, b) => a.branchName.localeCompare(b.branchName) || a.name.localeCompare(b.name));
}

async function productPlaces(productId: string, query: Query, branches: string[]) {
  const [products, warehouses, stock, names] = await Promise.all([
    query('product', "id=?", [productId]), query('warehouse'),
    query('warehouse_stock', "json_extract(data,'$.productId')=?", [productId]), query('branch'),
  ]);
  const product = products[0];
  if (!product) throw new Error('This record is not in your phone data. Sync and try again.');
  const quantities: { branchId: string; quantity: number; name?: string }[] = product.branchQuantities ?? [];
  return {
    productId,
    branches: branches.map((branchId): BranchPlaces => {
      const row = quantities.find((item) => item.branchId === branchId);
      const total = row?.quantity ?? 0;
      const own = (stock as Stock[]).filter((item) => item.branchId === branchId);
      return {
        branchId,
        branchName: names.find((branch) => branch.id === branchId)?.name ?? row?.name ?? 'Branch',
        total,
        shopFloor: Math.max(0, total - own.reduce((sum, item) => sum + item.quantity, 0)),
        warehouses: warehouses
          .filter((item) => item.branchId === branchId && item.isActive)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((item) => ({ id: item.id, name: item.name, quantity: heldIn(own, item.id) })),
      };
    }),
  };
}

async function warehouseProductList(warehouseId: string, params: URLSearchParams, query: Query) {
  const warehouse = (await query('warehouse', 'id=?', [warehouseId]))[0];
  if (!warehouse) throw new Error('This record is not in your phone data. Sync and try again.');
  const stock: Stock[] = await query('warehouse_stock', "json_extract(data,'$.warehouseId')=?", [warehouseId]);
  const ids = stock.map((row) => row.productId);
  const products = ids.length ? await query('product', `id IN (${ids.map(() => '?').join(',')})`, ids) : [];
  const search = params.get('search') ?? '';
  const items = stock
    .flatMap((row): WarehouseProduct[] => {
      const product = products.find((item) => item.id === row.productId);
      if (!product) return [];
      const total = (product.branchQuantities ?? []).find((item: { branchId: string }) => item.branchId === warehouse.branchId)?.quantity ?? 0;
      return [{ productId: row.productId, name: product.name, model: product.model ?? null, sku: product.sku ?? null,
        barcode: product.barcode ?? null, quantity: row.quantity, branchTotal: total }];
    })
    .filter((item) => matchesSearch(search, { name: item.name, code: [item.model, item.sku, item.barcode].filter(Boolean).join(' ') }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return page(items, params);
}

async function moves(params: URLSearchParams, query: Query) {
  const warehouseId = params.get('warehouseId'), productId = params.get('productId');
  const items = (await query('warehouse_move'))
    .filter((row) => (!productId || row.productId === productId)
      && (!warehouseId || row.fromWarehouseId === warehouseId || row.toWarehouseId === warehouseId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .map((row): WarehouseMoveRow => ({
      id: row.id, branchId: row.branchId, productId: row.productId, productName: row.name, quantity: row.quantity,
      fromWarehouseId: row.fromWarehouseId, toWarehouseId: row.toWarehouseId,
      from: row.fromName ?? SHOP_FLOOR, to: row.toName ?? SHOP_FLOOR, byName: row.createdByName, createdAt: row.createdAt,
    }));
  return page(items, params);
}

function page<T>(items: T[], params: URLSearchParams) {
  const number = Math.max(1, Number(params.get('page') || 1)),
    pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize') || 25)));
  return { items: items.slice((number - 1) * pageSize, number * pageSize), total: items.length, page: number, pageSize };
}
