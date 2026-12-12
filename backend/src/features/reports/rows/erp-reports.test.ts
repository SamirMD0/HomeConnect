import { describe, expect, it } from 'vitest';
import { ERP_CSV } from './erp-reports';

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
