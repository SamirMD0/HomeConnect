// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), request: vi.fn() } }));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'ADMIN' } }) }));

import { getRecordBranch } from '../branches/scope/branch-scope-store';
import { branchScope, click, dialog, findButton, mount, settle, type, waitFor } from '../customers/test-dom';
import { depositRow, noActions } from './deposit-test-data';
import { DepositDialogs } from './DepositDialogs';
import type { DepositAction } from './DepositTable';
import type { DepositRow } from './deposits.types';

const box = (id: string, name: string, kind: string, currency: string, branchId: string, ownerUserId: string | null = null) =>
  ({ id, name, kind, currency, branchId, ownerUserId, isActive: true });
const boxes = [
  box('saida-cash', 'Saida cash', 'BRANCH_CASH', 'USD', 'b1'),
  box('tyre-cash', 'Tyre cash', 'BRANCH_CASH', 'USD', 'b2'), box('tyre-lbp', 'Tyre LBP', 'BRANCH_CASH', 'LBP', 'b2'),
  box('mine', 'My cash', 'CUSTODY', 'USD', 'b2', 'u1'), box('theirs', 'Someone else', 'CUSTODY', 'USD', 'b2', 'u2'),
  box('wallet', 'Cheque wallet', 'CHEQUE_WALLET', 'USD', 'b2'),
];
const oldPurchase = {
  id: 'p1', debtId: 'debt-p1', branchId: 'b2', customer: { id: 'c1', name: 'Rami Haddad', phone: '70123456' }, itemName: 'Oven', fullAmount: '400.00', amountPaid: '100.00',
  adminDebt: '-100.00', remainingToCollect: '300.00', dueDate: '2026-12-30', isFullyPaid: false, status: 'PENDING', notes: null, deliveredAt: null, deliveryNotes: null, deliveredBy: null,
  remainderDebtId: null, remainderInstallmentPlanId: null, createdBy: null, payments: [], paymentCount: 1, createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z',
};
let purchase: typeof oldPurchase | (Omit<typeof oldPurchase, 'deliveredAt'> & { deliveredAt: string });
let view: ReturnType<typeof mount>;
const onClose = vi.fn();

