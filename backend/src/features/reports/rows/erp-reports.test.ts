import { describe, expect, it } from 'vitest';
import { ERP_CSV, saleLineMissingCost } from './erp-reports';

describe('Phase 2B report exports', () => {
  it('distinguishes sale-time amounts from current linked debt', () => {
    const csv = ERP_CSV['sales-by-customer'];
    const values = csv.values({customer: {name: 'Made-up customer', phone: 'test'}, paid: '50.00', stillOwed: '100.00', owedNow: '40.00'});
    expect(csv.headers).toContain('Paid at sale (USD)');
    expect(csv.headers).toContain('Owed at sale (USD)');
    expect(values[csv.headers.indexOf('Owed now (USD)')]).toBe('40.00');
  });
  it('exports saved COGS and estimated-line disclosures alongside a separate loss column', () => {
    const csv = ERP_CSV.profit;
    const values = csv.values({product: {name: 'Made-up fridge'}, costOfGoods: '940.00', costBasis: 'MIXED', estimatedLineCount: 1,
      estimatedSalesValue: '500.00', lossAmountUsd: '20.00'});
    expect(values[csv.headers.indexOf('Cost of goods (USD)')]).toBe('940.00');
    expect(values[csv.headers.indexOf('Cost basis')]).toBe('MIXED');
    expect(values[csv.headers.indexOf('Estimated lines')]).toBe(1);
    expect(values[csv.headers.indexOf('Loss (USD)')]).toBe('20.00');
  });
});

describe('profit report missing cost', () => {
  it('counts a no-cost product sold from stock as missing cost, even though its saved cost is 0', () => {
    expect(saleLineMissingCost([{costUsd: 0, costBasis: 'MISSING'}], {costBasis: 'MISSING'})).toBe(true);
    expect(saleLineMissingCost([{costUsd: 0, costBasis: 'ACTUAL'}, {costUsd: 0, costBasis: 'MISSING'}], {costBasis: 'ACTUAL'})).toBe(true);
  });
  it('does not flag a line with a known saved cost', () => {
    expect(saleLineMissingCost([{costUsd: 120, costBasis: 'ACTUAL'}], {costBasis: 'MISSING'})).toBe(false);
    expect(saleLineMissingCost([{costUsd: 80, costBasis: 'ESTIMATED'}], {costBasis: 'ESTIMATED'})).toBe(false);
  });
  it('falls back to the product when nothing was saved', () => {
    expect(saleLineMissingCost([], {costBasis: 'MISSING'})).toBe(true);
    expect(saleLineMissingCost([], null)).toBe(true);
    expect(saleLineMissingCost([{costUsd: null, costBasis: null}], {costBasis: 'ACTUAL'})).toBe(false);
  });
});
