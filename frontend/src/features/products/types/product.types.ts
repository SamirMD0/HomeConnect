import type { ServiceJob } from '../../service/types/service.types';
import type { PricingCalculationMode, PricingPreview, PricingSource, ProductPricingConfigurationInput, ProductPricingInput } from '../../pricing/types/pricing.types';

export interface ProductActor {
  fullName: string;
  username: string;
}

/** An external link, or bytes stored on the server and fetched from the image endpoint. */
export type ProductImage =
  | { source: 'URL'; url: string }
  | { source: 'UPLOAD'; mimeType: string; byteSize: number; updatedAt: string };

export interface ProductFeatureHighlight {
  iconCode: string;
  label?: string | null;
  value?: string | null;
  position: number;
}

export interface UpdateProductFeaturesInput {
  featureHighlights: ProductFeatureHighlight[];
}

export interface Product {
  stock?: import('../../inventory/types/inventory.types').StockView;
  /** Admin-only USD inventory snapshots; omitted for staff and older servers. */
  averageCostUsd?: string | null;
  inventoryValueUsd?: string;
  valuedQuantity?: number;
  costBasis?: 'ACTUAL' | 'ESTIMATED' | 'MISSING';
  /** Admin-only: no cost price and no valued cost. */
  costMissing?: boolean;
  costPrice?: string | null;
  id: string;
  sku: string;
  name: string;
  model: string;
  barcode: string | null;
  brand: string | null;
  categoryId?: string | null;
  categoryPath?: string | null;
  price: string | null;
  discount: string | null;
  netPrice: string | null;
  priceCurrency?: 'USD' | 'LBP';
  taxProfileId?: string | null;
  priceIncludesVat?: boolean;
  isActive: boolean;
  imageUrl: string | null;
  image: ProductImage | null;
  notes: string | null;
  labelBarcodeSource: LabelBarcodeSource;
  pricingCardTemplateId?: string | null;
  trackStock: boolean;
  stockQuantity: number;
  lowStockThreshold: number | null;
  stockStatus: ProductStockStatus;
  specifications: ProductSpecification[];
  specificationNotes: string | null;
  featureHighlights?: ProductFeatureHighlight[];
  exactMatch?: boolean;
  /**
   * List-only. True when the product has never had a stock movement and was
   * never switched on for tracking — it exists in the catalogue but has not
   * been brought into inventory. Absent on the single-product read, where the
   * inventory panel reports the fuller onboarding status instead.
   */
  notInInventory?: boolean;
  createdAt: string;
  updatedAt: string;
  createdById?: string;
  updatedById?: string | null;
  createdBy?: ProductActor;
  updatedBy?: ProductActor | null;
  pricing?: ({pricingAvailable:true;mode:ProductPricingMode;source:PricingSource;pricingPresetId:string|null;presetName:string|null;useCustomPricing:boolean;installmentEnabled:boolean;cashPrice:string;cashPriceExVat?:string;vatAmount?:string;cashPriceIncVat?:string;taxRatePercent?:string;taxCode?:string;installmentPrice?:string;downPayment?:string;remaining?:string;monthlyPayment?:string;lastInstallmentPayment?:string;installmentMonths?:number;costPrice?:string;configuration?:ProductPricingFields;warnings:string[]} | ({pricingAvailable:false;mode:ProductPricingMode;reason:string;pricingPresetId:string|null;presetName:string|null;useCustomPricing:boolean;installmentEnabled:boolean;costPrice?:string|null;configuration?:ProductPricingFields}));
}

export interface ProductLabelData {
  id: string;
  name: string;
  model: string;
  brand: string | null;
  sku: string;
  barcodeValue: string;
  barcodeSource: Exclude<LabelBarcodeSource, 'AUTO'>;
  internalPriceCode?: string | null;
  staffLabelCode?: string | null;
  secretPrice?: string | null;
  cashPrice?: string | null;
  cashPriceExVat?: string | null;
  cashPriceIncVat?: string | null;
  vatAmount?: string | null;
  taxRatePercent?: string | null;
  taxCode?: string | null;
}

export type ProductLabelWarningCode =
  | 'NOT_FOUND'
  | 'ARCHIVED_EXCLUDED'
  | 'NO_PRICING'
  | 'MANUFACTURER_BARCODE_MISSING'
  | 'FALLBACK_TO_SKU'
  | 'SECRET_PRESET_NOT_SET'
  | 'SECRET_ABOVE_PUBLIC'
  | 'SECRET_EQUALS_PUBLIC'
  | 'SECRET_BELOW_COST'
  | 'SECRET_NO_COST'
  | 'SECRET_ENCODING_NOT_SET'
  | 'SECRET_ENCODING_FAILED'
  | 'SECRET_DISCOUNT_STAGES_UNSAFE'
  | 'SECRET_PRICE_FAILED';