beforeEach(() => {
  view = mount();
  purchase = oldPurchase;
  api.get.mockImplementation(async (url: string) => {
    const answers: Record<string, unknown> = {
      '/treasury/boxes': boxes,
      '/treasury/deposits/invoices': [{ id: 'o1', number: 'SO-104', label: 'Fridge', currency: 'USD', balance: '500.00', status: 'CONFIRMED' }],
      '/treasury/customers/c1/advance-targets': [
        { kind: 'sale', id: 'o1', label: 'SO-104', currency: 'USD', remainingAmount: '500.00', salesOrderId: 'o1' },
        { kind: 'debt', id: 'debt-o1', label: 'Sale SO-104', currency: 'USD', remainingAmount: '500.00', salesOrderId: 'o1' },
        { kind: 'sale', id: 'o9', label: 'SO-090', currency: 'USD', remainingAmount: '50.00', salesOrderId: 'o9' },
        { kind: 'installment', id: 'i9', label: 'Plan SO-090 · 1', currency: 'USD', remainingAmount: '50.00', salesOrderId: 'o9' },
        { kind: 'debt', id: 'debt-old', label: 'Old debt', currency: 'LBP', remainingAmount: '895000', salesOrderId: null },
      ],
      '/treasury/customers/c1/advances': { advances: [{ id: 'd1', applications: [{ id: 'a1', amount: '50.00', currency: 'USD', businessDate: '2026-12-20', voidedAt: null }], refunds: [{ id: 'r1', amount: '30.00', businessDate: '2026-12-21', reason: 'x' }] }] },
      '/prepaid-purchases/p1': purchase,
    };
    return { data: { success: true, data: answers[url] } };
  });
  api.request.mockResolvedValue({ data: { data: {} } });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

const open = async (action: DepositAction, patch: Partial<DepositRow> = {}) => {
  const row = depositRow({ branchId: 'b2', can: { ...noActions, cancel: true }, ...patch });
  await view.render(<MemoryRouter><DepositDialogs open={{ action, row }} onClose={onClose} /></MemoryRouter>, branchScope('all'));
  await settle(20);
};
const shown = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const text = () => shown().textContent ?? '';
const select = (label: string) => Array.from(shown().querySelectorAll('label')).find((item) => item.textContent?.startsWith(label))?.querySelector('select') ?? null;
const options = (label: string) => Array.from(select(label)!.options).slice(1).map((option) => option.textContent);
const submit = async () => { await act(async () => shown().querySelector('form')!.requestSubmit()); await settle(10); };
const sent = () => api.request.mock.calls[0]![0] as { url: string; data: Record<string, unknown> };
const alertText = () => shown().querySelector('[role="alert"]')?.textContent ?? '';

it('refunds with only a box to choose', async () => {
  await open('cancel', { invoice: { orderId: 'o1', number: 'SO-104', label: 'Fridge', delivered: false }, can: { ...noActions, cancel: true, removeFromInvoice: true } });
  expect(dialog('Cancel and refund / إلغاء ورد المبلغ')).toBeDefined();
  for (const part of ['Rami Haddad', 'SO-104 · Fridge', '$200.00']) expect(text()).toContain(part);
  expect(shown().querySelectorAll('input, textarea')).toHaveLength(0);
  await type(select('Pay USD from'), 'tyre-cash');
  await submit();
  expect(sent()).toMatchObject({ url: '/treasury/deposits/d1/cancel', data: { boxId: 'tyre-cash', refund: '200.00', requestId: expect.any(String) } });
  expect(Object.keys(sent().data).sort()).toEqual(['boxId', 'refund', 'requestId']);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("offers only the boxes of the deposit's branch, never another person's custody", async () => {
  await open('cancel');
  await waitFor(() => expect(options('Pay USD from')).toEqual(['Tyre cash · USD', 'My cash · USD']));
  expect(getRecordBranch()).toBe('b2');
});

it('asks for a box for each currency of an old deposit', async () => {
  await open('cancel', { kind: 'OLD_PREPAID', id: 'p1', refund: { USD: '100.00', LBP: '895000' } });
  expect(text()).toContain('$100.00');
  expect(text()).toContain('895,000 LBP');
  await type(select('Pay USD from'), 'tyre-cash');
  const button = shown().querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(button.disabled).toBe(true);
  await type(select('Pay LBP from'), 'tyre-lbp');
  expect(button.disabled).toBe(false);
  await submit();
  expect(sent()).toMatchObject({ url: '/treasury/deposits/old/p1/cancel', data: { boxIds: { USD: 'tyre-cash', LBP: 'tyre-lbp' }, refund: { USD: '100.00', LBP: '895000' } } });
});

it('cancels an old deposit on which nothing was paid without a box', async () => {
  await open('cancel', { kind: 'OLD_PREPAID', id: 'p1', amount: '0.00', refund: {} });
  expect(text()).toContain('Nothing was paid, so no money moves.');
  expect(shown().querySelector('select')).toBeNull();
  await submit();
  expect(sent().data).toMatchObject({ boxIds: {} });
});

it('warns before refunding an imported deposit', async () => {
  await open('cancel', { imported: true });
  expect(text()).toContain('If the old system still shows this credit, the next import brings it back.');
});

it('asks whether the cash was already returned when the refund was never recorded', async () => {
  await open('cancel', { kind: 'OLD_PREPAID', id: 'p1', status: 'REFUND_NOT_RECORDED' });
  expect(dialog('Record the refund / تسجيل الرد')).toBeDefined();
  expect(text()).toContain('Record this only if the money was not already recorded as returned.');
});

it('shows the server message when the box is short, and keeps the request id for the next press', async () => {
  api.request.mockRejectedValueOnce({ response: { status: 409, data: { error: { message: 'The box does not hold enough cash / لا يوجد نقد كافٍ' } } } });
  await open('cancel');
  await type(select('Pay USD from'), 'tyre-cash');
  await submit();
  expect(alertText()).toContain('The box does not hold enough cash / لا يوجد نقد كافٍ');
  expect(onClose).not.toHaveBeenCalled();
  await submit();
  const ids = api.request.mock.calls.map(([config]) => config.data.requestId);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
});

it('does not list a sale and its own debt twice', async () => {
  await open('use');
  await waitFor(() => expect(select('Invoice or balance')).not.toBeNull());
  expect(options('Invoice or balance')).toEqual(['SO-104 · Fridge · $500.00 left', 'SO-090 · $50.00 left', 'Old debt · 895,000 LBP left']);
  expect(Array.from(select('Invoice or balance')!.querySelectorAll('optgroup')).map((group) => group.label))
    .toEqual(['Not delivered yet / لم تُسلّم بعد', 'Other open balances / أرصدة مفتوحة أخرى']);
});

it('uses the deposit on an undelivered invoice without an amount', async () => {
  await open('use');
  await waitFor(() => expect(select('Invoice or balance')).not.toBeNull());
  await type(select('Invoice or balance'), 'invoice:o1');
  expect(shown().querySelector('input')).toBeNull();
  await submit();
  expect(sent()).toMatchObject({ url: '/treasury/deposits/d1/use', data: { salesOrderId: 'o1', requestId: expect.any(String) } });
});

it('fills in the smaller amount for another balance, and leaves it empty across currencies', async () => {
  await open('use', { free: '80.00' });
  await waitFor(() => expect(select('Invoice or balance')).not.toBeNull());
  await type(select('Invoice or balance'), 'debt:debt-old');
  expect(shown().querySelector('input')!.value).toBe('');
  await type(select('Invoice or balance'), 'sale:o9');
  expect(shown().querySelector('input')!.value).toBe('50.00');
  await submit();
  expect(sent()).toMatchObject({ url: '/treasury/customers/c1/advances/d1/apply', data: { salesOrderId: 'o9', amount: '50.00', requestId: expect.any(String) } });
});

it('takes a deposit off its invoice after one confirmation', async () => {
  await open('remove', { free: '0.00', invoice: { orderId: 'o1', number: 'SO-104', label: 'Fridge', delivered: false } });
  expect(text()).toContain("The $200.00 goes back to the customer's account. No cash moves.");
  await submit();
  expect(sent()).toMatchObject({ url: '/treasury/deposits/d1/release', data: { salesOrderId: 'o1' } });
});

it('names only the part that is on the invoice', async () => {
  await open('remove', { invoice: { orderId: 'o1', number: 'SO-104', label: 'Fridge', delivered: false }, amount: '80.00', left: '80.00', free: '30.00' });
  expect(text()).toContain('The $50.00 goes back');
});

it('shows what happened to a deposit', async () => {
  await open('view');
  await waitFor(() => expect(text()).toContain('$50.00'));
  for (const part of ['Rami Haddad', 'No invoice yet', '$200.00', '20/12/2026', '$30.00', '21/12/2026']) expect(text()).toContain(part);
});

it('opens an old record with its own actions, but not the old cancel', async () => {
  await open('view', { kind: 'OLD_PREPAID', id: 'p1' });
  await waitFor(() => expect(text()).toContain('Oven'));
  expect(['Edit Purchase', 'Record Payment', 'Cancel Purchase', 'Revert Delivery'].map((label) => Boolean(findButton(label)))).toEqual([true, true, false, false]);
});

it('lets an admin undo the delivery of an old record from View', async () => {
  purchase = { ...oldPurchase, status: 'DELIVERED', deliveredAt: '2026-12-05' };
  await open('view', { kind: 'OLD_PREPAID', id: 'p1', status: 'USED' });
  await waitFor(() => expect(text()).toContain('Oven'));
  await click('Revert Delivery');
  await waitFor(() => expect(shown().querySelector('textarea')).not.toBeNull());
});

it('loads an old record before Mark delivered and Convert', async () => {
  await open('deliver', { kind: 'OLD_PREPAID', id: 'p1' });
  await waitFor(() => expect(shown().querySelector('form')).not.toBeNull());
  expect(text()).toContain('$300.00');
  await open('convert', { kind: 'OLD_PREPAID', id: 'p1' });
  await waitFor(() => expect(text()).toContain('One debt'));
});
