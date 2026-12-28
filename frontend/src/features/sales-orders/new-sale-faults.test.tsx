// @vitest-environment jsdom
import { act } from 'react';
import { Link } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../products/components/ProductPicker', async () => {
  const { testProducts } = await import('./new-sale/new-sale-test-products');
  return {
    ProductPicker: ({ onSelect }: { onSelect: (product: unknown) => void }) =>
      <>{Object.values(testProducts).map((product) => <button type="button" key={product.id} onClick={() => onSelect(product)}>pick {product.name}</button>)}</>,
  };
});
vi.mock('../customers/components/CustomerPicker', () => ({
  CustomerPicker: ({ onChange }: { onChange: (id: string) => void }) => <button type="button" onClick={() => onChange('c1')}>pick Rami</button>,
}));

import { PageJump } from '../../layouts/PageJump';
import { NotificationBell } from '../notifications/NotificationBell';
import { branchScope, click, dialog, mount, settle, type, waitFor } from '../customers/test-dom';
import { buttonWith, field, newSaleGet, openNewSale, press, ready } from './new-sale/new-sale-test-page';

let view: ReturnType<typeof mount>;
const saved = { data: { data: { id: 'o1', orderNumber: 'SO-1' } } };
const refused = (status: number, code: string, message: string) => ({ isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data: { error: { code, message } } } });
const noAnswer = { isAxiosError: true, message: 'Network Error' };

