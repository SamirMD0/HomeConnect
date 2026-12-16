import { describe, expect, it } from 'vitest';
import { buildAttention, numberRows, overdueShare, showsRange, lateHref, stockHref, billsHref } from './home-model';

describe('buildAttention', () => {
  it('lists late customers with the PC overdue figure and opens the overdue list', () => {
    const items = buildAttention({
      hidden: false,
      receivables: { data: { customersOverdue: 52, totalOverdue: '9340.5' } },
    });
    expect(items).toEqual([
      expect.objectContaining({ key: 'late', meta: '52 customers', href: lateHref, tone: 'danger' }),
    ]);
    expect(items[0]!.value).toMatch(/9,340\.50/);
  });

  it('hides the amount behind the eye but keeps the row', () => {
    const [late] = buildAttention({ hidden: true, receivables: { data: { customersOverdue: 1, totalOverdue: '5' } } });
    expect(late!.value).toBe('••••');
    expect(late!.meta).toBe('1 customer');
  });

  it('leaves out rows with nothing to flag', () => {
    expect(
      buildAttention({
        hidden: false,
        receivables: { data: { customersOverdue: 0, totalOverdue: '0' } },
        lowStock: { data: { count: 0, outOfStock: 0 } },
        unsentBills: 0,
        waiting: 0,
      })
    ).toEqual([]);
  });

  it('keeps loading and failed loads visible', () => {
    const items = buildAttention({
      hidden: false,
      receivables: { isLoading: true },
      lowStock: { isError: true },
    });
    expect(items.map((item) => [item.key, item.state])).toEqual([
      ['late', 'loading'],
      ['stock', 'error'],
    ]);
  });

  it('says what the stock numbers count, with no bare number on the right', () => {
    const [stock] = buildAttention({ hidden: false, lowStock: { data: { count: 3, outOfStock: 1 } } });
    expect(stock).toEqual(expect.objectContaining({ title: 'Low stock', tone: 'danger', meta: '3 to reorder · 1 out', href: stockHref }));
    expect(stock!.value).toBeUndefined();
    const [low] = buildAttention({ hidden: false, lowStock: { data: { count: 5, outOfStock: 0 } } });
    expect(low).toEqual(expect.objectContaining({ tone: 'warning', meta: '5 to reorder' }));
  });

  it('shows "Not synced yet" when the cloud has no stock snapshot yet', () => {
    expect(buildAttention({ hidden: false, lowStock: { data: { cloudMissing: true } } })).toEqual([
      expect.objectContaining({ key: 'stock', meta: 'Not synced yet', href: stockHref }),
    ]);
    expect(buildAttention({ hidden: false, lowStock: { data: { count: 0, outOfStock: 0, cloudMissing: false } } })).toEqual([]);
  });

  it('shows unsent bills and cloud actions waiting for the PC', () => {
    const items = buildAttention({ hidden: false, unsentBills: 3, waiting: 2 });
    expect(items.map((item) => [item.key, item.value, item.href])).toEqual([
      ['bills', '3', billsHref],
      ['waiting', '2', billsHref],
    ]);
    expect(items[1]).toMatchObject({ title: 'Sent to the PC', meta: '2 actions' });
  });
  it('points at failed actions on the Sent row', () => {
    const [item] = buildAttention({ hidden: false, waiting: 3, failed: 1 });
    expect(item).toMatchObject({ key: 'waiting', meta: '1 failed – tap to see why' });
  });
});

describe('numberRows', () => {
  const kpis = [
    { key: 'collectedToday', value: '1200', valueKind: 'money' as const },
    { key: 'customersPaidToday', value: 4, valueKind: 'count' as const },
    { key: 'newDebtsToday', value: '0', valueKind: 'money' as const },
    { key: 'outstandingDebt', value: '99', valueKind: 'money' as const },
    { key: 'owedToSuppliers', value: '50', valueKind: 'money' as const },
  ];
  it('drops the hero figure and balances the rest (2+2, not 3+1)', () => {
    const rows = numberRows(kpis, false);
    expect(rows.map((row) => row.map((tile) => tile.key))).toEqual([
      ['collectedToday', 'customersPaidToday'],
      ['newDebtsToday', 'owedToSuppliers'],
    ]);
    expect(rows[0]![1]!.value).toBe('4');
    expect(rows[1]![1]!.href).toBe('/(tabs)/suppliers');
  });
  it('opens the repairs list from the job counts on a cloud phone only', () => {
    const jobs = [{ key: 'openServiceJobs', value: 3, valueKind: 'count' as const }, { key: 'readyForPickup', value: 1, valueKind: 'count' as const }];
    expect(numberRows(jobs, false, true)[0]!.map((tile) => tile.href)).toEqual(['/(tabs)/home/repairs', '/(tabs)/home/repairs?filter=ready']);
    expect(numberRows(jobs, false)[0]!.map((tile) => tile.href)).toEqual([undefined, undefined]);
  });
  it('never leaves a lone tile on the last row', () => {
    const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => ({ key, value: 1, valueKind: 'count' as const }));
    expect(numberRows(seven, false).map((row) => row.length)).toEqual([3, 2, 2]);
    expect(numberRows(seven.slice(0, 1), false).map((row) => row.length)).toEqual([1]);
    expect(numberRows(seven.slice(0, 5), false).map((row) => row.length)).toEqual([3, 2]);
  });

  it('prints the date range only for periods that need it', () => {
    expect(['today', 'week', 'month', 'quarter', 'year', 'custom'].filter(showsRange)).toEqual(['quarter', 'year', 'custom']);
  });

  it('hides every figure behind the eye', () => {
    expect(numberRows(kpis, true).flat().every((tile) => tile.value === '••••')).toBe(true);
  });
});

describe('overdueShare', () => {
  it('is a 0..1 share, safe with zero and bad input', () => {
    expect(overdueShare('200', '50')).toBe(0.25);
    expect(overdueShare('0', '0')).toBe(0);
    expect(overdueShare('x', '5')).toBe(0);
    expect(overdueShare('10', '30')).toBe(1);
  });
});
