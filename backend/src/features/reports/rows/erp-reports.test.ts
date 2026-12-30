import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { ERP_CSV, saleLineMissingCost, summarizeSentToCompany } from './erp-reports';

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

describe('products sent to companies', () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`);
  const sent = (over: object) => ({ id: 'j', quantity: 1, serialNumber: null, status: 'SENT_TO_COMPANY' as const, companyName: null, warrantyStatus: 'UNKNOWN' as const,
    manualProductName: 'Fridge', manualProductModel: 'RT38', sentToCompanyDate: day('2026-12-01'), receivedFromCompanyDate: null, returnedToCompanyDate: null,
    product: null, supplier: { name: 'LG Lebanon' }, customer: { id: 'c', name: 'Rami' }, returnNote: null, ...over });
  const note = (status: 'ACTIVE' | 'REMOVED') => ({ baseAmount: new Prisma.Decimal('40.5'), status: status as never });

  it('counts the days out, and only debit notes that still stand', () => {
    const report = summarizeSentToCompany([
      sent({ id: 'a', quantity: 2 }),
      sent({ id: 'b', status: 'READY_FOR_PICKUP', receivedFromCompanyDate: day('2026-12-06') }),
      sent({ id: 'c', supplier: null, companyName: 'Beko', status: 'RETURNED_TO_COMPANY', returnedToCompanyDate: day('2026-12-08'), returnNote: note('ACTIVE') }),
      sent({ id: 'd', sentToCompanyDate: null, status: 'PRODUCT_EXCHANGE', returnedToCompanyDate: day('2026-12-09'), returnNote: note('REMOVED') }),
    ], '2026-12-11');
    expect(report.summary).toEqual({ count: 4, units: 5, stillThere: 2, returnedForCredit: 2, debitNotes: '40.50' });
    expect(report.rows.map((row) => [row.id, row.company.name, row.sentOn, row.daysOut, row.debitNote])).toEqual([
      ['c', 'Beko', '2026-12-01', null, '40.50'], ['d', 'LG Lebanon', '2026-12-09', null, null],
      ['a', 'LG Lebanon', '2026-12-01', 10, null], ['b', 'LG Lebanon', '2026-12-01', 5, null],
    ]);
    const csv = ERP_CSV['products-sent-to-company'];
    expect(csv.values(report.rows[0])).toHaveLength(csv.headers.length);
  });
});
