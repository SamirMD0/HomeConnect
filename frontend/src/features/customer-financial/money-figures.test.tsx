// @vitest-environment jsdom
// The money, schedules, overdue amounts, promises and deposits each screen shows
// for one set of made-up records. A restyle must not change any of them.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));

import { AccountsReceivablePage } from '../../pages/AccountsReceivablePage';
import { PrepaidPurchasesPage } from '../../pages/PrepaidPurchasesPage';
import { FollowUpSection } from '../collections/FollowUp';
import { branchScope, mount, settle, waitFor } from '../customers/test-dom';
import { CustomerFinancialProfile } from './components/CustomerFinancialProfile';
import { InstallmentPlanDetails } from './components/InstallmentPlanDetails';

const day = '2026-12-23';
const user = { id: 'u1', username: 'demo', fullName: 'Demo Admin', role: 'ADMIN', isActive: true };
const people = [['c1', 'Rami Haddad', 'b1'], ['c2', 'سلمى خليل', 'b2'], ['c3', 'Karim Nassar', 'b1']];
const customer = (i: number) => ({ id: people[i][0], name: people[i][1], phone: '7012345' + i, address: 'Main street', notes: null, isActive: true, branchId: people[i][2], createdAt: '2026-01-10T10:00:00.000Z', updatedAt: '2026-01-10T10:00:00.000Z' });
const receivable = (i: number, tier: string, outstanding: string, overdue: string) => ({ customer: customer(i), branchId: people[i][2], tier, tierReason: 'Example reason', outstanding, overdueAmount: overdue, overdueItemCount: overdue === '0.00' ? 0 : 2, billsPaid: 2, billsTotal: 5, paidRatioPercent: 40, lastPaymentDate: '2026-11-30', daysSinceLastPayment: 23, nextDueDate: '2027-01-05', nextDueAmount: '120.00', followUpLabel: 'CONTACT_TODAY', followUpReason: 'Instalment 12 days late', promiseScore: null, lastPromise: null, advanceHeld: { USD: '0.00', LBP: '0' }, storeCreditHeld: { USD: '0.00', LBP: '0' } });
const receivables = { businessDate: day, followUpCounts: { contactToday: 2 }, tierCounts: { NO_ACTIVITY: 0, CURRENT: 1, WATCH: 1, LATE: 1, SEVERE: 0, CRITICAL: 0 }, paidCount: 4,
  summary: { collectedMonth: '2026-12', collectedAmount: '1450.00', collectedCustomers: 6, dueNext30Amount: '620.00', dueNext30Customers: 3, over90Amount: '90.00', over90Customers: 1, customerCount: 9, customersWithBalance: 3, customersOverdue: 2, atRiskCount: 1, totalOutstanding: '2310.50', totalOverdue: '410.00' },
  items: [receivable(0, 'LATE', '1250.00', '320.00'), receivable(1, 'WATCH', '860.50', '90.00'), receivable(2, 'CURRENT', '200.00', '0.00')], pagination: { page: 1, limit: 25, totalPages: 3, total: 61 } };