export interface ProductLabelWarning {
  productId: string;
  code: ProductLabelWarningCode;
  name?: string;
}

export interface ProductLabelSecretOverrideInput {
  includePriceCode:boolean;
  includePrice:boolean;
  hiddenPricingPresetId:string;
  encodingPresetId:string;
  manualDiscountStages?:number[];
}

export interface ProductLabelsSecretOverrideInput extends ProductLabelSecretOverrideInput {
  ids:string[];
  includeArchived:boolean;
}

export interface ProductLabelsResult {
  labels: ProductLabelData[];
  warnings: ProductLabelWarning[];
}

export interface ProductLabelResult {
  payload: ProductLabelData;
  warnings: ProductLabelWarning[];
}

export type LabelBarcodeSource = 'AUTO' | 'SKU' | 'MANUFACTURER';
export type ProductPricingMode = 'PRESET' | 'CUSTOM' | 'MANUAL' | 'NONE';
export type ProductStockStatus = 'NOT_TRACKED' | 'NOT_COUNTED' | 'OUT_OF_STOCK' | 'LOW_STOCK' | 'IN_STOCK';
export interface ProductSpecification { label: string; value: string }
export interface ProductStockInput {
  trackStock: boolean; stockQuantity: number; lowStockThreshold: number | null;
}
// Stock settings and SKU are admin-role work as of v1.8.1: no reason, no password.
export interface UpdateProductStockInput {
  trackStock: boolean;
  lowStockThreshold: number | null;
}
export interface UpdateProductSkuInput { sku: string }

export interface ProductAudit {
  id: string;
  action: string;
  changedByName: string;
  changedByUsername: string;
  changedAt: string;
  reason: string;
  beforeValues: Record<string, unknown>;
  afterValues: Record<string, unknown>;
}

export interface ProductPaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface ProductBrandSummary {
  canonical: string;
  productCount: number;
  spellings: string[];
  spellingCounts: Array<{ spelling: string; productCount: number }>;
}

export interface ProductBrandNormalizeInput {
  sourceBrands: string[];
  targetBrand: string;
  reason: string;
  dryRun?: boolean;
}

export interface ProductBrandNormalizeProduct {
  model?: string;
  id: string;
  sku: string;
  name: string;
  brand: string | null;
}

export interface ProductBrandNormalizeDryRunResult {
  targetBrand: string;
  affectedCount: number;
  products: ProductBrandNormalizeProduct[];
  warnings: string[];
}

export interface ProductBrandNormalizeWriteResult {
  targetBrand: string;
  updatedCount: number;
  products: ProductBrandNormalizeProduct[];
}

export type ProductBrandNormalizeResult = ProductBrandNormalizeDryRunResult | ProductBrandNormalizeWriteResult;

export interface ProductFilters {
  search?: string;
  isActive?: boolean;
  brand?: string;
  categoryId?: string;
  hasBarcode?: boolean;
  trackStock?: boolean;
  stockStatus?: ProductStockFilter;
  /** Admin only; the server ignores it for other roles. */
  costMissing?: boolean;
  /** Products whose price card prints with this template, or with none at all. */
  cardTemplateId?: string;
  missingCardTemplate?: boolean;
  sortBy?: ProductSortBy;
  sortOrder?: ProductSortOrder;
  page?: number;
  pageSize?: number;
}

/**
 * The first four mirror `ProductStockStatus`, so filtering by one returns
 * exactly the rows whose badge shows it. `NOT_IN_INVENTORY` is the extra case:
 * never brought into inventory at all.
 */
export type ProductStockFilter = ProductStockStatus | 'NOT_IN_INVENTORY';

/**
 * What the toolbar can change, keyed by URL parameter name.
 *
 * `isActive` is excluded on purpose: it is stored as the `status` tab, so a
 * patch containing it would write a second parameter the page never reads.
 * Keeping it out of the type makes that a compile error rather than a filter
 * that silently does nothing.
 */
export type ProductFilterPatch = Partial<Omit<ProductFilters, 'isActive'>>;

export type ProductSortBy = 'name' | 'model' | 'brand' | 'price' | 'stock' | 'createdAt' | 'updatedAt';
export type ProductSortOrder = 'asc' | 'desc';

export interface CreateProductInput extends ProductPricingConfigurationInput {
  name: string;
  model: string;
  barcode?: string | null;
  brand?: string | null;
  categoryId?: string | null;
  price?: string | null;
  discount?: string | null;
  imageUrl?: string | null;
  notes?: string | null;
  labelBarcodeSource?: LabelBarcodeSource;
  specifications?: ProductSpecification[];
  specificationNotes?: string | null;
  trackStock?: boolean;
  lowStockThreshold?: number | null;
  pricingCardTemplateId?: string | null;
}

