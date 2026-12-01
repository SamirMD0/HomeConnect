import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { SalesOrderRead, StatementRead } from '@shared/lookup-contracts';
import type { ReceivableItem } from '../api/receivables-api';
import { agingSegments, receivableRow, standingFromParam, tiersFor } from './receivables-model';
import { statementPdfRows, statementSections } from './customer-model';
import { orderRow, paymentChips, paymentTone } from '../sales/order-model';
import { prefillAction } from '../sales/new-order-model';
import { allocationRule, openObligations } from '../sales/payment-model';
import { prepaidRow, prepaidChips } from '../prepaid/prepaid-view';
import type { PrepaidPurchase } from '../prepaid/prepaid';

// Dates print without a year inside the current year: pin the clock to 2026.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T12:00:00'));
});
afterAll(() => vi.useRealTimers());

describe('receivables', () => {
  it('keeps ?standing=overdue and tier deep links working, anything else is All', () => {
    expect(standingFromParam('overdue')).toBe('overdue');
    expect(standingFromParam('LATE')).toBe('LATE');
    expect(standingFromParam('nonsense')).toBe('all');
    expect(standingFromParam(undefined)).toBe('all');
    expect(tiersFor('overdue')).toEqual(['CRITICAL', 'SEVERE', 'LATE', 'WATCH']);
    expect(tiersFor('SEVERE')).toEqual(['SEVERE']);
    expect(tiersFor('all')).toEqual([]);
  });
  it('builds the aging bar from the PC tier counts, oldest last', () => {
    expect(agingSegments({ WATCH: 52, LATE: 3 }).map((part) => [part.key, part.label, part.count])).toEqual([
      ['WATCH', '≤30 days', 52],
      ['LATE', '31–60', 3],
      ['SEVERE', '61–90', 0],
      ['CRITICAL', '90+', 0],
    ]);
  });
  it('rows use the PC reason and are red only when money is overdue', () => {
    const item = {
      branchId: 'b',
      customer: { id: 'c', name: 'Rami', phone: '', isActive: true },
      tier: 'WATCH',
      tierReason: '29 days late · never paid anything',
      maxOverdueDays: 29,
      outstanding: '2635',
      overdueAmount: '2635',
      nextDueDate: null,
      lastPaymentDate: null,
    } as ReceivableItem;
    expect(receivableRow(item)).toEqual(
      expect.objectContaining({ meta: '29 days · no payment', amountTone: 'danger', ring: 'danger', pill: { label: 'Watch', tone: 'warning' } })
    );
    expect(receivableRow({ ...item, tier: 'CURRENT', overdueAmount: '0' }).ring).toBeUndefined();
  });
});

const statement = {
  businessDate: '2026-11-28',
  currency: 'USD',
  range: { from: '2026-09-01', to: '2026-11-28' },
  openingBalance: '0',
  closingBalance: '540',
  entries: [
    { id: '1', type: 'DEBT', date: '2026-09-14', description: 'AGA cooker', reference: null, originalAmount: '220', currency: 'USD', baseAmount: '220', balanceEffect: '220', runningBalance: '220', status: 'PAID', dueDate: null },
    { id: '2', type: 'PAYMENT', date: '2026-09-29', description: '', reference: null, originalAmount: '120', currency: 'USD', baseAmount: '120', balanceEffect: '-120', runningBalance: '100', status: 'ACTIVE', dueDate: null },
    { id: '3', type: 'DEBT', date: '2026-11-10', description: 'Opening balance — import CUSTOMER-DEBTS.csv', reference: null, originalAmount: '540', currency: 'USD', baseAmount: '540', balanceEffect: '540', runningBalance: '540', status: 'UNPAID', dueDate: null },
  ],
} as StatementRead;

