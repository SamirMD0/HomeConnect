import { describe, expect, it } from 'vitest';
import { countDifference, exactMoney, treasuryDate } from './treasury-format';

describe('treasury exact display and count preview', () => {
  it('preserves cents above Number safe integer and negative balances', () => {
    expect(exactMoney('9999999999999999.99', 'USD')).toBe('9,999,999,999,999,999.99 USD');
    expect(exactMoney('-0.01', 'USD')).toBe('-0.01 USD');
    expect(exactMoney('8900000.00', 'LBP')).toBe('8,900,000 LBP');
  });
  it('subtracts counted from expected exactly without rounding input', () => {
    expect(countDifference('9999999999999999.98', '9999999999999999.99', 'USD')).toBe('-0.01');
    expect(countDifference('20', '100', 'USD')).toBe('-80.00');
    expect(countDifference('12.01', '10', 'LBP')).toBeNull();
    expect(countDifference('1e2', '10', 'USD')).toBeNull();
    expect(countDifference('', '10', 'USD')).toBeNull();
  });
  it('uses dd/mm/yyyy without browser timezone conversion', () => {
    expect(treasuryDate('2026-12-07T00:00:00.000Z')).toBe('07/12/2026');
  });
});
