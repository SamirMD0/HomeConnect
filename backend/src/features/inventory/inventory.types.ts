import { Role, StockMovementType } from '@prisma/client';

export const INVENTORY_QUANTITY_LIMIT = 100_000;

export const ACTIVE_STOCK_MOVEMENT_TYPES = [
  StockMovementType.OPENING_BALANCE,
  StockMovementType.MANUAL_ADD,
  StockMovementType.MANUAL_REMOVE,
  StockMovementType.STOCK_COUNT,
  StockMovementType.DAMAGE_LOSS,
  StockMovementType.RETURN_TO_STOCK,
] as const;

export const RESERVED_STOCK_MOVEMENT_TYPES = [
  StockMovementType.PURCHASE_RECEIPT,
  StockMovementType.PURCHASE_RECEIPT_REVERSAL,
  StockMovementType.SALE_FULFILLMENT,
  StockMovementType.SALE_CANCEL_RESTORE,
  StockMovementType.SALE_RETURN_REVERSAL,
  StockMovementType.SERVICE_PART_USED,
] as const;

export interface InventoryUser {
  userId: string;
  role: Role | string;
  /** A paired admin phone's cloud action: its PIN replaces the account password. */
  pinConfirmed?: boolean;
}

export interface InventoryRequestContext {
  requestId?: string | null;
  ipAddress?: string | null;
}

export interface StockMovementBaseInput {
  quantity: number;
  expectedBefore?: number;
  reason: string;
  note?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
}

export interface GuardedStockMovementInput extends StockMovementBaseInput {
  /** Required unless a paired admin phone's PIN confirmed the cloud action. */
  accountPassword?: string;
}

export interface StockCountInput extends Omit<GuardedStockMovementInput, 'quantity'> {
  targetTotal: number;
}

export interface VerifyOpeningCountInput {
  verifiedCount: number;
  reason: string;
  note?: string | null;
}

export interface MovementListInput {
  productId?: string;
  movementType?: StockMovementType;
  createdById?: string;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
}

export interface LowStockListInput {
  search?: string;
  page?: number;
  pageSize?: number;
}

export type OnboardingStatus = 'NOT_IN_INVENTORY' | 'PENDING_ONBOARDING';

export interface OnboardingWorklistInput {
  search?: string;
  includeArchived?: boolean;
  page?: number;
  pageSize?: number;
}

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

export interface BatchOpeningCountItem {
  productId: string;
  openingCount: number;
  note?: string | null;
}

export interface BatchVerifyOpeningCountInput {
  dryRun?: boolean;
  items: BatchOpeningCountItem[];
}

export type BatchOnboardingSkipReason =
  | 'ALREADY_ONBOARDED'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_ARCHIVED';

export interface BatchOnboardingSkippedItem {
  productId: string;
  reason: BatchOnboardingSkipReason;
}

export interface BatchOnboardingValidItem {
  productId: string;
  openingCount: number;
}

export interface BatchOnboardingWrittenItem extends BatchOnboardingValidItem {
  movementId: string;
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

export type StockIntegrityStatus = 'NOT_IN_INVENTORY' | 'PENDING_ONBOARDING' | 'OK' | 'MISMATCH';

export interface StockIntegrityItem {
  productId: string;
  sku: string;
  name: string;
  trackStock: boolean;
  stockQuantity: number;
  ledgerSum: number;
  movementCount: number;
  hasOpeningBalance: boolean;
  lastQuantityAfter: number | null;
  status: StockIntegrityStatus;
}

export interface StockIntegrityResult {
  available: true;
  checkedAt: string;
  totalProducts: number;
  ok: number;
  notInInventory: number;
  pendingOnboarding: number;
  mismatch: number;
  items: StockIntegrityItem[];
}

export interface StockIntegrityUnavailable {
  available: false;
  checkedAt: string;
  message: string;
}

export type MaintenanceStockIntegrity = StockIntegrityResult | StockIntegrityUnavailable;
