import type { ImportRowEdit } from '../types/product.types';
import { api } from '../../../services/api';
import {
  CreateProductInput,
  Product,
  ProductActionInput,
  ProductBulkMatching,
  ProductBulkResult,
  ProductBulkTarget,
  ProductAudit,
  ProductBrandSummary,
  ProductBrandNormalizeInput,
  ProductBrandNormalizeResult,
  ProductDuplicateMatch,
  ProductDuplicateQuery,
  ProductFilters,
  ProductLabelResult,
  ProductLabelsResult,
  ProductLabelSecretOverrideInput,
  ProductLabelsSecretOverrideInput,
  ProductPaginationMeta,
  ProductServiceJobsResult,
  UpdateProductInput,
  UpdateProductPricingInput, ProductPricingPreview,
  UpdateProductSkuInput, UpdateProductStockInput,
  UpdateProductFeaturesInput,
  ProductCostFillPreview,
  ProductImportCommitResult,
  ProductImportDecision,
  ProductImportPreview,
} from '../types/product.types';

const paramsFor = <T extends object>(values: T) => Object.fromEntries(
  Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== '')
);

/** The list filters as the list endpoint reads them, for a bulk action on every match. */
export const bulkMatchingBody = (filters: ProductFilters): Record<string, string> => {
  const matching: ProductBulkMatching = {
    search: filters.search, brand: filters.brand, categoryId: filters.categoryId, hasBarcode: filters.hasBarcode,
    trackStock: filters.trackStock, stockStatus: filters.stockStatus, costMissing: filters.costMissing || undefined,
  };
  return Object.fromEntries(Object.entries(paramsFor(matching)).map(([key, value]) => [key, String(value)]));
};

const bulkBody = (target: ProductBulkTarget) => 'productIds' in target
  ? { productIds: target.productIds }
  : { matching: bulkMatchingBody(target.matching), expectedCount: target.expectedCount };

