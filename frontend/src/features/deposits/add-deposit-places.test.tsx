// @vitest-environment jsdom
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), request: vi.fn() },
  auth: { user: { id: 'u1', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../customers/components/CustomerPicker', () => ({
  CustomerPicker: ({ onSelect }: { onSelect: (customer: unknown) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 'c1', name: 'Rami Haddad', phone: '70123456', branchId: 'b2' })}>pick Rami</button>
  ),
}));

import { DepositsPage } from '../../pages/DepositsPage';
import { CustomerProfilePage } from '../../pages/customers/CustomerProfilePage';
import { getRecordBranch } from '../branches/scope/branch-scope-store';
import { AddFinancialObligationDialog } from '../customer-financial/components/AddFinancialObligationDialog';
import { CustomerFinancialProfile } from '../customer-financial/components/CustomerFinancialProfile';
import { branchScope, click, findButton, mount, settle, waitFor } from '../customers/test-dom';
import { GlobalReceivePaymentDialog } from '../financial-ledger/components/GlobalReceivePaymentDialog';
import { depositPage, depositRow } from './deposit-test-data';

const customer = { id: 'c1', name: 'Rami Haddad', phone: '70123456', address: null, notes: null, isActive: true, branchId: 'b2', createdAt: '2026-05-02T09:15:00.000Z', updatedAt: '2026-05-02T09:15:00.000Z' };
const summary = {
  customer, businessDate: '2026-12-24',
  summary: {
    totalOutstanding: '0.00', singleDebtOutstanding: '0.00', installmentPlanOutstanding: '0.00', totalPrepaidAdminDebt: '0.00', totalPaid: '0.00', totalObligated: '0.00', overdueAmount: '0.00',
    activeDebtCount: 0, activePrepaidCount: 0, activePlanCount: 0, overdueDebtCount: 0, overdueInstallmentCount: 0, nextDueDate: null, nextDueAmount: '0.00', lastPaymentDate: null, daysSinceLastPayment: null,
    storeCreditHeld: { USD: '45.00', LBP: '0' },
  },
  debts: [], installmentPlans: [], overdueItems: [], nextDue: null, recentPayments: [],
};
let view: ReturnType<typeof mount>;

beforeEach(() => {
  sessionStorage.clear();
  auth.user = { id: 'u1', role: 'ADMIN' };
  view = mount();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/treasury/deposits') return { data: { data: depositPage([depositRow()]) } };
    if (url.startsWith('/treasury/')) return { data: { data: [] } };
    if (url.endsWith('financial-summary')) return { data: { data: summary } };
    if (url === '/customers/c1') return { data: { data: customer } };
    throw new Error('not needed here: ' + url);
  });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

const profile = (scope = branchScope('b2')) => view.render(
  <MemoryRouter initialEntries={['/customers/c1']}><Routes><Route path="/customers/:id" element={<CustomerProfilePage />} /></Routes></MemoryRouter>, scope);
const depositsTab = async () => {
  await view.render(<MemoryRouter><CustomerFinancialProfile customerId="c1" branchId="b2" activeTab="prepaid" /></MemoryRouter>, branchScope('b2'));
  await waitFor(() => expect(view.host.textContent).toContain('Store credit from returns'));
};
const receivePayment = async (scope = branchScope('b2')) => {
  await view.render(<GlobalReceivePaymentDialog onSuccess={() => {}} />, scope);
  await click('pick Rami');
  await waitFor(() => expect(findButton('Take a deposit / قبض عربون')).toBeDefined());
};

const places: Record<string, () => Promise<void>> = {
  'the Deposits page': async () => {
    await view.render(<MemoryRouter><DepositsPage /></MemoryRouter>);
    await click('Add deposit');
    await click('pick Rami');
  },
  'the customer profile': async () => {
    await profile();
    await waitFor(() => expect(findButton('Add deposit')).toBeDefined());
    await click('Add deposit');
  },
  'the Deposits tab': async () => { await depositsTab(); await click('Add deposit'); },
  'Receive payment': async () => { await receivePayment(); await click('Take a deposit / قبض عربون'); },
};
it.each(Object.keys(places))('opens the same form from %s', async (place) => {
  await places[place]!();
  await settle(10);
  expect(findButton('Save deposit / حفظ العربون')).toBeDefined();
  expect(document.body.textContent).toContain('Rami Haddad');
});

it('lets an employee add a deposit from the profile', async () => {
  auth.user = { id: 'u2', role: 'EMPLOYEE' };
  await profile();
  await waitFor(() => expect(findButton('Add deposit')).toBeDefined());
  expect(findButton('Receive payment')).toBeUndefined();
});

it("saves to the customer's own branch when Receive payment is open under All branches", async () => {
  await receivePayment(branchScope('all'));
  await click('Take a deposit / قبض عربون');
  expect(getRecordBranch()).toBe('b2');
});

it("shows the customer's own deposits and their store credit on the Deposits tab", async () => {
  await depositsTab();
  expect(view.host.textContent).toContain('$45.00');
  const list = api.get.mock.calls.filter(([url]) => url === '/treasury/deposits').map(([, config]) => config.params);
  expect(list.at(-1)).toEqual({ status: 'ALL', customerId: 'c1', page: 1, pageSize: 25, search: undefined });
});

it('no longer creates a prepaid purchase', async () => {
  await view.render(<AddFinancialObligationDialog customer={customer} onSuccess={() => {}} />);
  expect(Array.from(view.host.querySelectorAll('[role="radio"] p:first-of-type')).map((item) => item.textContent)).toEqual(['Single debt', 'Installment Plan']);
});
