export interface BranchQuantity { branchId: string; quantity: number; openedAt?: string | null; name?: string }
type Data = Record<string, any>;
const status = (product: Data, quantity: number) => !product.trackStock ? 'NOT_TRACKED' : quantity === 0 ? 'OUT_OF_STOCK' : product.lowStockThreshold != null && quantity <= product.lowStockThreshold ? 'LOW_STOCK' : 'IN_STOCK';

/** Old cached stock snapshots cannot be safely scoped until the PC refreshes
 * them. Staff receive a tombstone at the same revision, then the next snapshot
 * restores the shared catalogue product with its allowed quantities. */
export function canDeliverProductStock(value: unknown, role: string): boolean {
  if (role === 'ADMIN' || !value || typeof value !== 'object') return true;
  const product = value as Data;
  return Array.isArray(product.branchQuantities) || (product.stockQuantity === undefined && product.inventory?.product?.stockQuantity === undefined);
}

/** The relay retains the PC's total. Per-device projection removes balances and
 * history outside that device's grants, including for ACCOUNTANT. */
export function deviceStockProjection<T>(value: T, branchIds: readonly string[], role: string): T {
  if (!value || typeof value !== 'object' || !Array.isArray((value as Data).branchQuantities)) return value;
  const source = value as Data;
  const branches = (source.branchQuantities as BranchQuantity[]).filter((row) => branchIds.includes(row.branchId));
  const permitted = branches.reduce((sum, row) => sum + row.quantity, 0);
  const quantity = role === 'ADMIN' ? source.stockQuantity : permitted;
  const result: Data = { ...source, branchQuantities: branches, stockQuantity: quantity, stockStatus: status(source, quantity) };
  if (role !== 'ADMIN') { delete result.unassignedQuantity; delete result.inTransitQuantity; }
  if (source.inventory) {
    result.inventory = { ...source.inventory, product: { ...source.inventory.product, stockQuantity: quantity, stockStatus: status(source, quantity) },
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
  return { ...source, stockQuantity: quantity, stockStatus: status(source, quantity), ...(source.inventory ? { inventory: {
    ...source.inventory, product: { ...source.inventory.product, stockQuantity: quantity, stockStatus: status(source, quantity) },
    onboardingStatus: row?.openedAt ? 'ONBOARDED' : !source.trackStock && quantity === 0 ? 'NOT_IN_INVENTORY' : 'PENDING_ONBOARDING',
    recentMovements: (source.inventory.recentMovements ?? []).filter((movement: Data) => movement.branchId === branchId),
  } } : {}) } as T;
}
