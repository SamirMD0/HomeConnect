// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), request: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));

import { DepositsPage } from '../../pages/DepositsPage';
import { getRecordBranch } from '../branches/scope/branch-scope-store';
import { depositPage, depositRow, noActions } from '../deposits/deposit-test-data';
import { ConvertPrepaidDialog } from '../prepaid/components/ConvertPrepaidDialog';
import type { PrepaidPurchase } from '../prepaid/types/prepaid.types';
import { LogResultDialog } from '../collections/FollowUp';
import { branchScope, click, dialog, findButton, mount, press, settle, type, waitFor } from '../customers/test-dom';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { CreateDebtForm } from './components/CreateDebtForm';
import { CreateInstallmentPlanForm } from './components/CreateInstallmentPlanForm';
import { CustomerFinancialProfile } from './components/CustomerFinancialProfile';

const item: PrepaidPurchase = {
  id: 'p1', branchId: 'b2', debtId: 'd1', customer: { id: 'c1', name: 'Rami', phone: '70123456' },
  itemName: 'Air conditioner', fullAmount: '400.00', amountPaid: '150.00', adminDebt: '-150.00', remainingToCollect: '250.00',
  dueDate: '2026-12-30', isFullyPaid: false, status: 'PENDING', notes: null, deliveredAt: null, deliveryNotes: null,
  deliveredBy: null, remainderDebtId: null, remainderInstallmentPlanId: null, createdBy: null, payments: [], paymentCount: 0,
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
};

const box = { id: 'tyre-cash', name: 'Tyre cash', kind: 'BRANCH_CASH', currency: 'USD', branchId: 'b2', ownerUserId: null, isActive: true };
const list = depositPage([depositRow({
  kind: 'OLD_PREPAID', id: 'p1', branchId: 'b2', customer: item.customer, amount: '150.00', left: '150.00', free: '0.00', refund: { USD: '150.00' },
  invoice: { orderId: null, number: null, label: 'Air conditioner', delivered: false }, can: { ...noActions, cancel: true },
})]);

let view: ReturnType<typeof mount>;
const submitTwice = () => act(async () => {
  const form = document.querySelector('form')!;
  form.requestSubmit();
  form.requestSubmit();
});

beforeEach(() => {
  view = mount();
  api.get.mockImplementation(async (url: string) => {
    if (url.includes('collections')) return { data: { data: { followUps: [], promises: [] } } };
    if (url === '/treasury/deposits') return { data: { data: list } };
    if (url === '/treasury/boxes') return { data: { data: [box] } };
    return { data: { data: item } };
  });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); vi.restoreAllMocks(); });

const openPage = async (scope = branchScope('all')) => {
  await view.render(<MemoryRouter><DepositsPage /></MemoryRouter>, scope);
  await waitFor(() => expect(document.body.textContent).toContain('Air conditioner'));
};
const rowAction = async (label: string) => {
  await click('Actions for the deposit of Rami', document.querySelector('table')!);
  await settle();
  await click(label);
  await settle(20);
};

describe('typed work in a money dialog', () => {
  it('asks before Escape throws it away, and closes at once when nothing was typed', async () => {
    await openPage();
    await rowAction('View');
    await click('Edit Purchase');
    await settle();
    expect(dialog('Edit Purchase / تعديل الشراء')).toBeDefined();
    await press('Escape');
    await waitFor(() => expect(dialog('Edit Purchase / تعديل الشراء')).toBeUndefined());

    await rowAction('View');
    await click('Edit Purchase');
    await settle();
    await type(document.querySelector('[role="dialog"] input'), 'Air conditioner 2');
    await press('Escape');
    await settle(20);
    expect(dialog('Edit Purchase / تعديل الشراء')).toBeDefined();
    expect(dialog('Discard what you entered?')).toBeDefined();
  });
});

describe('buttons inside a money dialog that would lose typed work', () => {
  const customer = { id: 'c1', name: 'Rami', phone: '70123456', address: null, notes: null, isActive: true };
  it.each([
    ['invoice', CreateDebtForm],
    ['payment plan', CreateInstallmentPlanForm],
  ])('Back asks before dropping a half-typed %s', async (_name, Form) => {
    const onBack = vi.fn();
    const onClose = vi.fn();
    await view.render(<GuardedModal isOpen onClose={onClose} title="New"><Form customer={customer} onBack={onBack} onSuccess={() => {}} /></GuardedModal>);
    await click('Back');
    expect(onBack).toHaveBeenCalledTimes(1);

    await type(document.querySelector('form input'), '12');
    await click('Back');
    expect(onBack).toHaveBeenCalledTimes(1);
    await click('Cancel', dialog('Discard what you entered?')!);
    expect(document.querySelector<HTMLInputElement>('form input')!.value).toBe('12');

    await click('Back');
    await click('Confirm', dialog('Discard what you entered?')!);
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Not contacted clears the pick but still protects a typed note', async () => {
    const onClose = vi.fn();
    await view.render(<LogResultDialog customer={{ id: 'c1', name: 'Rami', phone: '70123456', branchId: 'b2' }} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={onClose} />);
    const pick = (label: string) => act(async () => Array.from(document.querySelectorAll('button')).find((element) => element.firstElementChild?.textContent === label)!.click());
    await pick('Disputed');
    await pick('Not contacted');
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);

    await type(document.querySelector('details textarea, details input'), 'after the feast');
    await pick('Disputed');
    await pick('Not contacted');
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog('Discard what you entered?')).toBeDefined();
  });
});

