import { Decimal } from '@prisma/client/runtime/library';
import { describe, expect, it } from 'vitest';
import { applyInventoryCost, allocateSavedCost, currentCostShare, purchaseCostUsd, type CostState, type CostValuation } from './inventory-cost';

const initial = (quantity: number, value: string, basis: CostState['costBasis'] = 'ACTUAL'): CostState => ({ valuedQuantity: quantity, inventoryValueUsd: value, costBasis: basis });
const state = (result: ReturnType<typeof applyInventoryCost>): CostState => result;
const view = (result: ReturnType<typeof applyInventoryCost>) => ({
  quantity: result.valuedQuantity, value: result.inventoryValueUsd.toFixed(6), average: result.averageCostUsd?.toFixed(6) ?? null,
  cost: result.costUsd.toFixed(6), unit: result.unitCostUsd.toFixed(6), basis: result.costBasis, movementBasis: result.movementCostBasis,
});

describe('authoritative USD inventory cost', () => {
  it('values a provisional share without adding physical units or overflowing the stock limit', () => {
    expect(currentCostShare(initial(2147483647, '2147483647'), 3).toFixed(6)).toBe('3.000000');
    expect(currentCostShare(initial(3, '1000'), 1).toFixed(6)).toBe('333.333333');
    expect(currentCostShare(initial(0, '0', 'MISSING'), 5).toFixed(6)).toBe('0.000000');
  });
  it('converts the full ex-VAT purchase amount at its own rate before rounding', () => {
    expect(purchaseCostUsd('1000',3,'LBP','89500').toFixed(6)).toBe('0.033520');
    expect(purchaseCostUsd('895000',2,'LBP','89500').toFixed(6)).toBe('20.000000');
    expect(purchaseCostUsd('340',5,'USD','1').toFixed(6)).toBe('1700.000000');
  });
  it('refuses a missing FX rate, a non-one USD rate and a zero-unit purchase', () => {
    expect(()=>purchaseCostUsd('100',1,'LBP','0')).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
    expect(()=>purchaseCostUsd('100',1,'USD','2')).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
    expect(()=>purchaseCostUsd('100',0,'USD','1')).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
  });
  it('takes successive HALF_UP shares of remaining value and consumes the final remainder', () => {
    const first = applyInventoryCost(initial(3,'1000'),-1,{kind:'AVERAGE'});
    const second = applyInventoryCost(state(first),-1,{kind:'AVERAGE'});
    const third = applyInventoryCost(state(second),-1,{kind:'AVERAGE'});
    expect([first,second,third].map(result => result.costUsd.toFixed(6))).toEqual(['-333.333333','-333.333334','-333.333333']);
    expect(view(third)).toMatchObject({ quantity:0,value:'0.000000',average:null });
    for (const result of [first,second]) expect(result.averageCostUsd?.toFixed(6)).toBe(new Decimal(result.inventoryValueUsd).div(result.valuedQuantity).toDecimalPlaces(6,Decimal.ROUND_HALF_UP).toFixed(6));
  });

  it('keeps the fridge sequence exact without using the rounded unit average to value a sale', () => {
    const bought = applyInventoryCost(initial(10,'3000','ESTIMATED'),5,{kind:'PURCHASE',costUsd:'1700'});
    expect(view(bought)).toMatchObject({quantity:15,value:'4700.000000',average:'313.333333',cost:'1700.000000',basis:'ACTUAL'});
    const sold = applyInventoryCost(state(bought),-3,{kind:'AVERAGE'});
    expect(view(sold)).toMatchObject({quantity:12,value:'3760.000000',cost:'-940.000000',unit:'313.333333'});
    const later = applyInventoryCost(state(sold),8,{kind:'PURCHASE',costUsd:'2320'});
    expect(view(later)).toMatchObject({quantity:20,value:'6080.000000',average:'304.000000'});
    expect(sold.costUsd.toFixed(6)).toBe('-940.000000');
  });

  it('returns three partial shares of a saved line cost with its exact final residual', () => {
    const first = allocateSavedCost('1000',3,1,0,'0');
    const second = allocateSavedCost('1000',3,1,1,first);
    const third = allocateSavedCost('1000',3,1,2,first.plus(second));
    expect([first,second,third].map(value => value.toFixed(6))).toEqual(['333.333333','333.333333','333.333334']);
    expect(first.plus(second).plus(third).toFixed(6)).toBe('1000.000000');
    expect(view(applyInventoryCost(initial(0,'0'),3,{kind:'SAVED',costUsd:first.plus(second).plus(third),costBasis:'ACTUAL'}))).toMatchObject({quantity:3,value:'1000.000000',average:'333.333333'});
  });

  it('uses saved totals after a later purchase changed the average, including a reversal', () => {
    const restored = applyInventoryCost(initial(20,'6080'),3,{kind:'SAVED',costUsd:'940',costBasis:'ACTUAL'});
    expect(view(restored)).toMatchObject({quantity:23,value:'7020.000000',average:'305.217391',cost:'940.000000'});
    expect(view(applyInventoryCost(state(restored),-3,{kind:'SAVED',costUsd:'940',costBasis:'ACTUAL'}))).toMatchObject({quantity:20,value:'6080.000000',average:'304.000000',cost:'-940.000000'});
  });

  it('marks legacy saved-cost fallbacks estimated and unpriced empty stock missing', () => {
    expect(view(applyInventoryCost(initial(3,'1000'),1,{kind:'SAVED',costUsd:null}))).toMatchObject({value:'1333.333333',cost:'333.333333',movementBasis:'ESTIMATED'});
    expect(view(applyInventoryCost(initial(0,'0','MISSING'),4,{kind:'AVERAGE'}))).toMatchObject({quantity:4,value:'0.000000',average:'0.000000',basis:'MISSING',movementBasis:'MISSING'});
    expect(view(applyInventoryCost(initial(4,'0','MISSING'),2,{kind:'AVERAGE'}))).toMatchObject({quantity:6,value:'0.000000',basis:'MISSING'});
  });

  it('leaves location-only placements and transfers valued throughout transit', () => {
    const sent = applyInventoryCost(initial(15,'4700'),-5,{kind:'LOCATION'});
    const received = applyInventoryCost(state(sent),3,{kind:'LOCATION'});
    expect(view(sent)).toMatchObject({quantity:15,value:'4700.000000',average:'313.333333',cost:'0.000000'});
    expect(view(received)).toMatchObject({quantity:15,value:'4700.000000',cost:'0.000000'});
    const short = applyInventoryCost(state(received),0,{kind:'TRANSFER_LOSS',quantity:2});
    expect(view(short)).toMatchObject({quantity:13,value:'4073.333333',cost:'-626.666667',average:'313.333333'});
  });

  it.each<CostValuation>([{kind:'AVERAGE'},{kind:'SAVED',costUsd:'10',costBasis:'ACTUAL'},{kind:'TRANSFER_LOSS',quantity:2}])('refuses units leaving beyond valued stock: %j', valuation => {
    expect(() => applyInventoryCost(initial(1,'10'),valuation.kind==='TRANSFER_LOSS'?0:-2,valuation)).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
  });

  it.each([
    {quantity:2,value:'10',change:-1,saved:'20'},
    {quantity:1,value:'10',change:-1,saved:'9'},
    {quantity:0,value:'1',change:1,saved:'1'},
    {quantity:0,value:'0',change:0,saved:'1'},
  ])('refuses negative value or orphan value without silently clamping: %j', row => {
    expect(() => applyInventoryCost(initial(row.quantity,row.value),row.change,{kind:'SAVED',costUsd:row.saved,costBasis:'ACTUAL'})).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
  });

  it('preserves six-place precision at the Decimal(18,6) boundary', () => {
    expect(view(applyInventoryCost(initial(2147483647,'999999999999.999999'),-1,{kind:'AVERAGE'}))).toMatchObject({value:'999999999534.338711',cost:'-465.661288',average:'465.661288'});
    expect(() => applyInventoryCost(initial(1,'999999999999.999999'),1,{kind:'PURCHASE',costUsd:'0.000001'})).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
  });

  it('refuses a partial-return allocation beyond the original quantity or saved cost', () => {
    expect(() => allocateSavedCost('1000',3,2,2,'666.666666')).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
    expect(() => allocateSavedCost('1000',3,1,2,'1000.000001')).toThrowError(expect.objectContaining({code:'INVENTORY_COST_INVALID'}));
  });
});
