// @vitest-environment jsdom
import { AxiosError } from 'axios';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth, toastMock } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
  toastMock: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('react-hot-toast', () => ({ default: toastMock }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));

import { GuardedModal } from '../../../components/ui/GuardedModal';
import { branchScope, click, dialog, findButton, mount, press, settle, type, waitFor } from '../../customers/test-dom';
import { GlobalAddObligationDialog } from './GlobalAddObligationDialog';
import { GlobalReceivePaymentDialog } from './GlobalReceivePaymentDialog';

const customer = { id: 'c1', name: 'Rami Haddad', phone: '03123456', branchId: 'b2', address: null, notes: null, isActive: true };
const debt = { id: 'd1', kind: 'STANDARD', description: 'Fridge on credit', currency: 'LBP', originalAmount: '900000.00', totalPaid: '0.00', remainingBalance: '900000.00', dueDate: '2026-12-01', status: 'UNPAID', calculatedStatus: 'UNPAID' };
const data = { fail: {} as Record<string, boolean> };
function get(url: string) {
  if (data.fail[url]) return Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK'));
  if (url === '/customers') return Promise.resolve({ data: { success: true, data: [customer], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } } });
  if (url === '/customers/c1/financial-summary') return Promise.resolve({ data: { data: { customer, summary: {}, debts: [debt], installmentPlans: [], overdueItems: [], nextDue: null, recentPayments: [] } } });
  return Promise.resolve({ data: { success: true, data: [] } });
}

let view: ReturnType<typeof mount>;
const text = () => document.body.textContent ?? '';
const render = async (node: React.ReactNode, initial = false) => {
  const onClose = vi.fn();
  await view.render(
    <MemoryRouter>
      <GuardedModal isOpen onClose={onClose} title="Money">{initial ? <GlobalReceivePaymentDialog initialCustomer={customer} onSuccess={() => undefined} /> : node}</GuardedModal>
    </MemoryRouter>,
    branchScope('all'),
  );
  await settle(50);
  return onClose;
};
const pickCustomer = async () => {
  await waitFor(() => expect(text()).toContain('Rami Haddad'));
  const row = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes('Rami Haddad'))!;
  await act(async () => row.click());
  await settle(50);
};

beforeEach(() => {
  data.fail = {};
  api.get.mockReset().mockImplementation(get);
  api.post.mockReset().mockResolvedValue({ data: { success: true, data: customer } });
  view = mount();
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

describe('receive payment', () => {
  it('lists what is owed in pounds as pounds, naming the branch', async () => {
    await render(<GlobalReceivePaymentDialog onSuccess={() => undefined} />);
    await pickCustomer();
    expect(text()).toContain('LBP');
    expect(text()).not.toContain('$900,000');
    expect(text()).toContain('فرع صور');
  });

  it('leaves the branch line to the page that already knows the customer', async () => {
    await render(null, true);
    await waitFor(() => expect(text()).toContain('Fridge on credit'));
    expect(text()).not.toContain('فرع صور');
  });

  it('keeps the list when a refresh of it fails', async () => {
    await render(null, true);
    await waitFor(() => expect(text()).toContain('Fridge on credit'));
    data.fail['/customers/c1/financial-summary'] = true;
    await act(async () => { await view.client.invalidateQueries(); });
    await settle(20);
    expect(text()).toContain('Fridge on credit');
    expect(text()).toContain('Could not refresh');
  });

  it('asks before closing once a customer was picked', async () => {
    const onClose = await render(<GlobalReceivePaymentDialog onSuccess={() => undefined} />);
    await pickCustomer();
    await press('Escape');
    await settle(20);
    expect(dialog('Discard what you entered?')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('add obligation', () => {
  it('does not throw away a typed debt on Change customer without asking', async () => {
    await render(<GlobalAddObligationDialog onSuccess={() => undefined} />);
    await pickCustomer();
    expect(text()).toContain('فرع صور');
    await act(async () => document.querySelector<HTMLElement>('[role="radiogroup"] button')!.click());
    await settle(20);
    await type(document.querySelector('[role="dialog"] form input, [role="dialog"] form textarea'), '7');
    await click('Change customer');
    await settle(20);
    expect(dialog('Discard what you entered?')).toBeTruthy();
  });

  it('creates a quick customer once on a double click', async () => {
    await render(<GlobalAddObligationDialog onSuccess={() => undefined} />);
    await click('Quick create');
    const [name, phone] = Array.from(document.querySelectorAll<HTMLInputElement>('[role="dialog"] input:not([type="search"])'));
    await type(name!, 'Nour');
    await type(phone!, '70111222');
    const create = findButton('Create')!;
    await act(async () => { create.click(); create.click(); });
    await settle(30);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('does not say nobody matches when the search never arrived', async () => {
    data.fail['/customers'] = true;
    await render(<GlobalAddObligationDialog onSuccess={() => undefined} />);
    await waitFor(() => expect(text()).toContain('Customers could not be loaded'));
    expect(text()).not.toContain('No matching customers');
  });
});