const deposit = (i: number, extra?: object) => ({ id: 'p' + i, branchId: people[i][2], debtId: 'd' + i, customer: customer(i), itemName: ['Air conditioner 18000 BTU', 'غسالة ١٠ كيلو', 'Water heater'][i], fullAmount: '400.00', amountPaid: '150.00', adminDebt: '-150.00', remainingToCollect: '250.00', dueDate: '2027-01-15', isFullyPaid: false, status: 'PENDING', notes: null, deliveredAt: null, deliveryNotes: null, deliveredBy: null, remainderDebtId: null, remainderInstallmentPlanId: null, createdBy: user, payments: [], paymentCount: 1, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...extra });
const prepaid = { items: [deposit(0), deposit(1), deposit(2)], summary: { totalAdminDebt: '-450.00', totalFullAmount: '1200.00', totalRemainingToCollect: '750.00', pendingCount: 3, deliveredCount: 1, cancelledCount: 0, customerCount: 3, basis: 'all' }, pagination: { page: 1, pageSize: 25, total: 3, totalPages: 1 } };
const debt = { id: 'debt-1', kind: 'STANDARD', description: 'Television 55 inch', originalAmount: '600.00', totalPaid: '200.00', remainingBalance: '400.00', adminDebt: '0.00', dueDate: '2026-12-10', status: 'PARTIALLY_PAID', calculatedStatus: 'OVERDUE', storedStatus: 'PARTIALLY_PAID', notes: null, createdAt: '2026-07-24T09:00:00.000Z', updatedAt: '2026-07-24T09:00:00.000Z', createdBy: user, cancellation: null };
const plan = { id: 'plan-1', description: 'ثلاجة كبيرة', totalAmount: '600.00', totalPaid: '150.00', remainingBalance: '450.00', startDate: '2026-08-01', installmentCount: 6, frequency: 'MONTHLY', completedInstallmentCount: 1, overdueInstallmentCount: 1, nextDueDate: '2026-12-01', status: 'OVERDUE', calculatedStatus: 'OVERDUE', storedStatus: 'ACTIVE', notes: null, createdAt: '2026-07-24T09:00:00.000Z', updatedAt: '2026-07-24T09:00:00.000Z', createdBy: user, cancellation: null, scheduleSummary: { totalInstallments: 6, completedInstallments: 1, remainingInstallments: 5, nextInstallment: null } };
const payment = { id: 'pay-1', totalAmount: '150.00', currency: 'USD', paymentDate: '2026-11-15', paymentMethod: 'CASH', reference: 'R-102', notes: null, idempotencyKey: null, createdAt: '2026-11-15T10:00:00.000Z', createdBy: user, voidedAt: null, voidReason: null, voidedBy: null, allocations: [{ id: 'a1', targetType: 'DEBT', debtId: 'debt-1', installmentId: null, planId: null, description: 'Television 55 inch', amount: '150.00', createdAt: '2026-11-15T10:00:00.000Z' }] };
const summary = (i: number) => ({ businessDate: day, customer: customer(i), summary: { totalOutstanding: '850.00', singleDebtOutstanding: '400.00', installmentPlanOutstanding: '450.00', totalPrepaidAdminDebt: '-150.00', totalPaid: '350.00', totalObligated: '1200.00', overdueAmount: '500.00', activeDebtCount: 1, activePrepaidCount: 1, activePlanCount: 1, overdueDebtCount: 1, overdueInstallmentCount: 1, nextDueDate: '2027-01-01', nextDueAmount: '100.00', lastPaymentDate: '2026-11-15', daysSinceLastPayment: 38 }, debts: [debt], installmentPlans: [plan], overdueItems: [{ type: 'DEBT', obligationId: 'debt-1', planId: null, description: 'Television 55 inch', dueDate: '2026-12-10', originalDueAmount: '400.00', paidAmount: '0.00', remainingAmount: '400.00', daysOverdue: 13, calculatedStatus: 'OVERDUE' }], nextDue: null, recentPayments: [payment] });
const collections = { overdueAmount: '320.00', nextDueAmount: '120.00', outstanding: '1250.00', followUpLabel: 'CONTACT_TODAY', promiseScore: null, followUps: [{ id: 'f1', outcome: 'NO_ANSWER', channel: 'CALL', businessDate: '2026-12-20', note: null, voidedAt: null }], promises: [{ id: 'pr1', followUpId: 'x', promisedAmount: '100.00', promisedDate: '2026-12-30', status: 'OPEN', paidTowardAmount: '0.00' }] };
const schedule = [1, 2, 3].map((n) => ({
  id: 's' + n, installmentNumber: n, dueDate: `2026-1${n - 1}-01`, amountDue: '100.00',
  totalPaid: n === 1 ? '100.00' : n === 2 ? '50.00' : '0.00', remainingAmount: n === 1 ? '0.00' : n === 2 ? '50.00' : '100.00',
  status: n === 1 ? 'PAID' : 'OVERDUE', storedStatus: n === 1 ? 'PAID' : 'PENDING', paidDate: n === 1 ? '2026-10-01' : null,
}));
const planDetail = { ...plan, customer: customer(0), schedule, payments: [payment] };

const answer = (url: string) => {
  if (url.includes('collections')) return collections;
  if (url.includes('financial-summary')) return summary(0);
  if (url.startsWith('/receivables')) return receivables;
  if (url.startsWith('/prepaid')) return prepaid;
  if (url.startsWith('/installment-plans')) return planDetail;
  throw new Error('not needed here: ' + url);
};

