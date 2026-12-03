import { describe, expect, it } from 'vitest';
import { canDeliverProductStock, deviceStockProjection, selectedBranchProduct } from '../../../../shared/branch-stock-projection';
const product = { id: 'p', stockQuantity: 16, trackStock: true, lowStockThreshold: 2, stockStatus: 'IN_STOCK', unassignedQuantity: 2, inTransitQuantity: 3,
  branchQuantities: [{ branchId: 'A', quantity: 1, openedAt: '2026-01-01' }, { branchId: 'B', quantity: 13, openedAt: '2026-01-01' }],
  inventory: { product: { stockQuantity: 16 }, onboardingStatus: 'ONBOARDED', recentMovements: [{ id: 'a', branchId: 'A', quantityAfter: 1 }, { id: 'b', branchId: 'B', quantityAfter: 13 }, { id: 'old', branchId: null, quantityAfter: 14 }] },
};
describe('device stock projection', () => {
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

it('withholds a legacy global quantity from staff until the worker refreshes its branch snapshot', () => {
  expect(canDeliverProductStock({ id: 'legacy', stockQuantity: 14 }, 'EMPLOYEE')).toBe(false);
  expect(canDeliverProductStock({ id: 'legacy', stockQuantity: 14 }, 'ACCOUNTANT')).toBe(false);
  expect(canDeliverProductStock({ id: 'legacy', stockQuantity: 14 }, 'ADMIN')).toBe(true);
  expect(canDeliverProductStock(product, 'ACCOUNTANT')).toBe(true);
});
