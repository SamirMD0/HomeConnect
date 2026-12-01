import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { displayDate, displayRange } from '../kit/dates';
import { receivableKpis, receivableMeta } from './receivables-model';
import { reviewLine } from '../sales/new-order-model';
import { methodName, receiptRef } from '../sales/payment-model';
import { orderKpis } from '../sales/order-model';

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T12:00:00'));
});
afterAll(() => vi.useRealTimers());

const book = { totalOutstanding: '20356.37', totalOverdue: '16439.37', customersWithBalance: 71, customersOverdue: 52 };

describe('receivables KPIs', () => {
  it('always show the whole book, whatever filter the list uses', () => {
    for (const standing of ['all', 'overdue', 'WATCH', 'CRITICAL'] as const) {
      const [owed, overdue] = receivableKpis(book, standing);
      expect(owed).toEqual(expect.objectContaining({ label: 'Owed · 71', value: '$20,356.37' }));
      expect(overdue).toEqual(expect.objectContaining({ label: 'Overdue · 52', value: '$16,439.37' }));
    }
    expect(receivableKpis(book, 'overdue').map((tile) => tile.active)).toEqual([false, true]);
  });
});

describe('receivables meta', () => {
  const item = { overdueAmount: '2635', maxOverdueDays: 29, lastPaymentDate: null, nextDueDate: null, tier: 'WATCH' as const };
  it('is short enough for 360 dp', () => {
    expect(receivableMeta(item)).toBe('29 days · no payment');
    expect(receivableMeta({ ...item, lastPaymentDate: '2026-11-09' })).toBe('29 days · paid 9 Nov');
    expect(receivableMeta({ ...item, maxOverdueDays: 1 })).toBe('1 day · no payment');
    expect(receivableMeta({ ...item, maxOverdueDays: 0 })).toBe('Due today · no payment');
    expect(receivableMeta({ ...item, overdueAmount: '0', nextDueDate: '2026-12-05' })).toBe('Due 5 Dec');
    expect(receivableMeta({ ...item, overdueAmount: '0', lastPaymentDate: '2026-11-09' })).toBe('Paid 9 Nov');
  });
});

describe('one date format', () => {
  it('prints "29 Sep" this year and "29 Sep 2025" otherwise, never "Sept" or ISO', () => {
    expect(displayDate('2026-09-29')).toBe('29 Sep');
    expect(displayDate('2025-09-29')).toBe('29 Sep 2025');
    expect(displayDate('2026-07-30T07:10:29.366Z')).toBe('30 Jul');
    expect(displayDate('2026-1')).toBe('2026-1');
    expect(displayDate(null)).toBe('');
    expect(displayRange('2026-06-01', '2026-11-28')).toBe('1 Jun – 28 Nov');
  });
});

describe('money in review sheets', () => {
  it('formats order lines with currency and no phone-side total', () => {
    expect(reviewLine({ quantity: 1, unitPrice: '4.00', discountAmount: '0.00' }, 'USD')).toBe('1 × $4.00');
    expect(reviewLine({ quantity: 2, unitPrice: '150.00', discountAmount: '10.00' }, 'USD')).toBe('2 × $150.00 · $10.00 off');
    expect(reviewLine({ quantity: 1, unitPrice: '900000.00', discountAmount: '0.00' }, 'LBP')).toBe('1 × 900,000 LBP');
  });
});

describe('receipt', () => {
  it('humanises the method and shortens the id', () => {
    expect(methodName('CASH')).toBe('Cash');
    expect(methodName('BANK_TRANSFER')).toBe('Bank transfer');
    expect(receiptRef({ id: '92bcb408-cc9c-419c-9688-b52c65df9e0d', reference: null })).toBe('Ref 65DF9E0D');
    expect(receiptRef({ id: 'x', reference: ' RC-1042 ' })).toBe('Ref RC-1042');
  });
});

describe('orders KPIs', () => {
  it('show only the PC summary figures and map counts to payment chips', () => {
    const tiles = orderKpis(
      { periodSales: '1400', periodNetSales: '1400', periodOrders: 3, pendingDelivery: 1, unpaidOrders: 2, partialPayments: 5 },
      'UNPAID'
    );
    expect(tiles.map((tile) => [tile.key, tile.label, tile.value, tile.chip])).toEqual([
      ['sales', 'Sales · 3 orders', '$1,400.00', undefined],
      ['unpaid', 'Unpaid · all', '2', 'UNPAID'],
      ['partial', 'Part paid · all', '5', 'PARTIALLY_PAID'],
    ]);
    expect(tiles[1]!.active).toBe(true);
  });
});
