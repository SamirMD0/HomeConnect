import { Currency } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { treasuryAmount, voucherAmount, treasuryBaseUsd } from './treasury-money';

describe('treasury money uses exact currency precision', () => {
  it.each([
    ['123.45', Currency.USD, '123.45'],
    ['450000', Currency.LBP, '450000.00'],
    ['9999999999999999.99', Currency.USD, '9999999999999999.99'],
  ] as const)('preserves %s %s without floating point', async (input, currency, expected) => {
    expect(treasuryAmount(input, currency).toFixed(2)).toBe(expected);
  });

  it.each([
    ['1.001', Currency.USD], ['10.50', Currency.LBP], ['NaN', Currency.USD],
    ['Infinity', Currency.USD], ['1e3', Currency.USD], ['10000000000000000', Currency.USD],
  ] as const)('refuses invalid %s %s instead of rounding it into the ledger', async (input, currency) => {
    expect(() => treasuryAmount(input, currency)).toThrow();
  });

  it('permits signed adjustments but does not accept negative voucher amounts', async () => {
    expect(treasuryAmount('-1.25', Currency.USD).toFixed(2)).toBe('-1.25');
    expect(() => voucherAmount('PAYMENT', '-1.25', Currency.USD)).toThrow();
  });

  it('permits zero only for an opening voucher', async () => {
    expect(voucherAmount('OPENING', '0', Currency.USD).toFixed(2)).toBe('0.00');
    for (const type of ['RECEIPT', 'PAYMENT', 'TRANSFER', 'ADJUSTMENT', 'REVERSAL'] as const) {
      expect(() => voucherAmount(type, '0', Currency.USD)).toThrow();
    }
  });

  it('stores USD at one and rounds an LBP snapshot HALF_UP to USD cents', async () => {
    expect(treasuryBaseUsd('12.34', Currency.USD, '1').toFixed(2)).toBe('12.34');
    expect(treasuryBaseUsd('45000', Currency.LBP, '90000').toFixed(2)).toBe('0.50');
    expect(treasuryBaseUsd('1', Currency.LBP, '8').toFixed(2)).toBe('0.13');
    expect(() => treasuryBaseUsd('1', Currency.USD, '90000')).toThrow();
    expect(() => treasuryBaseUsd('1', Currency.LBP, '0')).toThrow();
    expect(() => treasuryBaseUsd('1', Currency.LBP, '1.0000001')).toThrow();
  });
});
