// @vitest-environment jsdom
import { AxiosError } from 'axios';
import { act } from 'react';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth, toastMock } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
  toastMock: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('../services/api', () => ({ api }));
vi.mock('react-hot-toast', () => ({ default: toastMock }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));

import { getRecordBranch } from '../features/branches/scope/branch-scope-store';
import { branchScope, click, dialog, findButton, mount, press, settle, type, waitFor } from '../features/customers/test-dom';
import { todayAsBusinessDate } from '../features/customer-financial/utils/business-date';
import { LedgerPage } from './LedgerPage';

const customer = { id: 'c1', name: 'Rami Haddad', phone: '03123456' };
const correction = { hasCorrections: false, correctionCount: 0, lastCorrectedAt: null };
const debt = (over: object = {}) => ({
  branchId: 'b2', type: 'DEBT', kind: 'STANDARD', id: 'd1', customer, description: 'Fridge on credit', currency: 'LBP',
  originalAmount: '900000.00', totalPaid: '0.00', remainingBalance: '900000.00', adminDebt: '900000.00', dueDate: '2026-12-01',
  status: 'UNPAID', displayStatus: 'UNPAID', storedStatus: 'UNPAID', notes: null, createdAt: '2026-11-30T22:30:00.000Z', updatedAt: '2026-11-30T22:30:00.000Z',
  cancellation: null, correction, ...over,
});
const payment = (over: object = {}) => ({
  branchId: 'b2', type: 'PAYMENT', id: 'pay1', customer, amount: '450000.00', currency: 'LBP', paymentDate: '2026-12-02', paymentMethod: 'CASH',
  status: 'COMPLETED', reference: 'R-9', notes: null, idempotencyKey: 'k', createdAt: '2026-12-02T08:00:00.000Z', voidedAt: null,
  allocations: [{ id: 'a1', targetType: 'DEBT', debtId: 'd1', installmentId: null, planId: null, description: 'Fridge on credit', amount: '450000.00', currency: 'LBP', createdAt: '2026-12-02T08:00:00.000Z' }],
  correction, ...over,
});
const summary = { basis: 'filtered', totalOutstanding: '0.00', totalPaid: '0.00', activeDebtCount: 0, activePlanCount: 0, activeCustomerCount: 0, overdueDebtCount: 0, overdueInstallmentCount: 0 };

const data = { items: [] as unknown[], fail: 0 };
const httpError = (status: number) => new AxiosError('failed', 'ERR', undefined, {}, { status, data: { error: { message: 'Server says no' } } } as never);
function get(url: string) {
  if (url === '/financial-ledger') {
    if (data.fail) return Promise.reject(httpError(data.fail));
    return Promise.resolve({ data: { data: { summary, items: data.items, pagination: { page: 1, limit: 25, total: data.items.length, totalPages: data.items.length ? 1 : 0 } } } });
  }
  if (url === '/treasury/destinations') return Promise.resolve({ data: { data: [{ id: 'bank1', branchId: 'b2', kind: 'BANK', name: 'Tyre bank' }] } });
  if (url === '/debts/d1') return Promise.resolve({ data: { data: { ...debt(), createdBy: { id: 'u1', name: 'Nour', username: 'nour' }, payments: [] } } });
  return Promise.resolve({ data: { data: [] } });
}

let view: ReturnType<typeof mount>;
const visit = async (url = '/ledger', scope: 'all' | 'b1' = 'all') => {
  view?.unmount();
  view = mount();
  api.get.mockClear();
  await view.render(<MemoryRouter initialEntries={[url]}><LedgerPage /><Link to="/ledger">Transactions</Link></MemoryRouter>, branchScope(scope));
  await settle(400);
};
const lastRequest = () => api.get.mock.calls.filter(([url]) => url === '/financial-ledger').at(-1)![1].params;
const text = () => document.body.textContent ?? '';
const openMenu = async () => {
  const trigger = document.querySelector<HTMLElement>('button[aria-haspopup="menu"]');
  expect(trigger, 'row menu').toBeTruthy();
  await act(async () => trigger!.click());
  await settle(10);
};
const menuLabels = () => Array.from(document.querySelectorAll('[role="menuitem"]')).map((element) => element.textContent?.trim());

