// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));

import { TodayBanner } from '../dashboard/components/layout/TodayBanner';
import { SalesOrderDetailsPage } from '../../pages/sales-orders/SalesOrderDetailsPage';
import { SalesOrdersPage } from '../../pages/sales-orders/SalesOrdersPage';
import { getRecordBranch } from '../branches/scope/branch-scope-store';
import { branchScope, click, dialog, findButton, mount, press, settle, type, waitFor } from '../customers/test-dom';
import { CustomerSalesOrdersSection } from './components/CustomerSalesOrdersSection';
import { testOrder } from './sales-order.test-fixture';
import type { SalesOrder } from './types/sales-orders.types';
import { todayString } from './utils/sales-order-dates';

let view: ReturnType<typeof mount>;
let order: SalesOrder;
let where = '';
let how = '';
const noAnswer = { isAxiosError: true, message: 'Network Error' };
const refused = (status: number, message: string) => ({ isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data: { error: { message } } } });
const preview = { orderNumber: 'SO-2026-0007', canCancel: true, suggestReturn: false, decisionRequired: false, blockers: [], activeCounterReceipts: 0, stockToRestore: [], linkedFinancial: null };
const listed = () => ({ data: { data: [order], meta: { pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 } } } });
const summary = { periodSales: '310.00', periodOrders: 1, pendingDelivery: 1, unpaidOrders: 1, partialPayments: 0 };

const get = async (url: string) => {
  if (url === '/sales-orders') return listed();
  if (url === '/sales-orders/summary') return { data: { data: summary } };
  if (url.endsWith('/audit')) return { data: { data: [] } };
  if (url.endsWith('/cancel-preview')) return { data: { data: preview } };
  return { data: { data: order } };
};

function Where() {
  const location = useLocation();
  const type = useNavigationType();
  useEffect(() => { where = location.pathname + location.search; how = type; });
  return null;
}