export type ProductImportRowStatus = 'READY' | 'CONFLICT' | 'INVALID';
export type ProductImportDecisionAction = 'CREATE' | 'MERGE' | 'COMBINE' | 'EXCLUDE';
export type ProductImportInventoryAction = 'KEEP' | 'OPEN_BRANCH' | 'OPENING' | 'RECONCILE';

export interface ProductImportMatch {
  id: string;
  sku: string;
  name: string;
  model: string;
  brand: string | null;
  isActive: boolean;
  trackStock: boolean;
  stockQuantity: number;
  hasOpeningBalance: boolean;
  unassignedQuantity?: number;
  branchStock?: Array<{ branchId: string; quantity: number; counted: boolean; warehouses?: Array<{ id: string; quantity: number }> }>;
  /** SAME: suggested merge. POSSIBLE: shown side by side, default add as new. */
  bucket?: 'SAME' | 'POSSIBLE';
  reasons?: string[];
  similarity?: number;
}

export type ProductImportMatchBucket = 'SAME' | 'POSSIBLE' | 'DIFFERENT' | 'NEW';
export type ProductImportConflictKind = 'FILE_CODE' | 'FILE_SIMILAR' | 'EXTERNAL_CODE' | 'MODEL' | 'NAME_MODEL' | 'LIKELY_SAME' | 'POSSIBLE' | 'CATEGORY';

export interface ProductImportSimilarRow {
  rowNumber: number;
  externalCode: string;
  description: string;
  brand: string | null;
  bucket: 'SAME' | 'POSSIBLE';
  reasons: string[];
}

export interface ProductImportLookAlike {
  productId?: string;
  rowNumber?: number;
  label: string;
  reasons: string[];
}

export interface ImportRowEdit {
  rowNumber: number;
  name?: string;
  model?: string;
  brand?: string | null;
}

export interface ProductImportPreviewRow {
  sharedCode?: boolean;
  model?: string;
  original?: { name: string; brand: string | null; model: string };
  editedFields?: Array<'name' | 'model' | 'brand'>;
  rowNumber: number;
  family: string;
  externalCode: string;
  description: string;
  brand?: string | null;
  productType?: string | null;
  quantity: number;
  costUsd: string | null;
  categoryId?: string | null;
  issues: string[];
  status: ProductImportRowStatus;
  conflicts: Array<{ kind: ProductImportConflictKind; message: string; productId?: string; rowNumber?: number }>;
  matches: ProductImportMatch[];
  similarRows?: ProductImportSimilarRow[];
  differentFrom?: ProductImportLookAlike[];
  matchBucket?: ProductImportMatchBucket;
  suggestedDecision?: Pick<ProductImportDecision, 'action' | 'targetProductId' | 'targetRowNumber' | 'inventoryAction'> | null;
  costMissing?: boolean;
  quantityFixable?: boolean;
  fileQuantity?: string;
  /** M9: a negative file quantity; the product starts at 0 and this many units go to Missing – to check. */
  missingQuantity?: number;
  layout?: 'REPORT' | 'ORGANIZED';
  categoryCandidates?: string[];
  specifications?: Array<{ label: string; value: string }>;
  specificationNotes?: string | null;
  reviewStatus?: string | null;
  reviewNotes?: string | null;
}

export interface ProductImportPreview {
  updatedAt?: string;
  id: string;
  fileName: string;
  fileHash: string;
  sourceSystem: string;
  brand: string;
  status: 'DRAFT' | 'COMMITTED';
  createdAt: string;
  committedAt: string | null;
  categoryMappings: Record<string, string | null>;
  families: string[];
  layout?: 'REPORT' | 'ORGANIZED';
  categoryGroups?: Array<{ key: string; label: string; suggestedCategory: string | null; family?: string | null; candidates?: string[]; sourceFamily?: string; path?: string }>;
  previousCommittedImport: { id: string; committedAt: string | null } | null;
  counts: {
    total: number; ready: number; conflicts: number; invalid: number; quantity: number;
    costMissing?: number; needsReview?: number;
    /** M9: rows with a negative quantity and their units. */
    missing?: number; missingUnits?: number;
    buckets?: { same: number; possible: number; different: number; new: number };
  };
  rows: ProductImportPreviewRow[];
  result?: ProductImportCommitResult | null;
}