beforeEach(() => {
  auth.user.role = 'ADMIN';
  data.items = [debt()];
  data.fail = 0;
  api.get.mockReset().mockImplementation(get);
  api.post.mockReset().mockResolvedValue({ data: { data: {} } });
  sessionStorage.clear();
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

describe('the ledger list', () => {
  it('asks for the same thing as before', async () => {
    await visit();
    expect(lastRequest()).toEqual({ type: 'ALL', includeCancelled: false, includeCompleted: false, correctedOnly: false, page: 1, limit: 25, sortBy: 'createdAt', sortOrder: 'desc' });
  });

  it('shows pounds as pounds, on obligations and on payments', async () => {
    data.items = [debt(), payment()];
    await visit();
    expect(text()).toContain('LBP');
    expect(text()).not.toContain('$900,000');
    expect(text()).not.toContain('$450,000');
  });

  it('keeps what is on screen when a refresh fails, and says so', async () => {
    await visit();
    data.fail = 500;
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['financial-ledger'] }); });
    await settle(20);
    expect(text()).toContain('Fridge on credit');
    expect(text()).toContain('Could not refresh');
  });

  it('lands on payments, plans and today from the links that point here', async () => {
    await visit('/ledger?view=payments');
    expect(lastRequest()).toMatchObject({ type: 'PAYMENT', page: 1 });
    await visit('/ledger?view=plans');
    expect(lastRequest()).toMatchObject({ type: 'INSTALLMENT_PLAN' });
    await visit('/ledger?view=payments&range=today');
    const today = todayAsBusinessDate();
    expect(lastRequest()).toMatchObject({ type: 'PAYMENT', paymentFrom: today, paymentTo: today });
    expect(text()).toContain(today);
  });

  it('forgets a linked filter on leaving, and keeps the one the user chose', async () => {
    await visit();
    await click('Debts / ديون');
    await visit('/ledger?view=payments&range=today');
    expect(lastRequest()).toMatchObject({ type: 'PAYMENT' });
    await visit();
    expect(lastRequest()).toMatchObject({ type: 'DEBT' });
    expect(lastRequest().paymentFrom).toBeUndefined();
  });

  it('shows everything when Transactions is clicked while a linked view is open', async () => {
    await visit('/ledger?view=payments&range=today');
    await act(async () => { document.querySelector<HTMLElement>('a[href="/ledger"]')!.click(); });
    await settle(400);
    expect(lastRequest()).toMatchObject({ type: 'ALL' });
    expect(lastRequest().paymentFrom).toBeUndefined();
  });

  it('lets the user change a linked view', async () => {
    await visit('/ledger?view=payments&range=today');
    await click('Clear dates');
    await settle(20);
    expect(lastRequest()).toMatchObject({ type: 'PAYMENT' });
    expect(lastRequest().paymentFrom).toBeUndefined();
  });

  it('keeps the chosen type and search after a visit to another page', async () => {
    await visit();
    await click('Debts / ديون');
    await type(document.querySelector('input[type="search"]'), 'Rami');
    await settle(400);
    await visit();
    expect(lastRequest()).toMatchObject({ type: 'DEBT', search: 'Rami' });
  });

  it('does not claim there are no records when completed ones are only hidden', async () => {
    data.items = [];
    await visit();
    expect(text()).not.toContain('No financial records yet');
    expect(text()).toContain('No open financial records');
  });

  it('offers editing and cancelling to the admin only', async () => {
    await visit();
    await openMenu();
    expect(menuLabels()).toEqual(expect.arrayContaining(['View details', 'Edit', 'Record payment', 'Cancel debt']));
    auth.user.role = 'EMPLOYEE';
    await visit();
    expect(findButton('Edit')).toBeUndefined();
    await openMenu();
    expect(menuLabels()).toEqual(['View details']);
    expect(findButton('Add Obligation / إضافة التزام مالي')).toBeUndefined();
  });

  it('links a payment to its receipt', async () => {
    data.items = [payment()];
    await visit();
    await openMenu();
    expect(document.querySelector('[role="menuitem"][href="/payments/pay1/receipt"]')).toBeTruthy();
  });
});

describe('the ledger dialogs', () => {
  const openPayment = async () => {
    await visit();
    await openMenu();
    await click('Record payment');
    await settle(20);
    return dialog('Record Debt Payment / تسجيل دفعة دين')!;
  };

  it('asks before throwing away what was typed', async () => {
    const box = await openPayment();
    await type(box.querySelector('input[name="amount"]'), '5');
    await press('Escape');
    await settle(20);
    expect(dialog('Discard what you entered?')).toBeTruthy();
    expect(box.querySelector<HTMLInputElement>('input[name="amount"]')!.value).toBe('5');
  });

  it("names the record's branch and sends the save to it", async () => {
    const box = await openPayment();
    expect(box.textContent).toContain('فرع صور');
    expect(getRecordBranch()).toBe('b2');
  });

  it('finds the cash box again when the dialog is reopened', async () => {
    await openPayment();
    for (let time = 0; time < 2; time += 1) {
      expect(dialog('Record Debt Payment / تسجيل دفعة دين')!.textContent).not.toContain('Select a branch to see the box');
      await press('Escape');
      await settle(40);
      await openMenu();
      await click('Record payment');
      await settle(40);
    }
  });

  it('never calls a lost payment failed, and retries it with the same key', async () => {
    api.post.mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'));
    const box = await openPayment();
    await type(box.querySelector('input[name="amount"]'), '5');
    const submit = () => act(async () => { box.querySelector('form')!.requestSubmit(); });
    await submit();
    await waitFor(() => expect(box.textContent).toContain('may have been saved'));
    await submit();
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post.mock.calls[1]![1].idempotencyKey).toBe(api.post.mock.calls[0]![1].idempotencyKey);
    expect(Object.keys(api.post.mock.calls[0]![1]).sort()).toEqual(['amount', 'idempotencyKey', 'notes', 'paymentDate', 'paymentMethod', 'reference']);
  });

  it('stops a debt being edited below what was already paid, and says why', async () => {
    data.items = [debt({ totalPaid: '500000.00', remainingBalance: '400000.00', status: 'PARTIALLY_PAID', displayStatus: 'PARTIALLY_PAID' })];
    await visit();
    await openMenu();
    await click('Edit');
    await settle(20);
    const box = dialog('Edit Debt / تعديل الدين')!;
    await type(box.querySelector('input[name="originalAmount"]'), '100');
    await act(async () => { box.querySelector('form')!.requestSubmit(); });
    await settle(30);
    expect(box.textContent).toContain('already paid');
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('voids a pound payment in pounds', async () => {
    data.items = [payment()];
    await visit();
    await openMenu();
    await click('Void payment');
    await settle(20);
    const box = dialog('Void Payment / إبطال الدفعة')!;
    expect(box.textContent).toContain('LBP');
    expect(box.textContent).not.toContain('$');
  });
});
