import { describe, expect, it } from 'vitest';
import type { StockMovementRead } from '@shared/lookup-contracts';
import { productCode } from '../lib/product-code';
import { branchLetters, branchStockSummary, productBranchQuantities, productExtraStock, chipFromParam, movementLabel, movementLine, sessionSummary, shelfPrice, signed, stockChips, stockGauge, stockPill } from './stock-model';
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
    expect(stockPill({ stockStatus: 'NOT_COUNTED', stockQuantity: 0, trackStock: true })).toEqual({ label: 'Not counted', tone: 'neutral' });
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

describe('product code', () => {
  it('is the trimmed model, falling back to the SKU when the model is empty or a placeholder', () => {
    expect(productCode({ model: ' 65C6K ', sku: 'HC-000996' })).toBe('65C6K');
    for (const model of ['', '  ', '-', 'N/A', 'n/a', null, undefined]) expect(productCode({ model, sku: 'HC-000996' })).toBe('HC-000996');
  });
});

describe('branch quantities', () => {
  const rows = [
    { branchId: 'b', name: 'Barja', quantity: 1 },
    { branchId: 'j', name: 'Jadra', quantity: 2 },
    { branchId: 'w', name: 'Warehouse', quantity: 3 },
  ];
  it('uses one letter per branch, selected first, only branches with stock', () => {
    expect(branchStockSummary(rows, 'j')!.chips.map((chip) => chip.text)).toEqual(['2J', '1B', '3W']);
    expect(branchStockSummary([...rows.slice(0, 2), { ...rows[2]!, quantity: 0 }], 'b')!.chips.map((chip) => chip.text)).toEqual(['1B', '2J']);
  });
  it('lists every visible branch with its full name, zeros and a total', () => {
    const summary = branchStockSummary([...rows.slice(0, 2), { ...rows[2]!, quantity: 0 }], null)!;
    expect(summary.rows.map((row) => [row.name, row.quantity])).toEqual([['Barja', 1], ['Jadra', 2], ['Warehouse', 0]]);
    // A branch never counted (openedAt null) reads uncounted; copies without openedAt stay counted.
    const closed = branchStockSummary([{ branchId: 'm', name: 'Main', quantity: 1, isActive: false }, { branchId: 'b', name: 'Barja', quantity: 0, isActive: true }, { branchId: 'j', name: 'Jadra', quantity: 0 }], null)!;
    expect(closed.rows.map((row) => row.closed)).toEqual([true, false, false]);
    const uncounted = branchStockSummary([{ branchId: 'm', name: 'Main', quantity: 0, openedAt: null }, { branchId: 'b', name: 'Barja', quantity: 0 }], null)!;
    expect(uncounted.rows.map((row) => [row.name, row.counted])).toEqual([['Main', false], ['Barja', true]]);
    expect(summary.total).toBe(3);
    expect(summary.spoken).toBe('1 in Barja, 2 in Jadra');
  });
  it('tells branches that share a first letter apart with the shortest distinct prefix', () => {
    expect(branchLetters(['Barja', 'Bekaa', 'Warehouse'])).toEqual(['Ba', 'Be', 'W']);
    expect(branchLetters(['Barja', 'Baalbek'])).toEqual(['Bar', 'Baa']);
  });
  it('reads the cloud copy and the PC (shop Wi-Fi) field alike', () => {
    expect(productBranchQuantities({ branchQuantities: rows })).toBe(rows);
    expect(productBranchQuantities({ stock: { branches: rows } })).toBe(rows);
    expect(productBranchQuantities({})).toBeUndefined();
  });
  it('adds unassigned and in-transit lines for administrators only, and totals match', () => {
    const product = { unassignedQuantity: 4, inTransitQuantity: 2, stock: null };
    expect(productExtraStock(product, false)).toEqual({});
    const admin = branchStockSummary(rows, null, {}, productExtraStock(product, true))!;
    expect([admin.unassigned, admin.inTransit, admin.total]).toEqual([4, 2, 10]);
    expect(productExtraStock({ stock: { unassigned: 1, inTransit: 0 } }, true)).toEqual({ unassigned: 1, inTransit: 0 });
    expect(branchStockSummary(rows, null, {}, productExtraStock(product, false))!.total).toBe(6);
  });
  it('has nothing to show without branch quantities', () => {
    expect(branchStockSummary(undefined)).toBeNull();
    expect(branchStockSummary([])).toBeNull();
  });
});
