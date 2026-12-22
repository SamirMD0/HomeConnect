import type {
  ProductRead,
  InventoryRead,
  StockMovementRead,
  BrandRead,
  CategoryRead,
} from '@shared/lookup-contracts';
import { lookupCount, lookupGet } from './lookup-http';
import type { AuthedClient } from './hc-client';
import { serverPage, LOOKUP_PAGE_SIZE } from '../lookup/pagination';
/** Same reads as products.api.ts, inventory.api.ts and categories.ts on desktop. */
export interface ProductLookupFilters {
  search?: string;
  brand?: string;
  categoryId?: string;
  isActive?: boolean;
  /** PC list filter (products.validator.ts productListQuerySchema), applied before paging. */
  stockStatus?: ProductStockFilter;
  /** Admin only: products with no cost. The PC ignores it for other roles. */
  costMissing?: true;
}
export type ProductStockFilter = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'NOT_TRACKED';
export type ProductSort = 'name' | 'price' | 'stock' | 'updatedAt';
export async function listProducts(client: AuthedClient, filters: ProductLookupFilters, page = 1, sortBy: ProductSort = 'name') {
  return serverPage(
    await lookupGet<ProductRead[]>(client, '/products', {
      ...filters,
      page,
      pageSize: LOOKUP_PAGE_SIZE,
      sortBy,
      // Names A-Z, stock lowest first; price and recently changed highest/newest first.
      sortOrder: sortBy === 'name' || sortBy === 'stock' ? 'asc' : 'desc',
    }),
    page
  );
}
/** The PC's count of active products with this stock status (list total). Shop Wi-Fi only. */
export const countProducts = (client: AuthedClient, stockStatus: ProductStockFilter) =>
  lookupCount(client, '/products', { isActive: true, stockStatus });
export const getProduct = (client: AuthedClient, id: string) =>
  lookupGet<ProductRead>(client, `/products/${encodeURIComponent(id)}`);
export const getInventory = (client: AuthedClient, id: string) =>
  lookupGet<InventoryRead>(client, `/products/${encodeURIComponent(id)}/inventory`);
export async function listMovements(client: AuthedClient, productId: string, page = 1) {
  return serverPage(
    await lookupGet<StockMovementRead[]>(client, '/inventory/movements', {
      productId,
      page,
      pageSize: LOOKUP_PAGE_SIZE,
    }),
    page
  );
}
export async function getBrands(client: AuthedClient) {
  return (await lookupGet<{ brands: BrandRead[] }>(client, '/products/brands')).brands;
}
export const getCategories = (client: AuthedClient) =>
  lookupGet<CategoryRead[]>(client, '/categories');

/** Active products per category on the phone's copy (cloud only; the PC's /categories carries its own counts). */
/** `{ counts, uncategorized }` */
export async function getCategoryCounts(client: AuthedClient) {
  return (await lookupGet<{ counts: Record<string, number>; uncategorized: number }>(client, '/categories/product-counts'));
}
