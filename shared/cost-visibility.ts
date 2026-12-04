/** One read policy for PC responses and relay projections. Derived costs never
 * become authority for selling prices or the existing label-secret workflow. */
const hiddenCostFields = new Set([
  'costPrice', 'averageCostUsd', 'inventoryValueUsd', 'valuedQuantity', 'costBasis',
  'unitCostUsd', 'costUsd', 'costStartingValueUsd', 'costBackfilledAt', 'damagedLossUsd',
  'inventoryCostAdjustments', 'costAdjustments', 'profit', 'losses', 'totalLossUsd',
  'unitCost', 'costOfGoods', 'grossProfit', 'marginPercent', 'stockValue', 'retailValue',
  'potentialProfit', 'inTransitValue', 'totalInventoryValue', 'estimatedSalesValue',
  'estimatedLineCount', 'missingCostProducts', 'productsWithoutCost', 'estimatedCost',
]);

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
