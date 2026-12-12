import { describe, expect, it } from 'vitest';
import * as money from '../../../../../shared/money-format';

describe('USD inventory cost display', () => {
  it.each([
    ['313.333333', '$313.33'], ['0.004999', '$0.00'], ['0.005000', '$0.01'], ['9.995000', '$10.00'],
    ['999999999999.994999', '$999,999,999,999.99'], ['999999999999.995000', '$1,000,000,000,000.00'],
    ['-0.005000', '-$0.01'], ['-0.000001', '$0.00'], [null, '—'], [undefined, '—'],
  ])('shows %s with exact HALF_UP cents as %s', (value, expected) => {
    expect(money.formatUsdCost).toBeTypeOf('function');
    expect(money.formatUsdCost(value)).toBe(expected);
  });
});
