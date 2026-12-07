import { describe, expect, it } from 'vitest';
import { reportColumns } from '@shared/report-columns';
import { chartFor, countLabel, drillTarget, nextSort, orderColumns, sortRows, totalsRow } from './report-detail-model';

const days = [
  { date: '2026-11-01', orderCount: 2, netSales: '120.00', grossSales: '130.00' },
  { date: '2026-11-02', orderCount: 0, netSales: '0.00', grossSales: '0.00' },
  { date: '2026-11-03', orderCount: 5, netSales: '410.50', grossSales: '420.00' },
];

describe('report charts', () => {
  it('draws one bar per day from the PC rows', () => {
    const chart = chartFor('sales-summary', days, {});
    expect(chart?.kind).toBe('bars');
    if (chart?.kind !== 'bars') return;
    expect(chart.points.map((point) => [point.value, point.display])).toEqual([
      [120, '$120.00'],
      [0, '$0.00'],
      [410.5, '$410.50'],
    ]);
  });

  it('draws the top five shares and keeps the rest unprinted', () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({ product: { id: `p${index}`, name: `P${index}` }, netSales: String((index + 1) * 10) }));
    const chart = chartFor('sales-by-product', rows, {});
    expect(chart?.kind).toBe('donut');
    if (chart?.kind !== 'donut') return;
    expect(chart.slices.map((slice) => slice.label)).toEqual(['P6', 'P5', 'P4', 'P3', 'P2']);
    expect(chart.slices[0]!.display).toBe('$70.00');
    expect(chart.othersCount).toBe(2);
  });

  it('draws aging from the PC buckets', () => {
    const chart = chartFor('customers-aging', [], {
      buckets: [
        { key: 'D0_30', label: '0-30 days / 0-30 يوم', count: 3, amount: '500.00' },
        { key: 'D31_60', label: '31-60 days', count: 1, amount: '120.00' },
      ],
    });
    expect(chart?.kind).toBe('aging');
    if (chart?.kind !== 'aging') return;
    expect(chart.points.map((point) => [point.label, point.display, point.count])).toEqual([
      ['0-30 days', '$500.00', 3],
      ['31-60 days', '$120.00', 1],
    ]);
  });

  it('has no chart for list reports or empty answers', () => {
    expect(chartFor('inventory-valuation', [{product: {id: 'p', name: 'Made-up fridge'}, stockValue: '1000'}], {})).toBeNull();
    expect(chartFor('customers-payments', [{ amount: '5' }], {})).toBeNull();
    expect(chartFor('sales-summary', [], {})).toBeNull();
    expect(chartFor('customers-aging', [], {})).toBeNull();
  });
});

describe('report table', () => {
  const columns = reportColumns('sales-summary');
  it('sorts numbers largest first, then flips, then clears', () => {
    const net = columns.findIndex((column) => column.label === 'Net sales');
    const first = nextSort(null, net, true);
    expect(first).toEqual({ column: net, dir: 'desc' });
    expect(sortRows(days, columns, first).map((row) => row.date)).toEqual(['2026-11-03', '2026-11-01', '2026-11-02']);
    const second = nextSort(first, net, true);
    expect(second?.dir).toBe('asc');
    expect(nextSort(second, net, true)).toBeNull();
    expect(nextSort(null, 0, false)).toEqual({ column: 0, dir: 'asc' });
  });

  it('pins totals only from the PC summary keys', () => {
    const totals = totalsRow(columns, { orderCount: 7, netSales: '530.50', grossSales: '550.00' });
    expect(totals?.[0]).toBe('Total');
    expect(totals?.[columns.findIndex((column) => column.label === 'Net sales')]).toBe('$530.50');
    expect(totals?.[columns.findIndex((column) => column.label === 'Returns')]).toBe('');
    expect(totalsRow(columns, { somethingElse: 1 })).toBeNull();
    expect(totalsRow(columns, undefined)).toBeNull();
  });

  it('drills into the customer, supplier or product a row carries', () => {
    expect(drillTarget(reportColumns('sales-by-customer'), { customer: { id: 'c1', name: 'Rami' } })).toEqual({ pathname: '/(tabs)/sell/customer/[id]', id: 'c1' });
    expect(drillTarget(reportColumns('suppliers-paid'), { supplier: { id: 's1', name: 'Domino' } })).toEqual({ pathname: '/(tabs)/suppliers/detail/[id]', id: 's1' });
    expect(drillTarget(reportColumns('sales-by-product'), { product: { id: 'p1', name: 'TV' } })).toEqual({ pathname: '/(tabs)/stock/product/[id]', id: 'p1' });
    expect(drillTarget(reportColumns('sales-summary'), days[0]!)).toBeNull();
  });
});

describe('phone column order', () => {
  const labels = (slice: string) => orderColumns(slice, reportColumns(slice)).map((column) => column.label);
  it('puts identity first, main figures next, references last', () => {
    expect(labels('suppliers-paid').slice(0, 3)).toEqual(['Supplier', 'Paid', 'Owed now']);
    expect(labels('suppliers-paid').at(-1)).toBe('Phone');
    expect(labels('sales-by-product').slice(0, 2)).toEqual(['Product', 'Net sales']);
    expect(labels('sales-by-product').at(-1)).toBe('SKU');
    expect(labels('customers-payments').slice(0, 2)).toEqual(['Customer', 'Amount']);
    expect(labels('customers-payments').slice(-2)).toEqual(['Currency', 'Reference']);
    expect(labels('inventory-valuation')).toEqual([]);
    expect(labels('customers-aging').slice(0, 2)).toEqual(['Customer', 'Remaining']);
  });
  it('keeps every column, only reordered', () => {
    for (const slice of ['suppliers-not-paid', 'sales-by-customer', 'inventory-low-stock', 'customers-aging', 'sales-summary']) {
      expect([...labels(slice)].sort()).toEqual(reportColumns(slice).map((column) => column.label).sort());
    }
    expect(labels('sales-summary')[0]).toBe('Date');
  });
});

describe('row counts', () => {
  it('names what was counted, singular and plural', () => {
    expect(countLabel('customers-aging', 38)).toBe('38 debts');
    expect(countLabel('sales-by-product', 1)).toBe('1 product');
    expect(countLabel('customers-payments', 12)).toBe('12 payments');
    expect(countLabel('analysis', 3)).toBeUndefined();
  });
});

it('orders monthly collections by the balance still owed', () => {
  expect(orderColumns('customers-paid', reportColumns('customers-paid')).map(c => c.label)).toEqual(['Customer', 'Remaining', 'Paid', 'Total', 'Status', 'Last payment', 'Phone']);
  expect(orderColumns('customers-not-paid', reportColumns('customers-not-paid')).map(c => c.label)).toEqual(['Customer', 'Remaining', 'Last payment', 'Phone']);
});
