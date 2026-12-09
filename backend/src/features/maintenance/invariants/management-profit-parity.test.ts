import { describe, expect, it } from 'vitest';
import { profitParityRows } from './treasury-extras-invariants';
describe('management profit report parity',()=>{
  it('detects a changed sales or cost line and treats equal decimal values as equal',()=>{
    expect(profitParityRows({netSales:'500.00',costOfGoods:'200.00'},{netSales:'500',costOfGoods:'200'})).toEqual([]);
    expect(profitParityRows({netSales:'501.00',costOfGoods:'199.00'},{netSales:'500.00',costOfGoods:'200.00'}))
      .toEqual([{line:'netSales',reported:'501.00',canonical:'500.00',difference:'1.00'},{line:'costOfGoods',reported:'199.00',canonical:'200.00',difference:'-1.00'}]);
  });
});
