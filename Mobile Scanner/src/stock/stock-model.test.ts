import { describe, expect, it } from 'vitest';
import type { StockMovementRead } from '@shared/lookup-contracts';
import { chipFromParam, movementLabel, movementLine, sessionSummary, shelfPrice, signed, stockChips, stockGauge, stockPill } from './stock-model';
import { buildAttention, stockHref, stockReportHref } from '../screens/home-model';

describe('stock chips', () => {
  it('offers only chips the PC list filters by; the cloud copy gets All', () => {
    expect(stockChips(false).map((chip) => chip.value)).toEqual(['all', 'LOW_STOCK', 'OUT_OF_STOCK', 'NOT_TRACKED']);
    expect(stockChips(true).map((chip) => chip.value)).toEqual(['all']);
  });
  it('reads ?stock= from Home, ignoring unknown or cloud-only values', () => {
    expect(chipFromParam('LOW_STOCK', false)).toBe('LOW_STOCK');
    expect(chipFromParam('LOW_STOCK', true)).toBe('all');
    expect(chipFromParam('nonsense', false)).toBe('all');
    expect(chipFromParam(undefined, false)).toBe('all');
  });
});

describe('stock pill', () => {
  it('says what the number means: in stock, low, out, not tracked', () => {
    expect(stockPill({ stockStatus: 'IN_STOCK', stockQuantity: 12, trackStock: true })).toEqual({ label: '12 in stock', tone: 'success' });
    expect(stockPill({ stockStatus: 'LOW_STOCK', stockQuantity: 2, trackStock: true })).toEqual({ label: '2 low', tone: 'warning' });
    expect(stockPill({ stockStatus: 'OUT_OF_STOCK', stockQuantity: 0, trackStock: true })).toEqual({ label: 'Out', tone: 'danger' });
    expect(stockPill({ stockStatus: 'IN_STOCK', stockQuantity: 5, trackStock: false })).toEqual({ label: 'Not tracked', tone: 'neutral' });
  });
});

describe('shelf price', () => {
  it('prefers the PC cash price incl. VAT, then net/list price', () => {
    expect(shelfPrice({ pricing: { pricingAvailable: true, cashPriceIncVat: '135', cashPrice: '120' }, netPrice: '100', price: '110', priceCurrency: 'USD' })).toBe('$135.00');
    expect(shelfPrice({ pricing: undefined, netPrice: null, price: '4', priceCurrency: 'USD' })).toBe('$4.00');
    expect(shelfPrice({ pricing: undefined, netPrice: null, price: null })).toBeUndefined();
  });
});

describe('movements', () => {
  it('reads as one line from the PC numbers', () => {
    const line = movementLine({
      id: 'm',
      movementType: 'PURCHASE_RECEIPT',
      quantityChange: 5,
      quantityBefore: 18,
      quantityAfter: 23,
      reason: 'Supplier delivery',
      note: 'Invoice 77',
      createdAt: '2026-11-12T09:00:00Z',
    } as StockMovementRead);
    expect(line).toEqual(expect.objectContaining({ change: '+5', label: 'Received', fromTo: '18 → 23', tone: 'success', reason: 'Supplier delivery · Invoice 77' }));
    expect(movementLabel('SALE_FULFILLMENT')).toBe('Sold');
    expect(movementLabel('SOMETHING_NEW')).toBe('Something new');
  });
});

describe('stock gauge', () => {
  it('puts the reorder level mid-bar and copes with no level or no stock', () => {
    expect(stockGauge(10, 10)).toEqual({ fill: 0.5, marker: 0.5 });
    expect(stockGauge(40, 10)).toEqual({ fill: 1, marker: 0.5 });
    expect(stockGauge(0, 10)).toEqual({ fill: 0, marker: 0.5 });
    expect(stockGauge(3, null)).toEqual({ fill: 1, marker: undefined });
  });
});

describe('Home low-stock row', () => {
  it('opens the filtered Stock hub on shop Wi-Fi and the report in the cloud', () => {
    const data = { data: { count: 3, outOfStock: 1 } };
    expect(buildAttention({ hidden: false, lowStock: data })[0]!.href).toBe(stockHref);
    expect(stockHref).toBe('/(tabs)/stock?stock=LOW_STOCK');
    expect(buildAttention({ hidden: false, lowStock: data, cloud: true })[0]!.href).toBe(stockReportHref);
  });
});

describe('scan session bar', () => {
  it('counts lines as items and adds their quantities as units', () => {
    expect(sessionSummary([{ q: 3 }, { q: 1 }], (line) => line.q)).toEqual({ items: 2, units: 4 });
    expect(sessionSummary([], () => 1)).toEqual({ items: 0, units: 0 });
  });
  it('signs differences', () => {
    expect(signed(5)).toBe('+5');
    expect(signed(-2)).toBe('-2');
    expect(signed(0)).toBe('0');
  });
});