beforeEach(() => {
  order = testOrder;
  view = mount();
  api.get.mockImplementation(get);
  api.post.mockImplementation(async () => ({ data: { data: order } }));
  api.patch.mockImplementation(async () => ({ data: { data: order } }));
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

const text = () => document.body.textContent ?? '';
const openOrder = async (scope = branchScope('b2')) => {
  await view.render(<MemoryRouter initialEntries={['/sales-orders/o1']}><Routes><Route path="/sales-orders/:id" element={<SalesOrderDetailsPage />} /></Routes></MemoryRouter>, scope);
  await waitFor(() => expect(text()).toContain('SO-2026-0007'));
};
const openList = async (entry = '/sales-orders?mode=all', scope = branchScope('b2'), shell: (node: React.ReactNode) => React.ReactNode = (node) => node) => {
  await view.render(shell(<MemoryRouter initialEntries={[entry]}><Where /><SalesOrdersPage /></MemoryRouter>), scope);
  await waitFor(() => expect(text()).toContain('SO-2026-0007'));
};
const clickTwice = (label: string, within: ParentNode = document) => act(async () => {
  const button = findButton(label, within)!;
  expect(button, label).toBeDefined();
  button.click();
  button.click();
});
const tick = () => act(async () => { document.querySelector<HTMLInputElement>('[aria-label="Select Fridge"]')!.click(); });

describe("one customer's orders", () => {
  it('shows LBP totals in LBP and links to that customer only', async () => {
    order = { ...testOrder, currency: 'LBP', totalAmount: '4500000' };
    api.get.mockImplementation(async () => ({ data: { data: [order], meta: { pagination: { page: 1, pageSize: 5, totalItems: 6, totalPages: 2 } } } }));
    await view.render(<MemoryRouter><CustomerSalesOrdersSection customerId="c1" /></MemoryRouter>, branchScope('b2'));
    await waitFor(() => expect(text()).toContain('4,500,000'));
    expect(text()).not.toContain('$');
    expect(findButton('View all sales orders')?.getAttribute('href')).toBe('/sales-orders?mode=all&customerId=c1');
  });

  it('asks for that customer only, says so, and Clear shows everyone again', async () => {
    await openList('/sales-orders?mode=all&customerId=c1');
    const asked = () => api.get.mock.calls.filter(([url]) => url === '/sales-orders').at(-1)![1].params;
    expect(asked().customerId).toBe('c1');
    expect(text()).toContain("Showing one customer's orders");
    expect(text()).not.toContain('Partial');
    await click('Clear / مسح');
    await settle(20);
    expect(where).toBe('/sales-orders?mode=all');
    expect(asked().customerId).toBeUndefined();
    expect(text()).not.toContain("Showing one customer's orders");
  });
});

describe('the dashboard New sale button', () => {
  it('opens the New sale page', async () => {
    await view.render(<MemoryRouter><TodayBanner /></MemoryRouter>);
    expect(Array.from(document.querySelectorAll('a')).map((link) => link.getAttribute('href'))).toContain('/sales-orders/new');
  });
});

describe('typed work in an order dialog', () => {
  it.each([
    ['Create Debt', 'Debt / إجراء إداري', 'input[type="date"]', '2027-01-30'],
    ['Adjust payment', 'Payment / إجراء إداري', 'textarea', 'customer paid more'],
  ])('asks before Escape or Cancel drops what was typed: %s', async (button, title, selector, value) => {
    await openOrder();
    await click(button);
    await settle();
    await press('Escape');
    await waitFor(() => expect(dialog(title)).toBeUndefined());

    await click(button);
    await settle();
    await type(dialog(title)!.querySelector(selector), value);
    await press('Escape');
    await settle(20);
    expect(dialog(title)).toBeDefined();
    expect(dialog('Discard what you entered?')).toBeDefined();
    await click('Cancel', dialog('Discard what you entered?')!);
    await click('Cancel', dialog(title)!);
    await settle(20);
    expect(dialog('Discard what you entered?')).toBeDefined();
  });

  it('asks before dropping a typed stock note', async () => {
    await openOrder();
    await tick();
    await click('Deduct Stock / إخراج من المخزون');
    await settle();
    await type(dialog('Deduct Stock / إخراج من المخزون')!.querySelector('textarea'), 'from the back room');
    await press('Escape');
    await settle(20);
    expect(dialog('Discard what you entered?')).toBeDefined();
  });

  it('cannot be closed while it is saving', async () => {
    api.post.mockImplementation(() => new Promise(() => {}));
    await openOrder();
    await click('Create Debt');
    await settle();
    await type(dialog('Debt / إجراء إداري')!.querySelector('input[type="date"]'), '2027-01-30');
    await click('Confirm', dialog('Debt / إجراء إداري')!);
    await press('Escape');
    await click('Cancel', dialog('Debt / إجراء إداري')!);
    await settle(20);
    expect(dialog('Debt / إجراء إداري')).toBeDefined();
    expect(dialog('Discard what you entered?')).toBeUndefined();
  });
});

describe('a double click sends once', () => {
  // Braces: a function returned from beforeEach would be run as its teardown.
  beforeEach(() => { api.post.mockImplementation(() => new Promise(() => {})); });

  it.each([
    ['Create Debt', 'Debt / إجراء إداري'],
    ['Create Plan', 'Installment / إجراء إداري'],
    ['Adjust payment', 'Payment / إجراء إداري'],
  ])('%s', async (button, title) => {
    await openOrder();
    await click(button);
    await settle();
    await clickTwice('Confirm', dialog(title)!);
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('Advance status', async () => {
    await openOrder();
    await clickTwice('Advance status');
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('Deduct stock', async () => {
    await openOrder();
    await tick();
    await click('Deduct Stock / إخراج من المخزون');
    await settle();
    await clickTwice('Confirm', dialog('Deduct Stock / إخراج من المخزون')!);
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('Cancel sale', async () => {
    await openOrder();
    await click('Cancel sale / إلغاء');
    await settle(20);
    await clickTwice('Cancel sale', dialog('Cancel sale / إلغاء البيع')!);
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});

describe('a save that fails', () => {
  const advance = async () => { await openOrder(); await click('Advance status'); await settle(20); };

  it('shows the message the server sent', async () => {
    api.post.mockRejectedValue(refused(400, 'This order has no delivery date.'));
    await advance();
    expect(text()).toContain('This order has no delivery date.');
  });

  it('does not claim nothing was saved when no answer came back', async () => {
    api.post.mockRejectedValue(noAnswer);
    await advance();
    expect(text()).toContain('may have been saved');
    expect(text()).toContain('Check the order');
  });
  it('says a changed payment retry was already recorded, not the key error', async () => {
    api.post.mockRejectedValue({ isAxiosError: true, message: 'x', response: { status: 409, data: { error: { code: 'PAYMENT_IDEMPOTENCY_CONFLICT', message: 'Idempotency key was already used for a different request' } } } });
    await openOrder();
    await click('Adjust payment');
    await settle();
    await click('Confirm', dialog('Payment / إجراء إداري')!);
    await settle(20);
    expect(text()).toContain('already recorded');
    expect(text()).not.toContain('Idempotency');
  });
});

describe('a refresh that fails', () => {
  const refetch = () => act(async () => { await view.client.refetchQueries(); });

  it('keeps the order and the open dialog on a dropped connection', async () => {
    await openOrder();
    await click('Create Debt');
    await settle();
    api.get.mockRejectedValue(noAnswer);
    await refetch();
    await settle(20);
    expect(text()).toContain('SO-2026-0007');
    expect(dialog('Debt / إجراء إداري')).toBeDefined();
    expect(text()).toContain('Could not refresh');
  });

  it('says the order is gone on 404', async () => {
    await openOrder();
    api.get.mockRejectedValue(refused(404, 'Sales order not found'));
    await refetch();
    await settle(20);
    expect(text()).toContain('Sales order not found');
    expect(text()).not.toContain('SO-2026-0007');
  });
});

describe('under All branches', () => {
  it("names the order's branch in its dialogs and writes to that branch", async () => {
    await openOrder(branchScope('all'));
    expect(getRecordBranch()).toBe('b2');
    await click('Create Debt');
    await settle();
    expect(dialog('Debt / إجراء إداري')!.textContent).toContain('فرع صور');
    await press('Escape');
    await waitFor(() => expect(dialog('Debt / إجراء إداري')).toBeUndefined());
    await tick();
    await click('Deduct Stock / إخراج من المخزون');
    await settle();
    expect(dialog('Deduct Stock / إخراج من المخزون')!.textContent).toContain('فرع صور');
  });
});

describe('the order list', () => {
  const search = () => document.querySelector<HTMLInputElement>('input[type="search"], input[aria-label="Search"]');
  const listCalls = () => api.get.mock.calls.filter(([url]) => url === '/sales-orders');

  it('waits for a pause before searching, and does not fill the history', async () => {
    await openList();
    const before = listCalls().length;
    await type(search(), 'r');
    await type(search(), 'ra');
    await type(search(), 'ram');
    expect(listCalls()).toHaveLength(before);
    await settle(450);
    expect(listCalls()).toHaveLength(before + 1);
    expect(where).toContain('search=ram');
    expect(how).toBe('REPLACE');
  });

  it('does not change the day while a menu, tab list or dialog has focus', async () => {
    await openList(`/sales-orders?mode=day&date=2026-12-20`);
    for (const role of ['menu', 'tablist', 'dialog', 'listbox']) {
      const holder = document.createElement('div');
      holder.setAttribute('role', role);
      const inside = document.createElement('button');
      holder.append(inside);
      document.body.append(holder);
      await act(async () => { inside.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
      holder.remove();
    }
    expect(where).toContain('date=2026-12-20');
  });

  it('steps the way the page reads', async () => {
    await openList(`/sales-orders?mode=day&date=2026-12-20`, branchScope('b2'), (node) => <div dir="rtl">{node}</div>);
    await press('ArrowRight');
    expect(where).toContain('date=2026-12-19');
    await press('ArrowLeft');
    expect(where).toContain('date=2026-12-20');
  });

  it('opens on today', async () => {
    await openList('/sales-orders');
    const calls = listCalls();
    expect(calls[calls.length - 1]![1].params).toMatchObject({ dateFrom: todayString(), dateTo: todayString() });
  });
});
