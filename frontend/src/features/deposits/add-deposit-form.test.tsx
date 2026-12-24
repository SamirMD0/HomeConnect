// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), request: vi.fn() },
  auth: { user: { id: 'u1', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../customers/components/CustomerPicker', () => ({
  CustomerPicker: ({ onSelect }: { onSelect: (customer: unknown) => void }) => <>
    <button type="button" onClick={() => onSelect({ id: 'c1', name: 'Rami Haddad', phone: '70123456' })}>pick Rami</button>
    <button type="button" onClick={() => onSelect({ id: 'c2', name: 'Maya Khoury', phone: '70999999' })}>pick Maya</button>
  </>,
}));

import { click, findButton, mount, settle, type, waitFor } from '../customers/test-dom';
import { AddDepositForm } from './AddDepositForm';

const SAVE = 'Save deposit / حفظ العربون';
const rami = { id: 'c1', name: 'Rami Haddad', phone: '70123456' };
let view: ReturnType<typeof mount>;
const onSuccess = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T09:00:00Z'));
  auth.user = { id: 'u1', role: 'ADMIN' };
  view = mount();
  api.get.mockImplementation(async (url: string, config?: { params?: { customerId?: string } }) => {
    if (url === '/treasury/deposits/invoices') {
      return { data: { data: config?.params?.customerId === 'c1' ? [{ id: 'o1', number: 'SO-104', label: 'Fridge', currency: 'USD', balance: '500.00', status: 'CONFIRMED' }] : [] } };
    }
    if (url === '/treasury/destinations') return { data: { data: [{ id: 'bank', name: 'Bank', kind: 'BANK', currency: 'USD', branchId: 'b1', ownerUserId: null }] } };
    return { data: { data: null } };
  });
  api.request.mockResolvedValue({ data: { data: { id: 'd1' } } });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); vi.useRealTimers(); });

const field = (label: string) => Array.from(document.querySelectorAll('label')).find((item) => item.textContent?.startsWith(label))
  ?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select, textarea') ?? null;
const save = async () => {
  await act(async () => view.host.querySelector('form')!.requestSubmit());
  await settle(10);
};
const open = async (customer?: typeof rami) => {
  await view.render(<AddDepositForm customer={customer} onSuccess={onSuccess} />);
  await settle(10);
};
const sent = (call = 0) => api.request.mock.calls[call]![0] as { url: string; data: Record<string, unknown> };
const invoicesLoaded = () => waitFor(() => expect(field('Invoice')?.textContent).toContain('SO-104'));
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? '';

it('saves a deposit with no invoice', async () => {
  await open(rami);
  expect(view.host.textContent).toContain('Rami Haddad');
  await type(field('Amount'), '100');
  await save();
  expect(sent()).toMatchObject({ url: '/treasury/customers/c1/advances', method: 'post' });
  expect(sent().data).toEqual({ amount: '100', currency: 'USD', paymentMethod: 'CASH', businessDate: '2026-12-24', requestId: expect.any(String) });
  expect(onSuccess).toHaveBeenCalledTimes(1);
});

it('sends the chosen invoice and says where the extra money goes', async () => {
  await open(rami);
  await invoicesLoaded();
  expect(Array.from(field('Invoice')!.querySelectorAll('option')).map((option) => option.textContent))
    .toEqual(['No invoice yet / لا فاتورة بعد', 'SO-104 · Fridge · $500.00 left']);
  await type(field('Amount'), '550');
  await type(field('Invoice'), 'o1');
  expect(view.host.textContent).toContain("The extra $50.00 stays on the customer's account.");
  await save();
  expect(sent().data.salesOrderId).toBe('o1');
});

it('says nothing about extra money in another currency', async () => {
  await open(rami);
  await invoicesLoaded();
  await type(field('Currency'), 'LBP');
  await type(field('Amount'), '895000');
  await type(field('Invoice'), 'o1');
  expect(view.host.textContent).not.toContain('The extra');
});

it.each([['ADMIN', false], ['ACCOUNTANT', true], ['EMPLOYEE', true]])('for %s the date is locked: %s', async (role, locked) => {
  auth.user = { id: 'u1', role };
  await open(rami);
  const date = field('Date') as HTMLInputElement;
  expect([date.readOnly, date.value]).toEqual([locked, '2026-12-24']);
});

it('sends the same request id when Save is pressed again after a lost connection', async () => {
  api.request.mockRejectedValueOnce(new Error('Network Error'));
  await open(rami);
  await type(field('Amount'), '100');
  await save();
  expect(alertText()).toContain('Check the connection');
  expect(onSuccess).not.toHaveBeenCalled();
  await save();
  expect(api.request).toHaveBeenCalledTimes(2);
  expect(sent(1).data.requestId).toBe(sent(0).data.requestId);
  expect(onSuccess).toHaveBeenCalledTimes(1);
});

it('sends one request for a double press', async () => {
  await open(rami);
  await type(field('Amount'), '100');
  await act(async () => { const form = view.host.querySelector('form')!; form.requestSubmit(); form.requestSubmit(); });
  await settle(10);
  expect(api.request).toHaveBeenCalledTimes(1);
});

it('says the deposit was already saved when the first try reached the server', async () => {
  api.request.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'IDEMPOTENCY_CONFLICT', message: 'This advance request was already used differently' } } } });
  await open(rami);
  await type(field('Amount'), '120');
  await save();
  expect(alertText()).toContain('This deposit was already saved from an earlier try. Check the deposits list. / حُفظ هذا العربون في محاولة سابقة. تحقق من قائمة العربون.');
});

it('asks for the customer first, and clears the invoice when the customer is changed', async () => {
  await open();
  expect(findButton(SAVE)).toBeUndefined();
  await click('pick Rami');
  await invoicesLoaded();
  await type(field('Amount'), '100');
  await type(field('Invoice'), 'o1');
  await click('Change customer / تغيير الزبون');
  await click('pick Maya');
  await settle(10);
  expect((field('Amount') as HTMLInputElement).value).toBe('100');
  await save();
  expect(sent().url).toBe('/treasury/customers/c2/advances');
  expect(sent().data.salesOrderId).toBeUndefined();
});

it('can still save when the invoices cannot be loaded', async () => {
  api.get.mockRejectedValue(new Error('Network Error'));
  await open(rami);
  expect(view.host.textContent).toContain('Invoices could not be loaded');
  await type(field('Amount'), '100');
  await save();
  expect(onSuccess).toHaveBeenCalledTimes(1);
});
