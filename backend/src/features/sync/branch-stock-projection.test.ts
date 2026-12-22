import { describe, expect, it } from 'vitest';
import { deviceStockProjection, selectedBranchProduct } from '../../../../shared/branch-stock-projection';
const product = { id: 'p', stockQuantity: 16, trackStock: true, lowStockThreshold: 2, stockStatus: 'IN_STOCK', unassignedQuantity: 2, inTransitQuantity: 3,
  branchQuantities: [{ branchId: 'A', quantity: 1, openedAt: '2026-01-01' }, { branchId: 'B', quantity: 13, openedAt: '2026-01-01' }],
  inventory: { product: { stockQuantity: 16 }, onboardingStatus: 'ONBOARDED', recentMovements: [{ id: 'a', branchId: 'A', quantityAfter: 1 }, { id: 'b', branchId: 'B', quantityAfter: 13 }, { id: 'old', branchId: null, quantityAfter: 14 }] },
};
describe('device stock projection', () => {
  it.each(['EMPLOYEE', 'ACCOUNTANT'])('strips new costs from nested and legacy records for %s', role => {
    const costed = {...product, averageCostUsd: '100', inventoryValueUsd: '1600', valuedQuantity: 16, costBasis: 'ACTUAL',
      inventory: {...product.inventory, recentMovements: [{id: 'a', branchId: 'A', quantityAfter: 1, unitCostUsd: '100', costUsd: '-100'}]}};
    const result = deviceStockProjection(costed, ['A'], role);
    expect(result).not.toHaveProperty('averageCostUsd');
    expect(result).not.toHaveProperty('inventoryValueUsd');
    expect(result).not.toHaveProperty('valuedQuantity');
    expect(result.inventory.recentMovements[0]).toEqual({id: 'a', branchId: 'A', quantityAfter: 1});
    expect(deviceStockProjection({id: 'old', costUsd: '100', items: [{unitCostUsd: '100'}]}, ['A'], role)).toEqual({id: 'old', items: [{}]});
    expect(deviceStockProjection(costed, ['A'], 'ADMIN').inventoryValueUsd).toBe('1600');
  });
  it.each(['EMPLOYEE','ACCOUNTANT'])('sends only permitted branch quantities and history to %s', (role) => {
    const result = deviceStockProjection(product, ['A'], role);
    expect(result.stockQuantity).toBe(1); expect(result.branchQuantities.map(row => row.branchId)).toEqual(['A']);
    expect(result.inventory.recentMovements.map(row => row.id)).toEqual(['a']);
    expect(result.unassignedQuantity).toBeUndefined(); expect(result.inTransitQuantity).toBeUndefined();
    expect(product.stockQuantity).toBe(16);
  });
  it('keeps the master total for admin phones and selects the action branch on new phones', () => {
    const result = deviceStockProjection(product, ['A','B'], 'ADMIN'); expect(result.stockQuantity).toBe(16);
    const branch = selectedBranchProduct(result, 'A'); expect(branch.stockQuantity).toBe(1); expect(branch.stockStatus).toBe('LOW_STOCK');
    expect(branch.inventory.product.stockQuantity).toBe(1);
  });
});

it('calls an uncounted zero NOT_COUNTED (like the PC), a counted zero OUT_OF_STOCK, and no limit low at 2', () => {
  const base: any = { trackStock: true, stockQuantity: 0, lowStockThreshold: null, branchQuantities: [{ branchId: 'A', quantity: 0, openedAt: null }] };
  expect(selectedBranchProduct(base, 'A').stockStatus).toBe('NOT_COUNTED');
  expect(selectedBranchProduct({ ...base, branchQuantities: [{ branchId: 'A', quantity: 0, openedAt: '2026-01-01' }] }, 'A').stockStatus).toBe('OUT_OF_STOCK');
  expect(selectedBranchProduct({ ...base, branchQuantities: [{ branchId: 'A', quantity: 2, openedAt: '2026-01-01' }] }, 'A').stockStatus).toBe('LOW_STOCK');
});

it.each(['EMPLOYEE', 'ACCOUNTANT', 'ADMIN'])('preserves legacy catalog totals for %s during rollout', role => {
  const legacy = { id: 'legacy', stockQuantity: 14 };
  expect(deviceStockProjection(legacy, ['A'], role)).toEqual(legacy);
  expect(selectedBranchProduct(legacy, 'A')).toEqual(legacy);
});