beforeEach(() => {
  view = mount();
  api.get.mockImplementation(async (url: string, config?: { params?: { currency?: string } }) => newSaleGet(url, config));
  api.post.mockImplementation(async () => saved);
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

const quickFan = async () => {
  await press('Quick sale');
  await press('pick Fan');
  await ready('Confirm sale');
};
const text = () => document.body.textContent ?? '';

describe('saving a new sale', () => {
  it('sends once when Confirm sale is double clicked', async () => {
    api.post.mockImplementation(() => new Promise(() => {}));
    await openNewSale(view);
    await quickFan();
    await act(async () => { const button = buttonWith('Confirm sale')!; button.click(); button.click(); });
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('adds one product when Add and sell is double clicked', async () => {
    api.post.mockImplementation(() => new Promise(() => {}));
    await openNewSale(view);
    await press('Quick sale');
    await press('New product');
    await type(field('New product name'), 'Kettle');
    await type(field('New product model'), 'K1');
    await act(async () => { const button = buttonWith('Add and sell')!; button.click(); button.click(); });
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('shows the message the server sent, and keeps the same sale key for the retry', async () => {
    api.post.mockRejectedValueOnce(refused(400, 'VALIDATION_ERROR', 'Not enough stock in Saida.'));
    await openNewSale(view);
    await quickFan();
    await press('Confirm sale');
    await waitFor(() => expect(text()).toContain('Not enough stock in Saida.'));
    await press('Confirm sale');
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post.mock.calls[1][1].idempotencyKey).toBe(api.post.mock.calls[0][1].idempotencyKey);
  });

  it('does not claim the sale was lost when no answer came back', async () => {
    api.post.mockRejectedValueOnce(noAnswer);
    await openNewSale(view);
    await quickFan();
    await press('Confirm sale');
    await waitFor(() => expect(text()).toContain('may have been saved'));
    expect(text()).toContain('Check the order list');
  });

  it('says the sale is already saved when the retry was changed', async () => {
    api.post.mockRejectedValueOnce(refused(409, 'PAYMENT_IDEMPOTENCY_CONFLICT', 'Idempotency key was already used for a different request'));
    await openNewSale(view);
    await quickFan();
    await press('Confirm sale');
    await waitFor(() => expect(text()).toContain('already saved'));
    expect(text()).not.toContain('Idempotency');
    expect(document.querySelector('a[href="/sales-orders"]')).not.toBeNull();
  });
});

describe('the shop day', () => {
  it('dates a sale with the day in Beirut, whatever the computer is set to', async () => {
    vi.stubEnv('TZ', 'Pacific/Honolulu');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T23:30:00Z'));
    await openNewSale(view);
    await quickFan();
    await press('Confirm sale');
    await settle(20);
    expect(api.post.mock.calls[0][1].orderDate).toBe('2027-01-01');
  });
});

describe('a page left open', () => {
  it('dates the sale with the day it is saved, not the day it was started', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-23T18:00:00Z'));
    await openNewSale(view);
    await press('Quick sale');
    vi.setSystemTime(new Date('2026-12-24T08:00:00Z'));
    await press('pick Fan');
    await ready('Confirm sale');
    await press('Confirm sale');
    await settle(20);
    expect(api.post.mock.calls[0][1].orderDate).toBe('2026-12-24');
  });
});

describe('adding a new product', () => {
  it('keeps a product picked while the new one is still saving', async () => {
    let answer: (value: unknown) => void = () => {};
    api.post.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await openNewSale(view);
    await press('Quick sale');
    await press('New product');
    await type(field('New product name'), 'Kettle');
    await type(field('New product model'), 'K1');
    await press('Add and sell');
    await press('pick Fan');
    await act(async () => answer({ data: { data: { id: 'p9', name: 'Kettle', sku: 'HC-9', model: 'K1', isActive: true, trackStock: false, price: '10.00', netPrice: '10.00', priceCurrency: 'USD' } } }));
    await waitFor(() => expect(field('New product name')).toBeNull());
    expect(document.querySelectorAll('[aria-label="Remove line"]')).toHaveLength(2);
    // The automatic cash payment covers both.
    expect((field('Amount in USD') as HTMLInputElement).value).toBe('110.00');
  });
});

describe('leaving a half-made sale', () => {
  const link = <Link to="/customers">Customers</Link>;

  it('asks before a link drops the lines, and stays on Cancel', async () => {
    await openNewSale(view, branchScope('b1'), link);
    await quickFan();
    await click('Customers');
    await settle(20);
    expect(dialog('Leave this sale?')).toBeDefined();
    expect(text()).not.toContain('left the sale');
    await click('Cancel', dialog('Leave this sale?')!);
    await settle(20);
    expect(text()).toContain('Fan');
    expect(text()).not.toContain('left the sale');
    await click('Customers');
    await click('Confirm', dialog('Leave this sale?')!);
    await settle(20);
    expect(text()).toContain('left the sale');
  });

  it('starts a fresh sale when New Sale is pressed and confirmed', async () => {
    await openNewSale(view, branchScope('b1'), <Link to="/sales-orders/new">New Sale</Link>);
    await quickFan();
    await click('New Sale');
    await click('Cancel', dialog('Leave this sale?')!);
    await settle(20);
    expect(buttonWith('Confirm sale')).toBeDefined();
    await click('New Sale');
    await click('Confirm', dialog('Leave this sale?')!);
    await settle(20);
    expect(buttonWith('Confirm sale')).toBeUndefined();
    // The new sale starts empty.
    await press('Quick sale');
    expect(document.querySelectorAll('[aria-label="Remove line"]')).toHaveLength(0);
  });

  it('asks before the page search leaves', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = () => {};
    await openNewSale(view, branchScope('b1'), <PageJump />);
    await quickFan();
    const jump = async () => {
      await click('Jump to a page');
      await settle(20);
      const item = Array.from(document.querySelectorAll<HTMLElement>('[cmdk-item]')).find((element) => element.textContent?.includes('Customers'));
      expect(item).toBeDefined();
      await act(async () => item!.click());
      await settle(20);
    };
    await jump();
    expect(text()).not.toContain('left the sale');
    await click('Cancel', dialog('Leave this sale?')!);
    await settle(20);
    expect(text()).toContain('Fan');
    await jump();
    await click('Confirm', dialog('Leave this sale?')!);
    await settle(20);
    expect(text()).toContain('left the sale');
    vi.unstubAllGlobals();
  });

  it('asks before a notification leaves, and keeps the branch on Cancel', async () => {
    const item = { id: 'n1', kind: 'PAYMENT_RECORDED', title: 'Payment received', body: 'Rami paid', createdAt: '2026-12-24T08:00:00Z', readAt: '2026-12-24T08:00:00Z', route: '/customers/c1', branchId: 'b2' };
    api.get.mockImplementation(async (url: string, config?: { params?: { currency?: string } }) => url.startsWith('/notifications')
      ? { data: { data: { items: [item], unread: 0, unreadCount: 0 } } } : newSaleGet(url, config));
    const select = vi.fn();
    await openNewSale(view, { ...branchScope('b1'), select }, <NotificationBell />);
    await quickFan();
    const open = async () => {
      await click('Notifications');
      await waitFor(() => expect(text()).toContain('Payment received'));
      await press('Payment received');
      await settle(20);
    };
    await open();
    expect(select).not.toHaveBeenCalled();
    await click('Cancel', dialog('Leave this sale?')!);
    await settle(20);
    expect(select).not.toHaveBeenCalled();
    expect(text()).not.toContain('left the sale');
    await open();
    await click('Confirm', dialog('Leave this sale?')!);
    await settle(20);
    expect(select).toHaveBeenCalledWith({ kind: 'branch', branchId: 'b2' });
    expect(text()).toContain('left the sale');
  });

  it('does not ask when nothing was added', async () => {
    await openNewSale(view, branchScope('b1'), link);
    await press('Quick sale');
    await click('Customers');
    await settle(20);
    expect(text()).toContain('left the sale');
  });

  it('re-chooses the stock place and the cash box when the selling branch changes', async () => {
    await openNewSale(view);
    await press('Named customer');
    await press('pick Rami');
    await press('pick Fridge');
    await press('USD');
    await settle(20);
    // Selling in Saida, the fridge comes from Tyre.
    expect((field('Stock comes from') as HTMLSelectElement).value).toBe('FROM_BRANCH:b2');
    api.get.mockImplementation(async (url: string, config?: { params?: { currency?: string } }) => url.endsWith('/boxes')
      ? { data: { data: [{ id: 'tyre-box', name: 'Tyre box', kind: 'CUSTODY', currency: config?.params?.currency, isDefault: true }] } }
      : newSaleGet(url, config));
    await openNewSale(view, branchScope('b2'));
    await settle(30);
    expect((field('Stock comes from') as HTMLSelectElement).value).toBe('HERE');
    expect((field('Box') as HTMLSelectElement).value).toBe('tyre-box');
    // What is sent, not only what the screen shows.
    await ready('Save invoice');
    await press('Save invoice');
    await settle(20);
    const [, sent] = api.post.mock.calls[0];
    expect(sent.items[0]).toMatchObject({ stockSource: 'HERE', stockBranchId: null });
    expect(sent.payments[0].boxId).toBe('tyre-box');
  });
});

describe('a price below the minimum', () => {
  const box = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const below = () => refused(400, 'BELOW_MINIMUM_PRICE', 'Confirm that you want to sell below the minimum price / أكّد');
  afterEach(() => { auth.user.role = 'ADMIN'; });

  it('offers an admin the box only after the server refuses, and sends the choice for those prices alone', async () => {
    api.post.mockRejectedValueOnce(below()).mockRejectedValueOnce(below());
    await openNewSale(view);
    await quickFan();
    expect(box()).toBeNull();
    await press('Confirm sale');
    await waitFor(() => expect(box()).not.toBeNull());
    expect(box()!.checked).toBe(false);
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('confirmBelowMinimumPrice');
    await act(async () => box()!.click());
    await press('pick Fan');
    expect(box()!.checked, 'another quantity keeps the same price').toBe(true);
    await press('pick Fridge');
    expect(box()!.checked, 'another line has to be agreed to again').toBe(false);
    await act(async () => box()!.click());
    await ready('Confirm sale');
    await press('Confirm sale');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls[1][1].confirmBelowMinimumPrice).toBe(true);
  });

  it('never offers it to an employee', async () => {
    auth.user.role = 'EMPLOYEE';
    api.post.mockRejectedValueOnce(below());
    await openNewSale(view);
    await quickFan();
    await press('Confirm sale');
    await waitFor(() => expect(text()).toContain('below the minimum price'));
    expect(box()).toBeNull();
  });
});