let view: ReturnType<typeof mount>;
beforeEach(() => {
  sessionStorage.clear();
  view = mount();
  api.get.mockImplementation(async (url: string) => ({ data: { success: true, data: answer(url) } }));
});
afterEach(async () => { await view.unmount(); document.body.innerHTML = ''; vi.clearAllMocks(); });

// Every distinct amount and date on screen, whatever the layout around it.
const figures = () => {
  const text = Array.from(document.body.querySelectorAll('*'))
    .flatMap((element) => Array.from(element.childNodes).filter((node) => node.nodeType === 3).map((node) => node.textContent ?? ''))
    .join(' | ');
  const found = text.match(/-?\$[\d,]+(?:\.\d+)?|\d[\d,]*\.\d{2}|\b\d{2}\/\d{2}\/\d{4}\b|\b20\d{2}-\d{2}-\d{2}\b|\b\d{1,2} [A-Z][a-z]{2} 20\d{2}\b/g) ?? [];
  return [...new Set(found)].sort().join('  ');
};
const show = async (node: React.ReactNode, ready: string) => {
  await view.render(<MemoryRouter>{node}</MemoryRouter>, branchScope('all'));
  await waitFor(() => expect(document.body.textContent).toContain(ready));
  await settle(20);
};

describe('the figures on the money screens', () => {
  it('receivables', async () => {
    await show(<AccountsReceivablePage />, 'Rami Haddad');
    expect(figures()).toMatchInlineSnapshot(`"$1,250.00  $1,450.00  $2,310.50  $200.00  $320.00  $620.00  $860.50  $90.00  0.00  30/11/2026"`);
  });

  it('deposits', async () => {
    await show(<PrepaidPurchasesPage />, 'Rami Haddad');
    expect(figures()).toMatchInlineSnapshot(`"$150.00  $250.00  $400.00  $750.00  -$150.00  -$450.00  01/12/2026"`);
  });

  const openSection = async (section: string) => {
    await show(<CustomerFinancialProfile customerId="c1" />, 'Customer account');
    const tab = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find((element) => element.textContent === section);
    await act(async () => tab!.click());
    await settle(20);
    return figures();
  };

  it('customer account: Overview', async () => {
    expect(await openSection('Overview')).toMatchInlineSnapshot(`"$1,200.00  $100.00  $150.00  $350.00  $400.00  $450.00  $500.00  $850.00  01/01/2027  10/12/2026  15 Nov 2026  15/11/2026"`);
  });

  it('customer account: Invoices', async () => {
    expect(await openSection('Invoices')).toMatchInlineSnapshot(`"$1,200.00  $100.00  $150.00  $200.00  $350.00  $400.00  $450.00  $500.00  $600.00  $850.00  01/01/2027  10/12/2026  15/11/2026  24 Jul 2026"`);
  });

  it('customer account: Payment plans', async () => {
    expect(await openSection('Payment plans')).toMatchInlineSnapshot(`"$1,200.00  $100.00  $150.00  $350.00  $400.00  $450.00  $500.00  $600.00  $850.00  01/01/2027  01/08/2026  01/12/2026  15/11/2026  24 Jul 2026"`);
  });

  it('customer account: Overdue', async () => {
    expect(await openSection('Overdue')).toMatchInlineSnapshot(`"$1,200.00  $100.00  $150.00  $350.00  $400.00  $450.00  $500.00  $850.00  01/01/2027  10/12/2026  15/11/2026"`);
  });

  it('customer account: Payments', async () => {
    expect(await openSection('Payments')).toMatchInlineSnapshot(`"$1,200.00  $100.00  $150.00  $350.00  $400.00  $450.00  $500.00  $850.00  01/01/2027  15 Nov 2026  15/11/2026"`);
  });

  it('payment schedule', async () => {
    await show(<InstallmentPlanDetails planId="plan-1" />, '100.00');
    expect(figures()).toMatchInlineSnapshot(`"$0.00  $100.00  $150.00  $450.00  $50.00  $600.00  01/08/2026  01/10/2026  01/11/2026  01/12/2026  15 Nov 2026  15/11/2026  24 Jul 2026"`);
  });

  it('follow-up promises', async () => {
    await show(<FollowUpSection customer={customer(0)} />, '100.00');
    expect(figures()).toMatchInlineSnapshot(`"$0.00  $100.00  20/12/2026  30/12/2026"`);
  });
});
