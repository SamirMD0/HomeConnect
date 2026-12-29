import { describe, expect, it } from 'vitest';
import { CostSourceIndex, costNamesAgree, parseCostCsv, type CostSource } from './product-cost-fill.matcher';
import { parseProductInventoryCsv } from './product-import.parser';

const source = (code: string, name: string, costUsd: string, extra: Partial<CostSource> = {}): CostSource => ({ code, name, costUsd, origin: 'CSV', ...extra });
const target = (code: string, name: string, productId = 'p1') => ({ productId, codes: [code], name });

describe('cost file', () => {
  it('reads a simple file, thousands separators included, and never takes zero as a cost', () => {
    const file = parseCostCsv('\uFEFFcode,name,cost\nAC18,"Midea Split AC 18000 BTU","1,250.50"\nK1,Kettle,0\nK2,Mug,\nK3,Pan,$4.5\n');
    expect(file).toEqual({
      sources: [source('AC18', 'Midea Split AC 18000 BTU', '1250.50'), source('K3', 'Pan', '4.50')],
      rowsWithoutCost: 2,
    });
  });
  it('reads the organized file once it has a cost column, and says so when it has none', () => {
    expect(parseCostCsv('family,product_name,sku,quantity,cost_usd\nBeauty,DSP Shaver - 60088U,60088U,1,7\n').sources).toEqual([source('60088U', 'DSP Shaver - 60088U', '7.00')]);
    expect(() => parseCostCsv('family,product_name,sku,quantity\nBeauty,DSP Shaver,60088U,1\n')).toThrow(/no cost column/);
  });
  it('reads the old stock report', () => {
    const row = (code: string, name: string, qty: string, cost: string) => `"Stock","Family:","BEAUTY","Code","Description","Qty","Cost USD","Total","${code}","${name}","${qty}","${cost}",0.00`;
    const text = [row('SE-C9', 'BABYVERSE  HAIR DRYER 1900W', '1,300.00', '1,012.00'), row('X1', 'MUG', '1.00', '0.00')].join('\n');
    expect(parseCostCsv(text)).toEqual({ sources: [source('SE-C9', 'BABYVERSE  HAIR DRYER 1900W', '1012.00')], rowsWithoutCost: 1 });
    expect(parseProductInventoryCsv(text)[0]).toMatchObject({ quantity: 1300, costUsd: '1012.00', issues: [] });
  });
});

it('reads the stock report with five price columns', () => {
  const text = ',,"Stock Inventory","Family:","BEAUTY","Code","Description","Qty","Purchase USD","LastCost USD","AverageCost USD","Selling USD","BestPrice USD"," SE-C9","BABYVERSE  HAIR DRYER 1900W",1.00,9.00,9.00,0.00,15.00,0.00,"TOTAL","BEAUTY",227.00';
  expect(parseCostCsv(text)).toEqual({ sources: [source('SE-C9', 'BABYVERSE  HAIR DRYER 1900W', '9.00')], rowsWithoutCost: 0 });
});

describe('same product, by code and name only', () => {
  it('accepts the cleaned-up name of the same product', () => {
    expect(costNamesAgree({ code: 'SE-C9', name: 'Babyverse Hair Dryer 1900W - SE-C9' }, { code: 'SE-C9', name: 'BABYVERSE  HAIR DRYER 1900W' })).toBe(true);
  });
  it('ignores spacing and punctuation', () => {
    expect(costNamesAgree({ code: 'DH-05528', name: 'Dorsch Frying Pot 28cm - DH-05528' }, { code: 'DH-05528', name: 'DORSCH FRYING POT 28 CM' })).toBe(true);
    expect(costNamesAgree({ code: 'HC105', name: 'Herios Hard Water Stain 3-in-1 Glass' }, { code: 'HC105', name: 'HERIOS HARD WATER STAIN 3IN1 GLASS' })).toBe(true);
  });
  it('rejects another size, or an unrelated name, under the same code', () => {
    expect(costNamesAgree({ code: 'A1', name: 'Midea Split AC 12000 BTU' }, { code: 'A1', name: 'Midea Split AC 18000 BTU' })).toBe(false);
    expect(costNamesAgree({ code: 'A1', name: 'DSP Hair Dryer' }, { code: 'A1', name: 'Kumtel Electric Oven' })).toBe(false);
  });
  it('matches one agreed cost', () => {
    const index = new CostSourceIndex([source('se-c9', 'Babyverse Hair Dryer 1900W', '9.00'), source('SE-C9', 'BABYVERSE HAIR DRYER 1900W', '9.00')]);
    expect(index.match(target('SE-C9', 'Babyverse Hair Dryer 1900W - SE-C9'))).toMatchObject({ status: 'MATCH', reason: null, options: [{ costUsd: '9.00' }] });
  });
  it('asks when the name differs or the costs disagree', () => {
    expect(new CostSourceIndex([source('V001', 'Kumtel Electric Oven', '30.00')]).match(target('V001', 'DSP Hair Dryer'))).toMatchObject({ status: 'CHECK', reason: 'NAME_DIFFERS' });
    const two = new CostSourceIndex([source('V001', 'DSP Hair Dryer', '8.00'), source('V001', 'DSP Hair Dryer', '9.00')]).match(target('V001', 'DSP Hair Dryer'));
    expect(two).toMatchObject({ status: 'CHECK', reason: 'DIFFERENT_COSTS' });
    expect(two!.options.map((option) => option.costUsd)).toEqual(['8.00', '9.00']);
  });
  it('prefers the exact code, ignores the same name under another code, and never matches a product with itself', () => {
    const index = new CostSourceIndex([source('FJ306', 'Master Chef Juicer', '20.00'), source('FJ-306', 'Master Chef Juicer', '25.00')]);
    expect(index.match(target('FJ-306', 'Master Chef Juicer'))).toMatchObject({ status: 'MATCH', options: [{ costUsd: '25.00' }] });
    expect(index.match(target('ZZ9', 'Master Chef Juicer'))).toBeNull();
    expect(new CostSourceIndex([source('A', 'B', '1.00', { origin: 'APP', productId: 'p1' })]).match(target('A', 'B'))).toBeNull();
  });
});
