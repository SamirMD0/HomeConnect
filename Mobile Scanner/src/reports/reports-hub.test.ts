import { describe, expect, it } from 'vitest';
import { REPORT_CATALOG } from '@shared/report-catalog';
import { cachedFigure, pinnedReports, reportName, reportSections, reportTitle, searchReports, sentenceCase, tileTitle } from './reports-hub';

describe('reports hub', () => {
  it('keeps inventory cost and profit views off the phone, including search', () => {
    const visible = reportSections().flatMap(section => section.reports.map(report => report.id));
    for (const id of ['profit', 'inventory-valuation', 'product-cost-changes']) expect(visible).not.toContain(id);
    expect(searchReports('profit')).toEqual([]);
    expect(searchReports('valuation')).toEqual([]);
    expect(cachedFigure('profit', {costOfGoods: '100', grossProfit: '900'})).toBeUndefined();
  });
  it('groups the plan picks first and keeps every catalog report somewhere', () => {
    const sections = reportSections();
    expect(sections.map((section) => section.key)).toEqual(['sales', 'money', 'customers', 'suppliers', 'stock', 'more']);
    const ids = (key: string) => sections.find((section) => section.key === key)!.reports.map((report) => report.id);
    expect(ids('sales').slice(0, 4)).toEqual(['sales-summary', 'sales-by-product', 'sales-by-customer', 'monthly-review']);
    expect(ids('money').slice(0, 2)).toEqual(['cash-flow', 'customer-payments']);
    expect(ids('stock').slice(0, 1)).toEqual(['low-stock']);
    expect(ids('suppliers')).toContain('supplier-aging');
    const all = sections.flatMap((section) => section.reports.map((report) => report.id));
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(REPORT_CATALOG.filter(report => !['profit', 'inventory-valuation', 'product-cost-changes'].includes(report.id)).map(report => report.id).sort());
  });

  it('pins the same four reports as Home, all real catalog ids', () => {
    expect(pinnedReports.map((pin) => pin.id)).toEqual(['sales-summary', 'receivables-aging', 'cash-flow', 'low-stock']);
    for (const pin of pinnedReports) expect(REPORT_CATALOG.some((report) => report.id === pin.id)).toBe(true);
  });

  it('shows every report name in sentence case', () => {
    expect(sentenceCase('Sales by Product')).toBe('Sales by product');
    expect(sentenceCase('Products Bought')).toBe('Products bought');
    expect(sentenceCase('Sales VAT Summary')).toBe('Sales VAT summary');
    expect(reportName('sales-summary')).toBe('Sales summary');
    expect(reportName('suppliers-paid')).toBe('Suppliers paid');
    expect(reportName('customers-not-paid')).toBe('Did not pay');
    expect(reportTitle('customers-not-paid')).toBe('Customers who did not pay');
    for (const report of REPORT_CATALOG) {
      const name = reportName(report.id);
      expect(name.slice(1)).toBe(name.slice(1).replace(/ [A-Z][a-z]/g, (word) => word.toLowerCase()));
    }
  });

  it('keeps tile names short', () => {
    for (const report of REPORT_CATALOG) expect(tileTitle(report).split(' ').length).toBeLessThanOrEqual(4);
  });

  it('searches titles locally', () => {
    expect(searchReports('aging').map((report) => report.id)).toEqual(expect.arrayContaining(['receivables-aging', 'supplier-aging']));
    expect(searchReports('  ')).toEqual([]);
  });

  it('reads a headline only from a cached answer, whole report or summary', () => {
    expect(cachedFigure('low-stock', undefined)).toBeUndefined();
    expect(cachedFigure('low-stock', { cloudMissing: true, count: 3 })).toBeUndefined();
    const fromSummary = cachedFigure('suppliers-paid', { count: 2, paid: '150.00' });
    const fromReport = cachedFigure('suppliers-paid', { summary: { count: 2, paid: '150.00' } });
    expect(fromSummary).toBeDefined();
    expect(fromReport).toBe(fromSummary);
    // Prefers a money figure over a leading count.
    expect(fromSummary).toBe('$150.00');
    // A pinned report names its headline: low stock reads its count.
    expect(cachedFigure('inventory-low-stock', { count: 3, estimatedCost: '0.00' }, 'Products to reorder')).toBe('3');
  });
});
