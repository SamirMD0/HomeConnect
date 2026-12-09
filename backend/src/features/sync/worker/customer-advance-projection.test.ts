import { describe, expect, it } from 'vitest';
import { projectCustomerAdvances } from '../../../../../shared/customer-advance-projection';

describe('customer advance relay capability', () => {
  it('preserves Date and Decimal-style serialization', () => {
    class SavedMoney { toJSON() { return '12.50'; } }
    const input = { amount: new SavedMoney(), date: new Date('2026-12-09T00:00:00Z') };
    expect(JSON.stringify(projectCustomerAdvances(input, false))).toBe(JSON.stringify(input));
  });
  const body = { records: [{ entity: 'customer', data: { id: 'c', financialSummary: { summary: { totalOutstanding: '70.00', advanceHeld: { USD: '30.00', LBP: '0' }, advanceHeldUsd: '30.00', storeCreditHeld: { USD: '4.00', LBP: '0' } },
    advances: [{ id: 'private-source' }], debts: [{ advanceApplications: [{ amount: '20' }], paymentAllocations: [{ fxDifferenceUsd: '-1.00' }] }] } } },
    { entity: 'supplier', data: { balance: '0.00', balanceByCurrency: { USD: '0.00', LBP: '0' }, valuationMethod: 'new', fxOpeningRate: '90000' } }],
    figures: { monthEnd: { advances: { closing: '30' }, customers: { advanceReceived: '30', advancesApplied: '10' } } } };
  it('omits all new treasury fields for an old relay without changing legacy figures', () => {
    const projected = projectCustomerAdvances(body, false) as any;
    expect(projected.records[0].data.financialSummary.summary).toEqual({ totalOutstanding: '70.00' });
    expect(JSON.stringify(projected)).not.toMatch(/advance|fxDifference|fxOpening|valuationMethod|balanceByCurrency|storeCreditHeld/i);
    expect(projected.records[1].data.balance).toBe('0.00');
    expect(body.records[0].data).toHaveProperty('financialSummary.advances');
  });
  it('sends only held native and USD customer figures after explicit support', () => {
    const projected = projectCustomerAdvances(body, true) as any;
    expect(projected.records[0].data.financialSummary.summary).toEqual({ totalOutstanding: '70.00', advanceHeld: { USD: '30.00', LBP: '0' }, advanceHeldUsd: '30.00' });
    expect(projected.figures.monthEnd).toEqual({ customers: {} });
    expect(JSON.stringify(projected)).not.toMatch(/private-source|advanceApplications|fxDifference|fxOpening|storeCreditHeld/);
  });
});
