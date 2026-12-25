import type { Product, ProductActor, ProductStockStatus } from '../../products/types/product.types';

export type StockMovementType =
  | 'BRANCH_OPENING' | 'STOCK_PLACEMENT' | 'UNASSIGNED_ADD' | 'UNASSIGNED_REMOVE' | 'UNASSIGNED_WRITE_OFF' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'TRANSFER_CANCEL'
  | 'OPENING_BALANCE'
  | 'MANUAL_ADD'
  | 'MANUAL_REMOVE'
  | 'STOCK_COUNT'
  | 'DAMAGE_LOSS'
  | 'RETURN_TO_STOCK'
  | 'PURCHASE_RECEIPT'
  | 'PURCHASE_RECEIPT_REVERSAL'
  | 'SALE_FULFILLMENT'
  | 'SALE_CANCEL_RESTORE'
  | 'SALE_RETURN_SELLABLE'
  | 'SALE_RETURN_REVERSAL'
  | 'SERVICE_PART_USED';

export type WiredStockMovementType = 'MANUAL_ADD' | 'MANUAL_REMOVE' | 'STOCK_COUNT' | 'DAMAGE_LOSS' | 'RETURN_TO_STOCK';

export interface StockView { quantity: number; total: number; unassigned?: number; inTransit?: number; branches: Array<{ branchId: string; name: string; isActive: boolean; quantity: number; openedAt: string | null }> }

export interface StockMovement {
  id: string;
  productId: string;
  branchId?: string | null;
  branch?: { id: string; name: string } | null;
  /** The warehouse the change was made in; absent for the shop floor. */
  warehouse?: { id: string; name: string } | null;
  movementType: StockMovementType;
  quantityChange: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string;
  note: string | null;
  referenceType: string | null;
  referenceId: string | null;
  createdById: string | null;
  createdBy: (ProductActor & { id: string }) | null;
  createdAt: string;
  product?: Pick<Product, 'id' | 'sku' | 'name' | 'trackStock' | 'stockQuantity'>;
  salesFulfillmentMovement?: { salesOrder: { id: string; orderNumber: string } } | null;
  salesFulfillmentReversalMovement?: { salesOrder: { id: string; orderNumber: string } } | null;
  receivingMetadata?: {
    receivingId: string;
    receivingItemId: string;
    supplierId: string | null;
    supplierName: string | null;
    referenceNumber: string | null;
    receivedOn: string;
    status?: 'POSTED' | 'VOIDED';
  } | null;
}

export interface ProductInventory {
  stock?: StockView;
  product: { model?: string } & Pick<Product, 'id' | 'sku' | 'name' | 'isActive' | 'trackStock' | 'stockQuantity' | 'lowStockThreshold'> & {
    stockStatus: ProductStockStatus;
  };
  onboardingStatus: 'NOT_IN_INVENTORY' | 'PENDING_ONBOARDING' | 'ONBOARDED';
  recentMovements: StockMovement[];
}

export interface BranchStockSummary { branchId: string; code: string; name: string; products: number; units: number }
export interface InventorySummary {
  unassignedUnits?: number;
  trackedProducts: number;
  lowStockProducts: number;
  outOfStockProducts: number;
  totalUnits: number;
  movementsToday: number;
  ordersAwaitingStockDeduction: number;
  recentMovements: StockMovement[];
}

export interface LowStockProduct {
  model?: string;
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  stockQuantity: number;
  lowStockThreshold: number;
  stockStatus: 'LOW_STOCK' | 'OUT_OF_STOCK';
}

export interface PaginationMeta { page: number; pageSize: number; totalItems: number; totalPages: number }

export interface CreateStockMovementInput {
  stockScope?: 'BRANCH';
  idempotencyKey?: string;
  movementType: WiredStockMovementType;
  quantity: number;
  expectedBefore: number;
  reason: string;
  note?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  warehouseId?: string;
}

export interface VerifyOpeningCountInput {
  warehouseId?: string;
  verifiedCount: number;
  reason: string;
  note?: string | null;
}

export interface StockMovementResult {
  changed: boolean;
  message: string | null;
  product: ProductInventory['product'];
  movement: StockMovement | null;
}

export interface MovementFilters {
  branchId?: string;
  productId?: string;
  movementType?: StockMovementType;
  createdById?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface InventoryListFilters { search?: string; page?: number; pageSize?: number }

export type OnboardingStatus = 'NOT_IN_INVENTORY' | 'PENDING_ONBOARDING';

export interface OnboardingWorklistItem {
  productId: string;
  sku: string;
  name: string;
  model: string;
  brand: string | null;
  barcode: string | null;
  trackStock: boolean;
  stockQuantity: number;
  status: OnboardingStatus;
}

export interface OnboardingWorklistFilters extends InventoryListFilters {
  includeArchived?: boolean;
}

export interface BatchOpeningCountItem {
  productId: string;
  openingCount: number;
  note?: string | null;
  warehouseId?: string;
}

export interface BatchOnboardingInput {
  dryRun?: boolean;
  items: BatchOpeningCountItem[];
}

export type BatchOnboardingSkipReason =
  | 'ALREADY_ONBOARDED'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_ARCHIVED' | 'UNASSIGNED_STOCK' | 'BRANCH_HAS_STOCK';

export interface BatchOnboardingSkippedItem {
  productId: string;
  reason: BatchOnboardingSkipReason;
}

export interface BatchOnboardingValidItem {
  productId: string;
  openingCount: number;
}

export interface BatchOnboardingWrittenItem extends BatchOnboardingValidItem {
  movementId: string | null;
}

export interface BatchOnboardingDryRunResult {
  dryRun: true;
  batchId: null;
  valid: BatchOnboardingValidItem[];
  skipped: BatchOnboardingSkippedItem[];
  counts: { valid: number; skipped: number };
}

export interface BatchOnboardingWriteResult {
  dryRun: false;
  batchId: string;
  written: BatchOnboardingWrittenItem[];
  skipped: BatchOnboardingSkippedItem[];
  counts: { written: number; skipped: number };
}

export type BatchOnboardingResult = BatchOnboardingDryRunResult | BatchOnboardingWriteResult;
