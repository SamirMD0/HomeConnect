import { describe, expect, it } from 'vitest';
import type { SaleLine } from '@shared/new-sale-model';
import { buildPhoneSalePayload, emptySale, phoneSaleProblems, placeReadProblems, salePlaceRefs, splitLine, withPlaces, withSource, type PhoneSale } from './new-sale-phone';
import { NO_PLACES, type Places } from '../stock/places-model';

const line = (key: string, quantity: number, extra: Partial<SaleLine> = {}): SaleLine => ({
  key, productId: 'fan', name: 'Desk fan', sku: null, model: null, trackStock: true, quantity, unitPrice: '10.00', stockSource: 'HERE', stockBranchId: null, ...extra,
});
/** A draft saved by the older app: stock is branch totals only, no places on the lines. */
const sale = (...lines: SaleLine[]): PhoneSale => ({ ...emptySale('2026-12-25'), customerName: '', lines, payments: [],
  stock: { fan: [{ id: 'a', name: 'Main', quantity: 10 }, { id: 'b', name: 'South', quantity: 3 }] } });
const places = (branchId: string, shopFloor: number, held: number[]): Places => ({ status: held.length ? 'ready' : 'none', retry: () => {},
  data: { branchId, branchName: branchId, total: shopFloor + held.reduce((a, b) => a + b, 0), shopFloor, warehouses: held.map((quantity, i) => ({ id: `w${i + 1}`, name: `Store ${i + 1}`, quantity })) } });
const known: Record<string, Places> = { a: places('a', 4, [6]), b: places('b', 3, []) };
const of = (_: string, branchId: string) => known[branchId] ?? NO_PLACES;
const problems = (value: PhoneSale) => phoneSaleProblems(value, 0, false, withPlaces(value.stock!, value.lines, 'a', of), 'a')
  .filter((message) => message.startsWith('Desk fan') || message.startsWith('Only'));
const payload = (value: PhoneSale) => buildPhoneSalePayload(value, 'key').items;

describe('New sale places', () => {
  it('flags an old draft whose shop floor is short, and takes nothing from the warehouse by itself', () => {
    expect(problems(sale(line('1', 5)))).toEqual(['Desk fan: Shop floor holds 4, needed 5. Choose a place that holds enough, split the line or lower the quantity.']);
    expect(payload(sale(line('1', 5)))[0]).not.toHaveProperty('warehouseId');
  });
  it('accepts a warehouse that holds enough and sends it', () => {
    const chosen = sale(line('1', 5, { warehouseId: 'w1' }));
    expect(problems(chosen)).toEqual([]);
    expect(payload(chosen)[0]).toMatchObject({ warehouseId: 'w1' });
  });
  it('adds up the lines of one product and place, then a split solves it', () => {
    expect(problems(sale(line('1', 3), line('2', 3)))).toEqual([expect.stringContaining('needed 6')]);
    const split = splitLine([line('1', 7, { warehouseId: null })], '1', 4, '2');
    expect(split.map((item) => [item.key, item.quantity, item.warehouseId ?? null])).toEqual([['1', 4, null], ['2', 3, null]]);
    expect(problems(sale(split[0]!, { ...split[1]!, warehouseId: 'w1' }))).toEqual([]);
  });
  it('says a switched-off warehouse is gone', () => {
    expect(problems(sale(line('1', 1, { warehouseId: 'old' })))).toEqual(['Desk fan: that warehouse is no longer available. Choose the place again.']);
  });
  it('leaves a branch without a warehouse exactly as it was', () => {
    const value = sale(line('1', 4, { stockSource: 'FROM_BRANCH', stockBranchId: 'b' }));
    expect(withPlaces(value.stock!, value.lines, 'a', of).fan![1]).toMatchObject({ quantity: 3, warehouses: [] });
    expect(problems(value)).toEqual(['Only 3 of Desk fan there. Make an invoice to wait for stock.']);
    expect(Object.keys(payload(value)[0]!).sort()).toEqual(['manualProductName', 'productId', 'quantity', 'stockBranchId', 'stockSource', 'unitPrice']);
  });
  it('checks the branch the goods leave from now, and none for waiting lines', () => {
    expect(salePlaceRefs([line('1', 1), line('2', 1, { stockSource: 'FROM_BRANCH', stockBranchId: 'b' }), line('3', 1, { stockSource: 'WAITING' })], 'a'))
      .toEqual([{ productId: 'fan', branchId: 'a' }, { productId: 'fan', branchId: 'b' }]);
  });
  it('drops the place when the source changes', () => {
    const chosen = line('1', 1, { warehouseId: 'w1' });
    expect(withSource(chosen, { stockSource: 'HERE', stockBranchId: null }).warehouseId).toBe('w1');
    expect(withSource(chosen, { stockSource: 'FROM_BRANCH', stockBranchId: 'b' }).warehouseId).toBeNull();
  });
  it('blocks saving while the places are unknown', () => {
    const state = (status: Places['status']) => placeReadProblems([line('1', 1)], 'a', () => ({ ...NO_PLACES, status }));
    expect(state('loading')).toEqual(['Reading the places…']);
    expect(state('error')).toEqual([expect.stringContaining('Retry')]);
    expect(state('none')).toEqual([]);
  });
});
