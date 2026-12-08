import { describe, expect, it } from 'vitest';
import { Decimal } from '@prisma/client/runtime/library';
import { settlementFx, paymentBookRelief } from './fx-settlement';
import { supplierLedger } from '../../suppliers/domain/supplier-ledger';

describe('saved FX and native supplier balances', () => {
  it('saves settlement minus original USD value and relieves the full original book debt', () => {
    const fx = settlementFx(new Decimal(9000000), 'LBP', new Decimal(100000), new Decimal(90000));
    expect(fx?.toFixed(2)).toBe('-10.00');
    expect(paymentBookRelief({ amount: new Decimal(9000000), paymentAmount: new Decimal(9000000), fxDifferenceUsd: fx,
      payment: { currency: 'LBP', exchangeRate: new Decimal(100000) } }).toFixed(2)).toBe('100.00');
    expect(settlementFx(new Decimal(100), 'USD', new Decimal(1), new Decimal(1))).toBeNull();
  });
  it('uses weighted opening native liability and leaves no phantom USD after full LBP payment', () => {
    const rows = [
      { id: '1', amount: new Decimal(4500000), currency: 'LBP' as const, baseAmount: new Decimal(50), direction: 'INCREASE_OWED', transactionDate: new Date('2026-01-01') },
      { id: '2', amount: new Decimal(4500000), currency: 'LBP' as const, baseAmount: new Decimal(45), direction: 'INCREASE_OWED', transactionDate: new Date('2026-01-02') },
      { id: '3', amount: new Decimal(9000000), currency: 'LBP' as const, baseAmount: new Decimal(90), direction: 'DECREASE_OWED', transactionDate: new Date('2026-01-03') },
    ];
    const ledger = supplierLedger(rows);
    expect(ledger.balances).toEqual({ USD: '0.00', LBP: '0' });
    expect(ledger.balanceUsd).toBe('0.00');
    expect(ledger.entries.get('3')?.bookEffect.toFixed(2)).toBe('-95.00');
  });
  it('does not offset a USD debt with an LBP credit', () => {
    const ledger = supplierLedger([
      { id: 'a', amount: new Decimal(100), currency: 'USD', baseAmount: new Decimal(100), direction: 'INCREASE_OWED', transactionDate: new Date('2026-01-01') },
      { id: 'b', amount: new Decimal(9000000), currency: 'LBP', baseAmount: new Decimal(90), direction: 'DECREASE_OWED', transactionDate: new Date('2026-01-02') },
    ]);
    expect(ledger.balances).toEqual({ USD: '100.00', LBP: '-9000000' });
    expect(ledger.balanceUsd).toBe('10.00');
  });
});
