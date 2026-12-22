import { lowStockLimit } from './low-stock';
/** One read policy for PC responses and relay projections. Derived costs never
 * become authority for selling prices or the existing label-secret workflow. */
const hiddenCostFields = new Set([
  'costPrice', 'averageCostUsd', 'inventoryValueUsd', 'valuedQuantity', 'costBasis',
  'unitCostUsd', 'costUsd', 'costStartingValueUsd', 'costBackfilledAt', 'damagedLossUsd',
  'inventoryCostAdjustments', 'costAdjustments', 'profit', 'losses', 'totalLossUsd',
  'unitCost', 'costOfGoods', 'grossProfit', 'marginPercent', 'stockValue', 'retailValue',
  'potentialProfit', 'inTransitValue', 'totalInventoryValue', 'estimatedSalesValue',
  'estimatedLineCount', 'missingCostProducts', 'productsWithoutCost', 'estimatedCost',
  'fxDifferenceUsd', 'fxOpeningRate', 'gainUsd', 'exchangeDifferences', 'netProfit', 'costMissing',
  ...accountingFieldNames(),
]);

/** Every field the accounting layer (Phase 4) adds: ids, settings, accounts,
 * rules, entries, lines, totals, source snapshots and revision metadata. Staff
 * never see them, and sync never carries them for any role. */
function accountingFieldNames(): readonly string[] {
  return [
    'accountingLocationCostUsd', 'accountingGroupId', 'ledgerAccountId', 'counterAccountId', 'accountSystemKey',
    'exactInventoryUsd', 'postedUsd', 'exactUsd', 'openingEntryId', 'captureLiveAt', 'homeBranchId', 'reportCurrency', 'sourceEvent',
    'accountingSettings', 'ledgerAccount', 'ledgerAccounts', 'postingRule', 'postingRules', 'journalEntry', 'journalEntries',
    'journalLine', 'journalLines', 'accountingEvent', 'accountingEvents', 'accountingEventChanges', 'accountingSourceChanges',
    'accountingSourceState', 'accountingSourceStates', 'accountingPeriod', 'accountingPeriods', 'accountingPeriodEvents',
    'accountingValuationPool', 'accountingValuationPools', 'accountingInventoryPosition', 'accountingInventoryPositions',
  ];
}
const accountingFields = new Set(accountingFieldNames());

/** Removes accounting fields at every depth, whatever the role. Used at the sync
 * boundary: the books stay on the shop PC, admin phones included. */
export function withoutAccountingFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutAccountingFields) as T;
  if (!value || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !accountingFields.has(key))
    .map(([key, child]) => [key, withoutAccountingFields(child)])) as T;
}

export function projectCostVisibility<T>(value: T, role?: string): T {
  if (role === 'ADMIN') return value;
  if (Array.isArray(value)) return value.map(item => projectCostVisibility(item, role)) as T;
  if (!value || typeof value !== 'object') return value;
  // Keep Date/Decimal serialization intact. API records and JSON snapshots are
  // plain objects; their nested records and arrays are visited recursively.
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !hiddenCostFields.has(key))
    .map(([key, child]) => [key, projectCostVisibility(child, role)])) as T;
}

export interface BranchQuantity { branchId: string; quantity: number; openedAt?: string | null; name?: string }
type Data = Record<string, any>;
/** `counted` is whether any branch row in view was ever counted (openedAt); like the PC, an uncounted zero is NOT_COUNTED, not out of stock. Unknown (legacy copies): out. */
const status = (product: Data, quantity: number, counted?: boolean) => !product.trackStock ? 'NOT_TRACKED' : quantity === 0 ? (counted === false ? 'NOT_COUNTED' : 'OUT_OF_STOCK') : quantity <= lowStockLimit(product.lowStockThreshold) ? 'LOW_STOCK' : 'IN_STOCK';

export const STOCK_SYNC_MESSAGE = 'Sync stock data before counting or changing stock. / زامن بيانات المخزون أولًا.';
export function hasBranchStockSnapshot(value: unknown): boolean {
  return !!value && typeof value === 'object' && (Array.isArray((value as Data).branchQuantities) || Array.isArray((value as Data).stock?.branches));
}

/** An old relay cannot project branch data for its devices. Strip the new stock
 * fields at the transport boundary until the relay explicitly supports them. */
export function legacyStockProjection(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(legacyStockProjection);
  if (!value || typeof value !== 'object') return value;
  const hidden = new Set(['branchQuantities', 'unassignedQuantity', 'unassignedStartingQuantity', 'inTransitQuantity', 'stock', 'branchStock', 'branchId', 'branch']);
  return Object.fromEntries(Object.entries(value).filter(([key]) => !hidden.has(key)).map(([key, item]) =>
    // New movement balances belong to individual locations. An old relay has
    // no safe device projection for that history, even after removing IDs.
    [key, key === 'recentMovements' ? [] : legacyStockProjection(item)]));
}

/** The relay retains the PC's total. Per-device projection removes balances and
 * history outside that device's grants, including for ACCOUNTANT. */
export function deviceStockProjection<T>(value: T, branchIds: readonly string[], role: string): T {
  value = projectCostVisibility(value, role);
  if (!value || typeof value !== 'object' || !Array.isArray((value as Data).branchQuantities)) return value;
  const source = value as Data;
  const branches = (source.branchQuantities as BranchQuantity[]).filter((row) => branchIds.includes(row.branchId));
  const permitted = branches.reduce((sum, row) => sum + row.quantity, 0);
  const quantity = role === 'ADMIN' ? source.stockQuantity : permitted;
  const result: Data = { ...source, branchQuantities: branches, stockQuantity: quantity, stockStatus: status(source, quantity, branches.length ? branches.some((row) => !!row.openedAt) : undefined) };
  if (role !== 'ADMIN') { delete result.unassignedQuantity; delete result.inTransitQuantity; }
  if (source.inventory) {
    result.inventory = { ...source.inventory, product: { ...source.inventory.product, stockQuantity: quantity, stockStatus: status(source, quantity, branches.length ? branches.some((row) => !!row.openedAt) : undefined) },
      recentMovements: (source.inventory.recentMovements ?? []).filter((movement: Data) => movement.branchId ? branchIds.includes(movement.branchId) : role === 'ADMIN') };
  }
  return result as T;
}

/** New phone views use the selected action branch; cached/legacy totals remain
 * intact so switching branches never changes the underlying saved snapshot. */
export function selectedBranchProduct<T>(value: T, branchId: string | null): T {
  if (!branchId || !value || typeof value !== 'object' || !Array.isArray((value as Data).branchQuantities)) return value;
  const source = value as Data;
  const row = (source.branchQuantities as BranchQuantity[]).find((entry) => entry.branchId === branchId);
  const quantity = row?.quantity ?? 0;
  const counted = !!row?.openedAt;
  return { ...source, stockQuantity: quantity, stockStatus: status(source, quantity, counted), ...(source.inventory ? { inventory: {
    ...source.inventory, product: { ...source.inventory.product, stockQuantity: quantity, stockStatus: status(source, quantity, counted) },
    onboardingStatus: row?.openedAt ? 'ONBOARDED' : !source.trackStock && quantity === 0 ? 'NOT_IN_INVENTORY' : 'PENDING_ONBOARDING',
    recentMovements: (source.inventory.recentMovements ?? []).filter((movement: Data) => movement.branchId === branchId),
  } } : {}) } as T;
}
