import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { CustomerFinancialRead, CustomerRead, StatementRead } from '@shared/lookup-contracts';
import {
  cleanDescription,
  planRows,
  statusTone,
  chipQuery,
  customerRow,
  debtActivity,
  depositHeldText,
  dueSoon,
  hubChips,
  monthsBack,
  profileChips,
  shortDate,
  statementActivity,
} from './customer-model';

// Dates print without a year inside the current year: pin the clock to 2026.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T12:00:00'));
});
afterAll(() => vi.useRealTimers());

const base: CustomerRead = {
  id: 'c1',
  name: 'Rami Haddad',
  phone: '70123456',
  isActive: true,
  address: null,
  notes: null,
  financial: { outstanding: '1250', overdueAmount: '0', totalPaid: '0', tier: 'CURRENT' },
} as CustomerRead;
const withFinancial = (financial: Partial<NonNullable<CustomerRead['financial']>>, extra: Partial<CustomerRead> = {}) =>
  ({ ...base, ...extra, financial: { ...base.financial!, ...financial } }) as CustomerRead;

describe('customerRow', () => {
  it('says why a late customer matters, in red with a tier pill', () => {
    const row = customerRow(withFinancial({ overdueAmount: '400', overdueItemCount: 3, maxOverdueDays: 45, tier: 'SEVERE' }));
    expect(row).toEqual(
      expect.objectContaining({ meta: '3 late · 45 days', amountTone: 'danger', ring: 'danger', pill: { label: 'Severe', tone: 'danger' } })
    );
    expect(row.amount).toMatch(/1,250\.00/);
  });
  it('falls back to "Late" when an older PC sends only the tier', () => {
    expect(customerRow(withFinancial({ overdueAmount: '5', tier: 'WATCH' })).meta).toBe('Late');
  });
  it('rings every late customer red; a Watch pill stays amber', () => {
    const row = customerRow(withFinancial({ overdueAmount: '5', overdueItemCount: 1, maxOverdueDays: 29, tier: 'WATCH' }));
    expect(row.ring).toBe('danger');
    expect(row.pill).toEqual({ label: 'Watch', tone: 'warning' });
  });
  it('shows the next due date, or the last payment, when nothing is late', () => {
    expect(customerRow(withFinancial({ nextDueDate: '2026-11-30' })).meta).toBe('Due 30 Nov');
    expect(customerRow(withFinancial({ lastPaymentDate: '2026-11-12' })).meta).toBe('Last paid 12 Nov');
  });
  it('marks paid-up and archived customers without a ring', () => {
    const paid = customerRow(withFinancial({ outstanding: '0', lastPaymentDate: '2026-11-12' }));
    expect(paid.meta).toBe('Paid up · last 12 Nov');
    expect(paid.ring).toBeUndefined();
    expect(customerRow(withFinancial({}, { isActive: false })).pill).toEqual({ label: 'Archived', tone: 'neutral' });
  });
  it('copes with no financial data', () => {
    expect(customerRow({ ...base, financial: null }).meta).toBe('No balance info');
  });
});

describe('dueSoon', () => {
  it('is true within the next 7 days only', () => {
    expect(dueSoon('2026-11-30', '2026-11-28')).toBe(true);
    expect(dueSoon('2026-12-10', '2026-11-28')).toBe(false);
    expect(dueSoon('2026-11-20', '2026-11-28')).toBe(false);
  });
});

describe('hub chips and server queries', () => {
  it('offers only chips the API filters on the server', () => {
    expect(hubChips(false).map((chip) => chip.value)).toEqual(['all', 'late', 'paid', 'archived']);
    expect(hubChips(true).map((chip) => chip.value)).toEqual(['all', 'archived']);
  });
  it('maps chips to the PC filter, and archived to isActive in the cloud copy', () => {
    expect(chipQuery('late', false)).toEqual({ filter: 'overdue' });
    expect(chipQuery('paid', false)).toEqual({ filter: 'noDebt' });
    expect(chipQuery('owing', false)).toEqual({ filter: 'withBalance' });
    expect(chipQuery('archived', false)).toEqual({ filter: 'inactive' });
    expect(chipQuery('archived', true)).toEqual({ isActive: false });
    expect(chipQuery('late', true)).toEqual({});
    expect(chipQuery('all', false)).toEqual({});
  });
});

const summary: CustomerFinancialRead['summary'] = {
  totalOutstanding: '1250',
  singleDebtOutstanding: '250',
  installmentPlanOutstanding: '1000',
  totalPaid: '600',
  overdueAmount: '400',
  nextDueDate: '2026-11-30',
  nextDueAmount: '150',
  activeDebtCount: 1,
  activePlanCount: 1,
  totalPrepaidAdminDebt: '-300',
  lastPaymentDate: '2026-11-12',
};