export interface ProductImportDecision {
  rowNumber: number;
  action: ProductImportDecisionAction;
  targetProductId?: string;
  targetRowNumber?: number;
  placeUnassignedIn?: string;
  expectedStock?: { branchId: string; quantity: number; counted: boolean; unassignedQuantity: number; warehouseQuantity?: number };
  mergeFields?: Array<'name' | 'model' | 'brand' | 'category' | 'specifications'>;
  inventoryAction?: ProductImportInventoryAction;
  /** Replaces an invalid file quantity. */
  quantity?: number;
}

export interface ProductCostFillOption { costUsd: string; origin: 'CSV' | 'APP'; code: string; name: string; nameMatches: boolean }
export interface ProductCostFillRow {
  productId: string;
  sku: string;
  code: string;
  name: string;
  brand: string | null;
  status: 'MATCH' | 'CHECK';
  reason: 'NAME_DIFFERS' | 'DIFFERENT_COSTS' | null;
  options: ProductCostFillOption[];
}
export interface ProductCostFillPreview {
  rows: ProductCostFillRow[];
  counts: { missing: number; matched: number; check: number; notFound: number; otherCurrency: number; fileCosts: number; fileWithoutCost: number };
}

export interface ProductImportCommitResult {
  unlinked?: Array<{ rowNumber: number; externalCode: string; productId: string }>;
  importId: string;
  summary: { created: number; merged: number; combined: number; excluded: number; openingCounts: number; reconciled: number; costMissing?: number; missingEntries?: number; missingUnits?: number; placed?: number };
  items: Array<{ rowNumber: number; action: string; productId?: string }>;
}

/**
 * The relaxed product-edit endpoint. Pricing fields are deliberately absent —
 * they belong to the strict pricing endpoint, and the backend schema is `.strict()`
 * so sending one here is a 400 rather than a silent no-op.
 */
export type UpdateProductInput = Partial<Omit<
  CreateProductInput,
  keyof ProductPricingConfigurationInput | 'trackStock' | 'lowStockThreshold'
>>;

/** Archive and restore stay strict: a typed reason. */
/** Archive and restore: no typed reason; the server writes a fixed audit reason. */
export interface ProductActionInput {
  reason?: string;
}

export type ProductBulkAction = 'ARCHIVE' | 'DELETE';

/** Why a selected product was left alone by a bulk action. */
export type ProductBulkKeepReason =
  | 'NOT_FOUND' | 'ALREADY_ARCHIVED' | 'NOT_ARCHIVED'
  | 'SALES_HISTORY' | 'STOCK_HISTORY' | 'PURCHASE_HISTORY' | 'REPAIR_HISTORY' | 'PRINT_HISTORY' | 'OTHER_HISTORY';

/** The list filters a bulk action matches; the status comes from the action. */
export type ProductBulkMatching = Pick<ProductFilters, 'search' | 'brand' | 'categoryId' | 'hasBarcode' | 'trackStock' | 'stockStatus' | 'costMissing'>;

/** Either the chosen products, or every product matching the filters with the count the admin confirmed. */
export type ProductBulkTarget =
  | { productIds: string[] }
  | { matching: ProductBulkMatching; expectedCount: number };

export interface ProductBulkResult {
  action: ProductBulkAction;
  requested: number;
  done: number;
  doneIds: string[];
  kept: Array<{ id: string; name: string | null; sku: string | null; model?: string | null; reason: ProductBulkKeepReason }>;
  keptByReason: Partial<Record<ProductBulkKeepReason, number>>;
}

export interface ProductDuplicateQuery {
  name?: string;
  model?: string;
  brand?: string | null;
  barcode?: string | null;
  sku?: string | null;
  excludeProductId?: string;
}

export type ProductDuplicateReason = 'BARCODE_TAKEN' | 'SKU_TAKEN' | 'SAME_NAME_MODEL' | 'SAME_MODEL_BRAND';

export interface ProductDuplicateMatch {
  id: string;
  name: string;
  model: string;
  brand: string | null;
  sku: string;
  barcode: string | null;
  isActive: boolean;
  reason: ProductDuplicateReason;
}

export interface ProductServiceJobsResult {
  items: ServiceJob[];
  pagination: ProductPaginationMeta;
}

export interface ProductPricingFields { costPrice?:string|null;priceCurrency?:'USD'|'LBP';pricingPresetId?:string|null;useCustomPricing:boolean;installmentEnabled:boolean;customExpensePercent?:string|null;customProfitPercent?:string|null;customDiscountBufferPercent?:string|null;customInstallmentMarkupPercent?:string|null;customDownPaymentPercent?:string|null;customInstallmentMonths?:number|null;customCalculationMode?:PricingCalculationMode|null;taxProfileId?:string|null;priceIncludesVat?:boolean }
export type UpdateProductPricingInput=ProductPricingInput;
export type ProductPricingPreview=PricingPreview;