describe('statement', () => {
  it('groups entries into month sections in date order with the PC running balance', () => {
    const sections = statementSections(statement);
    expect(sections.map((section) => [section.month, section.data.map((row) => [row.title, row.direction, row.balance])])).toEqual([
      ['2026-09', [['AGA cooker', 'out', '$220.00'], ['Payment', 'in', '$100.00']]],
      ['2026-11', [['Opening balance', 'out', '$540.00']]],
    ]);
  });
  it('feeds the PDF the same PC figures', () => {
    expect(statementPdfRows(statement)[1]).toEqual(expect.objectContaining({ description: 'Payment', amount: '120', effect: '-120', balance: '100' }));
  });
});

describe('orders', () => {
  it('only offers payment chips the API filters by', () => {
    expect(paymentChips.map((chip) => chip.value)).toEqual(['all', 'UNPAID', 'PARTIALLY_PAID', 'PAID']);
    expect(paymentTone('UNPAID')).toBe('danger');
  });
  it('rows read number, customer, date and status with the PC total', () => {
    const row = orderRow({
      orderNumber: 'SO-1042',
      orderDate: '2026-09-07',
      customer: null,
      fulfillmentStatus: 'DELIVERED',
      paymentStatus: 'PARTIALLY_PAID',
      totalAmount: '1400',
      currency: 'USD',
    } as SalesOrderRead);
    expect(row).toEqual(expect.objectContaining({ name: 'SO-1042 · Walk-in', meta: '7 Sep · Delivered', amount: '$1,400.00', pill: { label: 'Partially paid', tone: 'warning' } }));
  });
});

describe('new order prefill', () => {
  it('fills an empty draft, offers a switch for another customer, else leaves it', () => {
    expect(prefillAction({ customerId: '' }, 'editing', { id: 'c1' })).toBe('fill');
    expect(prefillAction({ customerId: 'c2' }, 'editing', { id: 'c1' })).toBe('offer');
    expect(prefillAction({ customerId: 'c1' }, 'editing', { id: 'c1' })).toBe('none');
    expect(prefillAction({ customerId: '' }, 'submitted', { id: 'c1' })).toBe('none');
    expect(prefillAction(null, 'editing', { id: 'c1' })).toBe('none');
    expect(prefillAction({ customerId: '' }, 'editing', undefined)).toBe('none');
  });
});

describe('payment', () => {
  it('lists open debts and plans only, and states the PC rule', () => {
    const open = openObligations({
      debts: [
        { id: 'a', description: 'TV', remainingBalance: '100', calculatedStatus: 'UNPAID' },
        { id: 'b', description: 'Old', remainingBalance: '0', calculatedStatus: 'PAID' },
      ],
      installmentPlans: [{ id: 'p', description: 'Fridge', remainingBalance: '900', calculatedStatus: 'ACTIVE' }],
    });
    expect(open.map((target) => [target.id, target.targetType])).toEqual([
      ['a', 'DEBT'],
      ['p', 'INSTALLMENT_PLAN'],
    ]);
    expect(allocationRule('INSTALLMENT_PLAN')).toMatch(/oldest installments/);
  });
});

describe('prepaid', () => {
  it('chips are PC status filters; rows show deposit against price and what is left', () => {
    expect(prepaidChips.map((chip) => chip.value)).toEqual(['PENDING', 'DELIVERED', 'CANCELLED', 'ALL']);
    const row = prepaidRow({
      itemName: 'TV 65in',
      customer: { id: 'c', name: 'Lina', phone: '' },
      fullAmount: '900',
      amountPaid: '300',
      remainingToCollect: '600',
      isFullyPaid: false,
      status: 'PENDING',
    } as PrepaidPurchase);
    expect(row).toEqual({ title: 'TV 65in', meta: '$300.00 of $900.00 · Lina', amount: '$600.00', tone: 'warning' });
    expect(prepaidRow({ ...({} as PrepaidPurchase), itemName: 'x', customer: { id: 'c', name: 'L', phone: '' }, fullAmount: '1', amountPaid: '1', remainingToCollect: '0', isFullyPaid: true, status: 'DELIVERED' }).amount).toBeUndefined();
  });
});
