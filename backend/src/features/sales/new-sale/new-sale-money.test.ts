import { describe, expect, it } from 'vitest';
import { inSaleCurrency, paidInSaleCurrency, paymentRate } from './new-sale-money';

const rate = '89500.000000';

describe('New sale split payments in the sale currency', () => {
  it('keeps a same-currency payment as typed', () => {
    expect(inSaleCurrency({ currency: 'USD', amount: '12.50' }, 'USD', rate).toFixed(2)).toBe('12.50');
    expect(inSaleCurrency({ currency: 'LBP', amount: '895000' }, 'LBP', rate).toFixed(0)).toBe('895000');
  });

  it('converts LBP cash into a USD sale at the day rate, to the cent', () => {
    expect(inSaleCurrency({ currency: 'LBP', amount: '895000' }, 'USD', rate).toFixed(2)).toBe('10.00');
    expect(inSaleCurrency({ currency: 'LBP', amount: '100000' }, 'USD', rate).toFixed(2)).toBe('1.12');
  });

  it('converts USD into an LBP sale to the whole lira', () => {
    expect(inSaleCurrency({ currency: 'USD', amount: '10.00' }, 'LBP', rate).toFixed(0)).toBe('895000');
    expect(inSaleCurrency({ currency: 'USD', amount: '0.01' }, 'LBP', rate).toFixed(0)).toBe('895');
  });

  it('adds USD cash and LBP cash into one paid figure', () => {
    expect(paidInSaleCurrency([{ currency: 'USD', amount: '40.00' }, { currency: 'LBP', amount: '895000' }], 'USD', rate)).toBe('50.00');
    expect(paidInSaleCurrency([], 'USD', rate)).toBe('0.00');
    expect(paidInSaleCurrency([{ currency: 'USD', amount: '1.00' }, { currency: 'LBP', amount: '5000' }], 'LBP', rate)).toBe('94500');
  });

  it('stores rate 1 on a USD payment and the day rate on LBP', () => {
    expect(paymentRate('USD', rate).toFixed(6)).toBe('1.000000');
    expect(paymentRate('LBP', rate).toFixed(6)).toBe(rate);
  });
});
