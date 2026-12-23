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
