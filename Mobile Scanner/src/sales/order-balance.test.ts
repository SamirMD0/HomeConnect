import { describe, expect, it } from 'vitest';
import type { SalesOrderRead } from '@shared/lookup-contracts';
import { orderLeft, orderPaymentStatus, orderRow } from './order-model';

describe('what an order still owes after its deposit', () => {
  it('takes the deposit off what is left', () => {
    expect(orderLeft({ remainingAmount: '500.00', balanceAfterDeposits: '300.00' })).toBe('300.00');
  });
  it('says nothing is left when the deposit covers it', () => {
    expect(orderLeft({ remainingAmount: '500.00', balanceAfterDeposits: '0.00' })).toBe('0.00');
  });
  it('still works with an older PC', () => {
    expect(orderLeft({ remainingAmount: '500.00' })).toBe('500.00');
  });
});

describe('the paid status counts a deposit, as on the PC', () => {
  const order = { paymentStatus: 'UNPAID', depositsApplied: '200.00', balanceAfterDeposits: '300.00' };
  it('is part paid while something is left, and paid when nothing is', () => {
    expect(orderPaymentStatus(order)).toBe('PARTIALLY_PAID');
    expect(orderPaymentStatus({ ...order, depositsApplied: '500.00', balanceAfterDeposits: '0.00' })).toBe('PAID');
  });
  it('keeps the saved status when no deposit was used', () => {
    expect(orderPaymentStatus({ ...order, depositsApplied: '0.00', balanceAfterDeposits: '500.00' })).toBe('UNPAID');
    expect(orderPaymentStatus({ paymentStatus: 'UNPAID' })).toBe('UNPAID');
  });
  it('shows it on the order row', () => {
    const row = orderRow({ ...order, orderNumber: 'SO-1', customer: null, orderDate: '2026-12-24', fulfillmentStatus: 'CONFIRMED', totalAmount: '500.00', currency: 'USD' } as SalesOrderRead);
    expect(row.pill).toEqual({ label: 'Partially paid', tone: 'warning' });
  });
});
