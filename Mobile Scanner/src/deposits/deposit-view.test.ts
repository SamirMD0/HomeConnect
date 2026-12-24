import { describe, expect, it } from 'vitest';
import type { DepositRow } from '@shared/deposits';
import { depositOffer, depositView, refundText, rowRequest } from './deposit-model';

const year = new Date().getFullYear();
const row = { kind: 'DEPOSIT', id: 'd1', branchId: 'a', customer: { id: 'c', name: 'Ahmad Khalil', phone: '12345678' }, invoice: { orderId: 'o', number: 'SO-1042', label: 'Fridge +1', delivered: false },
  amount: '200.00', left: '200.00', free: '0.00', currency: 'USD', date: `${year}-12-24`, status: 'HELD', imported: false, refund: { USD: '200.00' }, can: {} } as unknown as DepositRow;

describe('a deposit in the list', () => {
  it('shows name, invoice, date, amount and status', () => {
    expect(depositView(row)).toEqual({ name: 'Ahmad Khalil', line: 'SO-1042 · Fridge +1 · 24 Dec', amount: '$200.00', pill: { label: 'Held', tone: 'brand' } });
  });
  it('says when there is no invoice', () => {
    expect(depositView({ ...row, invoice: null }).line).toBe('No invoice yet · 24 Dec');
    expect(depositView({ ...row, invoice: null, status: 'REFUNDED' }).line).toBe('No invoice · 24 Dec');
  });
  it('names what is left when part was used', () => {
    expect(depositView({ ...row, amount: '80.00', left: '30.00', status: 'PARTLY_USED' })).toMatchObject({ amount: '$80.00 · $30.00 left', pill: { label: 'Partly used', tone: 'brand' } });
  });
  it('names every other status as the PC does', () => {
    const labels = (['USED', 'REFUNDED', 'VOIDED', 'REFUND_NOT_RECORDED'] as const).map((status) => depositView({ ...row, status }).pill);
    expect(labels).toEqual([{ label: 'Used', tone: 'success' }, { label: 'Refunded', tone: 'neutral' }, { label: 'Reversed', tone: 'neutral' }, { label: 'Cancelled, refund not recorded', tone: 'warning' }]);
  });
});

describe('acting on a deposit', () => {
  const mixed = { ...row, id: 'p1', kind: 'OLD_PREPAID', refund: { LBP: '900000', USD: '50.00' } } as DepositRow;
  it('asks for one box for each currency of an old deposit', () => {
    expect(refundText(row)).toEqual([{ label: 'Give back', amount: '$200.00', currency: 'USD' }]);
    expect(refundText(mixed).map((item) => [item.label, item.currency])).toEqual([['Give back USD', 'USD'], ['Give back LBP', 'LBP']]);
  });
  it('waits until every box is chosen', () => {
    expect(rowRequest('cancel', mixed, { boxes: { USD: 'b1' } })).toBeNull();
    expect(rowRequest('cancel', mixed, { boxes: { USD: 'b1', LBP: 'b2' } })).toEqual({ type: 'deposit.cancel_old', payload: { customerId: 'c', prepaidId: 'p1', boxIds: { USD: 'b1', LBP: 'b2' }, refund: { LBP: '900000', USD: '50.00' } }, summary: 'Deposit refund · Ahmad Khalil' });
    expect(rowRequest('cancel', { ...mixed, refund: {} }, { boxes: {} })?.payload).toEqual({ customerId: 'c', prepaidId: 'p1', boxIds: {}, refund: {} });
    expect(rowRequest('cancel', row, { boxes: { USD: 'b1' } })).toEqual({ type: 'deposit.cancel', payload: { customerId: 'c', depositId: 'd1', boxId: 'b1', refund: '200.00' }, summary: 'Deposit refund · Ahmad Khalil' });
  });
  it('waits until an invoice is chosen', () => {
    expect(rowRequest('use', row, {})).toBeNull();
    expect(rowRequest('use', row, { invoiceId: 'o2' })).toEqual({ type: 'deposit.use', payload: { customerId: 'c', depositId: 'd1', salesOrderId: 'o2' }, summary: 'Deposit on invoice · Ahmad Khalil' });
    expect(rowRequest('remove', row, {})).toEqual({ type: 'deposit.release', payload: { customerId: 'c', depositId: 'd1', salesOrderId: 'o' }, summary: 'Deposit removed from invoice · Ahmad Khalil' });
    // The line may name a delivered invoice while the money sits on another: then no invoice is named.
    expect(rowRequest('remove', { ...row, invoice: { ...row.invoice!, delivered: true } }, {})?.payload).toEqual({ customerId: 'c', depositId: 'd1' });
  });
});

it('keeps an Arabic name from reordering the offer in New sale', () => {
  const offer = depositOffer({ customer: { name: 'أحمد' }, free: '100.00', currency: 'USD' });
  // First strong isolate … pop isolate: the name keeps its own direction, the sentence keeps its order.
  expect(offer).toBe('\u2068أحمد\u2069 has a $100.00 deposit');
});