describe('profile', () => {
  it('shows one deposit figure: what the customer has held, new deposits and old ones together', () => {
    const data = { ...summary, advanceHeld: { USD: '30.00', LBP: '900000' }, advanceHeldUsd: '40.00' }; // new $30, old $300
    const labels = profileChips(data, { USD: '330.00', LBP: '900000' }).map(chip => chip.label);
    expect(labels.filter(label => label.startsWith('Deposit'))).toEqual(['Deposit $330.00 · 900,000 LBP']);
    expect(labels.join()).not.toMatch(/Advance|Prepaid/);
    expect(depositHeldText(data, { USD: '0.00', LBP: '0' })).toBeUndefined();
  });
  it('shows both figures an older PC sends, still as one deposit', () => {
    const data = { ...summary, advanceHeld: { USD: '30.00', LBP: '0' }, advanceHeldUsd: '30.00' };
    expect(profileChips(data).map(chip => chip.label).filter(label => label.startsWith('Deposit'))).toEqual(['Deposit $30.00 + $300.00']);
  });
  it('shows at most 3 chips: late, next due, deposit', () => {
    expect(profileChips(summary).map((chip) => chip.label)).toEqual(['Late $400.00', 'Next 30 Nov $150.00', 'Deposit $300.00']);
  });
  it('shows the last payment when there is room', () => {
    expect(profileChips({ ...summary, overdueAmount: '0', totalPrepaidAdminDebt: undefined }).map((chip) => chip.label)).toEqual([
      'Next 30 Nov $150.00',
      'Paid 12 Nov',
    ]);
  });
  it('reads deposits without their sign and ignores zero', () => {
    expect(depositHeldText(summary)).toBe('$300.00');
    expect(depositHeldText({ ...summary, totalPrepaidAdminDebt: '0.00' })).toBeUndefined();
  });
});

describe('activity', () => {
  it('turns the statement into newest-first entries with the PC running balance', () => {
    const statement = {
      businessDate: '2026-11-28',
      currency: 'USD',
      range: { from: '2026-06-01', to: '2026-11-28' },
      openingBalance: '0',
      closingBalance: '1250',
      entries: [
        { id: 'd', type: 'DEBT', date: '2026-11-12', description: 'Fridge', reference: 'INV-1042', originalAmount: '1400', currency: 'USD', baseAmount: '1400', balanceEffect: '1400', runningBalance: '1400', status: 'OPEN', dueDate: null },
        { id: 'p', type: 'PAYMENT', date: '2026-11-26', description: '', reference: null, originalAmount: '150', currency: 'USD', baseAmount: '150', balanceEffect: '-150', runningBalance: '1250', status: 'ACTIVE', dueDate: null },
      ],
    } as StatementRead;
    expect(statementActivity(statement).map((entry) => [entry.id, entry.title, entry.direction, entry.balance])).toEqual([
      ['PAYMENT:p', 'Payment', 'in', '$1,250.00'],
      ['DEBT:d', 'Fridge', 'out', '$1,400.00'],
    ]);
  });
  it('falls back to debts and plans by date, newest first', () => {
    const financial = {
      customer: base,
      summary,
      debts: [{ id: 'd', description: 'TV', originalAmount: '300', remainingBalance: '250', totalPaid: '50', dueDate: '2026-10-01', calculatedStatus: 'OVERDUE' }],
      installmentPlans: [{ id: 'p', description: 'Fridge plan', totalAmount: '1400', remainingBalance: '1000', totalPaid: '400', nextDueDate: '2026-11-30', calculatedStatus: 'ACTIVE' }],
    } as unknown as CustomerFinancialRead;
    expect(debtActivity(financial).map((entry) => entry.id)).toEqual(['plan:p', 'debt:d']);
  });
});

describe('dates', () => {
  it('formats short dates and month windows', () => {
    expect(shortDate('2026-11-30')).toBe('30 Nov');
    expect(shortDate(null)).toBe('');
    expect(monthsBack('2026-11-28', 5)).toBe('2026-06-01');
    expect(monthsBack('2026-02-10', 3)).toBe('2025-11-01');
  });
});

describe('display clean-up', () => {
  it('drops the import marker from descriptions, display only', () => {
    expect(cleanDescription('Opening balance — import CUSTOMER-DEBTS.csv')).toBe('Opening balance');
    expect(cleanDescription('Opening balance - imported from old system')).toBe('Opening balance');
    expect(cleanDescription('import CUSTOMER-DEBTS.csv')).toBe('Opening balance');
    expect(cleanDescription('Fridge LG 420L')).toBe('Fridge LG 420L');
    expect(cleanDescription('Important repair')).toBe('Important repair');
  });
  it('treats partly paid items as open', () => {
    expect(statusTone('PARTIALLY_PAID')).toBe('warning');
    expect(statusTone('PAID')).toBe('success');
    expect(statusTone('UNPAID')).toBe('neutral');
    expect(statusTone('COMPLETED')).toBe('success');
    expect(statusTone('OVERDUE')).toBe('danger');
  });
});

describe('planRows', () => {
  it('puts open plans and debts first and paid ones last, without a $0 amount', () => {
    const financial = {
      customer: base,
      summary,
      debts: [
        { id: 'paid', description: 'Old TV — import CUSTOMER-DEBTS.csv', originalAmount: '400', remainingBalance: '0', totalPaid: '400', dueDate: '2026-08-05', calculatedStatus: 'PAID' },
        { id: 'open', description: 'Cooker', originalAmount: '540', remainingBalance: '540', totalPaid: '0', dueDate: '2026-12-05', calculatedStatus: 'PARTIALLY_PAID' },
      ],
      installmentPlans: [
        { id: 'plan', description: 'Fridge plan', totalAmount: '1400', remainingBalance: '1000', totalPaid: '400', nextDueDate: '2026-11-30', calculatedStatus: 'ACTIVE' },
      ],
    } as unknown as CustomerFinancialRead;
    const rows = planRows(financial);
    expect(rows.map((row) => [row.key, row.done])).toEqual([
      ['plan:plan', false],
      ['debt:open', false],
      ['debt:paid', true],
    ]);
    expect(rows[2]!.amount).toBeUndefined();
    expect(rows[2]!.title).toBe('Old TV');
    expect(rows[0]!.progress).toBeCloseTo(400 / 1400);
  });
});
