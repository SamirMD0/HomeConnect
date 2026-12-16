import { describe, expect, it } from 'vitest';
import { projectCostVisibility } from './cost-visibility';
import { isProductCostMissing, withoutCostMissingFlag } from './product-cost-missing';

describe('cost missing flag', () => {
  it('is missing only with no valued cost and no saved cost price', () => {
    expect(isProductCostMissing({ costBasis: 'MISSING', costPrice: null })).toBe(true);
    expect(isProductCostMissing({ costBasis: 'MISSING', costPrice: '0.00' })).toBe(true);
    expect(isProductCostMissing({ costBasis: 'MISSING', costPrice: '12.50' })).toBe(false);
    expect(isProductCostMissing({ costBasis: 'ESTIMATED', costPrice: null })).toBe(false);
    expect(isProductCostMissing({ costBasis: 'ACTUAL', costPrice: 0 })).toBe(false);
  });

  it('never reaches staff: it is one of the hidden cost fields', () => {
    const record = { id: 'p', name: 'Blender', costBasis: 'MISSING', costMissing: true };
    expect(projectCostVisibility(record, 'EMPLOYEE')).toEqual({ id: 'p', name: 'Blender' });
    expect(projectCostVisibility(record, 'ACCOUNTANT')).toEqual({ id: 'p', name: 'Blender' });
    expect(projectCostVisibility(record, 'ADMIN')).toEqual(record);
  });

  it('can be removed at every depth', () => {
    expect(withoutCostMissingFlag({ records: [{ data: { costMissing: true, name: 'x' } }] })).toEqual({ records: [{ data: { name: 'x' } }] });
  });
});