describe('cancelling a deposit under All branches', () => {
  it("sends the write with the record's own branch", async () => {
    let sentBranch: string | null = 'not sent';
    api.request.mockImplementation(async () => { sentBranch = getRecordBranch(); return { data: { data: {} } }; });
    await openPage();
    await rowAction('Cancel and refund');
    const window = dialog('Cancel and refund / إلغاء ورد المبلغ')!;
    await type(window.querySelector('select'), 'tyre-cash');
    await act(async () => window.querySelector('form')!.requestSubmit());
    await waitFor(() => expect(api.request).toHaveBeenCalled());
    expect(sentBranch).toBe('b2');
  });
});

describe('a fast double click saves once', () => {
  it('when converting a deposit', async () => {
    api.post.mockReturnValue(new Promise(() => undefined));
    await view.render(<ConvertPrepaidDialog item={item} onSuccess={() => {}} />);
    await type(document.querySelector('input[type="date"]'), '2027-01-15');
    await submitTwice();
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('when logging a follow-up', async () => {
    api.post.mockReturnValue(new Promise(() => undefined));
    await view.render(<LogResultDialog customer={{ id: 'c1', name: 'Rami', phone: '70123456', branchId: 'b2' }} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={() => {}} />);
    const button = Array.from(document.querySelectorAll('button')).find((element) => element.firstElementChild?.textContent === 'No answer')!;
    await act(async () => { button.click(); button.click(); });
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(findButton('Close dialog')).toBeDefined();
  });
});

describe('a refresh lost to the connection', () => {
  it('keeps the deposits on screen', async () => {
    await openPage();
    api.get.mockRejectedValue(new Error('Network Error'));
    await act(async () => { await view.client.refetchQueries(); });
    await settle(20);
    expect(document.body.textContent).toContain('Air conditioner');
  });
});

describe('under All branches', () => {
  it('names the branch a deposit belongs to on its row and in its money dialog', async () => {
    await openPage();
    await rowAction('Cancel and refund');
    expect(dialog('Cancel and refund / إلغاء ورد المبلغ')!.textContent).toContain('فرع صور');
    expect(document.querySelector('article')!.textContent).toContain('فرع صور');
  });
});

describe('a customer account that fails to refresh', () => {
  const summary = {
    customer: { id: 'c1', name: 'Rami', phone: '70123456', address: null, notes: null, isActive: true },
    summary: {
      totalOutstanding: '850.00', singleDebtOutstanding: '850.00', installmentPlanOutstanding: '0.00', totalPrepaidAdminDebt: '0.00',
      totalPaid: '350.00', activeDebtCount: 1, activePrepaidCount: 0, activePlanCount: 0, overdueDebtCount: 0,
      overdueInstallmentCount: 0, nextDueDate: null, nextDueAmount: '0.00',
    },
    debts: [], installmentPlans: [], overdueItems: [], nextDue: null, recentPayments: [],
  };
  const openProfile = async () => {
    api.get.mockImplementation(async (url: string) => {
      if (url.endsWith('financial-summary')) return { data: { data: summary } };
      throw new Error('not needed here');
    });
    await view.render(<MemoryRouter><CustomerFinancialProfile customerId="c1" /></MemoryRouter>);
    await waitFor(() => expect(document.body.textContent).toContain('$850.00'));
  };
  const refreshFailsWith = async (failure: unknown) => {
    api.get.mockRejectedValue(failure);
    await act(async () => { await view.client.refetchQueries(); });
    await settle(20);
  };

  it('keeps the figures and the open form when the connection drops', async () => {
    await openProfile();
    await click('New invoice or plan');
    await refreshFailsWith(new Error('Network Error'));
    expect(document.body.textContent).toContain('$850.00');
    expect(document.body.textContent).toContain('Could not refresh');
    expect(dialog('New invoice or payment plan')).toBeDefined();
  });

  it('still says the record is gone when the server refuses it', async () => {
    await openProfile();
    await refreshFailsWith({ response: { status: 404 } });
    expect(document.body.textContent).toContain('Customer not found');
    expect(document.body.textContent).not.toContain('$850.00');
  });
});