export const productsApi = {
  list: async (filters: ProductFilters = {}): Promise<{ items: Product[]; pagination: ProductPaginationMeta }> => {
    const response = await api.get('/products', { params: paramsFor(filters) });
    return { items: response.data.data, pagination: response.data.meta.pagination };
  },
  brands: async (): Promise<ProductBrandSummary[]> =>
    (await api.get('/products/brands')).data.data.brands,
  normalizeBrands: async (input: ProductBrandNormalizeInput): Promise<ProductBrandNormalizeResult> =>
    (await api.post('/products/brands/normalize', input)).data.data,
  get: async (id: string): Promise<Product> => (await api.get(`/products/${id}`)).data.data,
  create: async (input: CreateProductInput): Promise<Product> => (await api.post('/products', input)).data.data,
  update: async (id: string, input: UpdateProductInput): Promise<Product> => (await api.patch(`/products/${id}`, input)).data.data,
  updateFeatures: async (id: string, input: UpdateProductFeaturesInput): Promise<Product> => (await api.patch(`/products/${id}/features`, input)).data.data,
  archive: async (id: string, input: ProductActionInput): Promise<Product> => (await api.post(`/products/${id}/archive`, input)).data.data,
  restore: async (id: string, input: ProductActionInput): Promise<Product> => (await api.post(`/products/${id}/restore`, input)).data.data,
  bulkArchive: async (target: ProductBulkTarget): Promise<ProductBulkResult> => (await api.post('/products/bulk/archive', bulkBody(target))).data.data,
  bulkDelete: async (target: ProductBulkTarget): Promise<ProductBulkResult> => (await api.post('/products/bulk/delete', bulkBody(target))).data.data,
  label: async (id: string, includePriceCode = false, includePrice = true): Promise<ProductLabelResult> => (await api.get(`/products/${id}/label`, { params: { includePriceCode, includePrice } })).data.data,
  // Bulk sheet printing. `includePrice` defaults to false: a shelf label must not
  // carry the cash price, and a field never requested cannot be leaked.
  labels: async (ids: string[], includePriceCode = false, includePrice = false): Promise<ProductLabelsResult> =>
    (await api.get('/products/labels', { params: { ids: ids.join(','), includePriceCode, includePrice } })).data.data,
  labelSecretPreview: async (id:string,input:ProductLabelSecretOverrideInput):Promise<ProductLabelResult> =>
    (await api.post(`/products/${id}/label/secret-preview`,input)).data.data,
  labelsSecretPreview: async (input:ProductLabelsSecretOverrideInput):Promise<ProductLabelsResult> =>
    (await api.post('/products/labels/secret-preview',input)).data.data,
  updateSku: async (id: string, input: UpdateProductSkuInput): Promise<Product> => (await api.patch(`/products/${id}/sku`, input)).data.data,
  regenerateSku: async (id: string): Promise<Product> => (await api.post(`/products/${id}/regenerate-sku`, {})).data.data,
  updateStock: async (id: string, input: UpdateProductStockInput): Promise<Product> => (await api.patch(`/products/${id}/stock`, input)).data.data,
  audit: async (id: string, page = 1, pageSize = 50): Promise<ProductAudit[]> =>
    (await api.get(`/products/${id}/audit`, { params: { page, pageSize } })).data.data,
  checkDuplicate: async (query: ProductDuplicateQuery, signal?: AbortSignal): Promise<ProductDuplicateMatch[]> =>
    (await api.get('/products/check-duplicate', { params: paramsFor(query), signal })).data.data.matches,
  serviceJobs: async (id: string, page = 1, pageSize = 10): Promise<ProductServiceJobsResult> => {
    const response = await api.get(`/products/${id}/service-jobs`, { params: { page, pageSize } });
    return { items: response.data.data, pagination: response.data.meta.pagination };
  },
  // The image endpoint is authenticated, so bytes must come through axios rather
  // than a bare <img src>, which cannot send the Bearer token.
  imageBlob: async (id: string): Promise<Blob> =>
    (await api.get(`/products/${id}/image`, { responseType: 'blob' })).data,
  uploadImage: async (id: string, file: File): Promise<Product> =>
    (await api.put(`/products/${id}/image`, file, { headers: { 'Content-Type': file.type } })).data.data,
  removeImage: async (id: string): Promise<Product> => (await api.delete(`/products/${id}/image`)).data.data,
  pricingPreview: async (id:string,installmentMonths?:number):Promise<ProductPricingPreview> => (await api.get(`/products/${id}/pricing-preview`,{params:{installmentMonths}})).data.data,
  updatePricing: async(id:string,input:UpdateProductPricingInput):Promise<Product> => (await api.patch(`/products/${id}/pricing`,input)).data.data,
  previewCostFill: async (input: { csvText?: string }): Promise<ProductCostFillPreview> =>
    (await api.post('/products/cost-fill/preview', input)).data.data,
  applyCostFill: async (items: Array<{ productId: string; costUsd: string }>): Promise<{ filled: number; skipped: number }> =>
    (await api.post('/products/cost-fill/apply', { items })).data.data,
  createImport: async (input: { fileName: string; csvText: string; sourceSystem: string; brand: string }): Promise<ProductImportPreview> =>
    (await api.post('/products/imports', input)).data.data,
  getImport: async (id: string): Promise<ProductImportPreview> =>
    (await api.get(`/products/imports/${id}`)).data.data,
  updateImport: async (id: string, categoryMappings: Record<string, string | null>, rowEdits?: ImportRowEdit[], updatedAt?: string): Promise<ProductImportPreview> =>
    (await api.patch(`/products/imports/${id}`, { categoryMappings, rowEdits, updatedAt })).data.data,
  commitImport: async (id: string, input: { decisions: ProductImportDecision[]; warehouseId?: string }): Promise<ProductImportCommitResult> =>
    (await api.post(`/products/imports/${id}/commit`, input)).data.data,
};
