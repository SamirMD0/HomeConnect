// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), request: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../products/components/ProductPicker', async () => {
  const { testProducts } = await import('./new-sale-test-products');
  return {
    ProductPicker: ({ onSelect }: { onSelect: (product: unknown) => void }) =>
      <>{Object.values(testProducts).map((product) => <button type="button" key={product.id} onClick={() => onSelect(product)}>pick {product.name}</button>)}</>,
  };
});
vi.mock('../../customers/components/CustomerPicker', () => ({
  CustomerPicker: ({ onChange }: { onChange: (id: string) => void }) => <>
    <button type="button" onClick={() => onChange('c1')}>pick Rami</button>
    <button type="button" onClick={() => onChange('c2')}>pick Sara</button>
  </>,
}));

import { branchScope, mount, settle, waitFor } from '../../customers/test-dom';
import { depositPage, depositRow, noActions } from '../../deposits/deposit-test-data';
import type { DepositRow } from '../../deposits/deposits.types';
import { buttonWith, field, newSaleGet, openNewSale, press, ready } from './new-sale-test-page';

const rami = { id: 'c1', name: 'Rami', phone: '70123456' };
const usable = { ...noActions, useOnInvoice: true };
const USE = 'Use it / استعمله';
let view: ReturnType<typeof mount>;
let rows: DepositRow[];
let listFails: boolean;

beforeEach(() => {
  view = mount();
  listFails = false;
  rows = [depositRow({ customer: rami, amount: '100.00', left: '100.00', free: '100.00', can: usable })];
  api.get.mockImplementation(async (url: string, config?: { params?: { currency?: string; customerId?: string } }) => {
    if (url !== '/treasury/deposits') return newSaleGet(url, config);
    if (listFails) throw new Error('Network Error');
    return { data: { data: depositPage(rows.filter((row) => row.customer.id === config?.params?.customerId)) } };
  });
  api.post.mockImplementation(async () => ({ data: { data: { id: 'o1', orderNumber: 'SO-1' } } }));
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

/** A quick sale of the $300 fridge to Rami. */
const start = async () => {
  await openNewSale(view);
  await press('Quick sale');
  await press('Choose customer');
  await press('pick Rami');
  await press('pick Fridge');
  await settle(20);
};
const useButtons = () => Array.from(document.querySelectorAll('button')).filter((button) => button.textContent === USE);
const sent = async () => {
  await ready('Confirm sale');
  await press('Confirm sale');
  await settle(20);
  return api.post.mock.calls.at(-1)![1];
};

it('says what the customer has and uses it only when asked', async () => {
  await start();
  expect(document.body.textContent).toContain('Rami has a $100.00 deposit');
  expect(await sent()).not.toHaveProperty('deposits');
});

it('uses the deposit first and takes only the rest in cash', async () => {
  await start();
  await press(USE);
  expect(document.body.textContent).toContain('Deposit used-$100.00');
  expect(field('Amount in USD')!.value).toBe('200.00');
  expect(await sent()).toMatchObject({ customerId: 'c1', deposits: [{ advanceId: 'd1', amount: '100.00' }], payments: [{ amount: '200.00' }] });
});

it('takes the deposit off again', async () => {
  await start();
  await press(USE);
  await press('Remove / إزالة');
  expect(field('Amount in USD')!.value).toBe('300.00');
  expect(await sent()).not.toHaveProperty('deposits');
});

it('takes what is left of the deposit after the PC refused the sale, and still says why', async () => {
  await start();
  await press(USE);
  api.post.mockImplementationOnce(async () => {
    rows = [depositRow({ customer: rami, amount: '100.00', left: '60.00', free: '60.00', can: usable })];
    throw { response: { status: 400, data: { error: { code: 'DEPOSIT_CHANGED', message: 'A chosen deposit changed' } } } };
  });
  await sent();
  await waitFor(() => expect(field('Amount in USD')!.value).toBe('240.00'));
  expect(document.body.textContent).toContain('A chosen deposit changed');
  expect(await sent()).toMatchObject({ deposits: [{ advanceId: 'd1', amount: '60.00' }], payments: [{ amount: '240.00' }] });
});

it('shows no empty payment when the deposit pays it all', async () => {
  rows = [depositRow({ customer: rami, free: '500.00', left: '500.00', can: usable })];
  await start();
  await press(USE);
  expect(field('Amount in USD')).toBeNull();
  expect(await sent()).toMatchObject({ deposits: [{ advanceId: 'd1', amount: '300.00' }], payments: [] });
});

it.each([
  ['another customer is picked', () => press('pick Sara')],
  ['Cash is pressed', () => press('Cash')],
  ['the selling branch changes', () => openNewSale(view, branchScope('b2'))],
])('drops the deposit when %s', async (_name, change) => {
  await start();
  await press(USE);
  await change();
  await settle(20);
  expect(document.body.textContent).not.toContain('Deposit used');
  expect(document.body.textContent).not.toContain('Rami has a');
  expect(await sent()).not.toHaveProperty('deposits');
});

it('does not offer a deposit reserved for another invoice, or an old prepaid record', async () => {
  rows.push(
    depositRow({ id: 'd2', customer: rami, free: '0.00', invoice: { orderId: 'o9', number: 'SO-9', label: 'Fan', delivered: false } }),
    depositRow({ id: 'p1', customer: rami, kind: 'OLD_PREPAID', free: '0.00' }),
  );
  await start();
  expect(useButtons()).toHaveLength(1);
});

it('still lets the sale be made when deposits cannot be loaded', async () => {
  listFails = true;
  await start();
  await waitFor(() => expect(document.body.textContent).toContain('Deposits could not be loaded'));
  await ready('Confirm sale');
  expect(buttonWith('Confirm sale')!.disabled).toBe(false);
});

it('counts a pound deposit once the day rate arrives', async () => {
  rows = [depositRow({ customer: rami, currency: 'LBP', free: '8950000', left: '8950000', can: usable })];
  let arrive = () => {};
  const answer = api.get.getMockImplementation()!;
  api.get.mockImplementation(async (url: string, config?: unknown) => {
    if (url.endsWith('/new-sale/rate')) await new Promise<void>((resolve) => { arrive = resolve; });
    return answer(url, config);
  });
  await start();
  await press(USE);
  expect(document.body.textContent).toContain("Set today's exchange rate first.");
  arrive();
  await settle(20);
  expect(field('Amount in USD')!.value).toBe('200.00');
  expect(await sent()).toMatchObject({ deposits: [{ advanceId: 'd1', amount: '100.00' }] });
});

it('can still take off a deposit that someone else used meanwhile', async () => {
  await start();
  await press(USE);
  rows = [];
  await view.client.refetchQueries();
  await settle(20);
  await press('Remove / إزالة');
  expect(await sent()).not.toHaveProperty('deposits');
});
