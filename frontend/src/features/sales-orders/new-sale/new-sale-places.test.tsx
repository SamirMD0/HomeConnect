// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('../../products/components/ProductPicker', async () => {
  const { testProducts } = await import('./new-sale-test-products');
  return {
    ProductPicker: ({ onSelect }: { onSelect: (product: unknown) => void }) =>
      <>{Object.values(testProducts).map((product) => <button type="button" key={product.id} onClick={() => onSelect(product)}>pick {product.name}</button>)}</>,
  };
});
vi.mock('../../customers/components/CustomerPicker', () => ({ CustomerPicker: () => null }));

import { branchScope, mount, settle, type, waitFor } from '../../customers/test-dom';
import { buttonWith, field, newSaleGet, openNewSale, press, ready } from './new-sale-test-page';
import { buildNewSalePayload, placeProblems, type SaleDraft, type SaleLine } from './new-sale-model';

/** Saida: 5 fans, 4 of them in Store A, so the shop floor holds 1. Tyre has no warehouse. */
const fanStock = [{ id: 'b1', name: 'Saida', quantity: 5, shopFloor: 1, warehouses: [{ id: 'w1', name: 'Store A', quantity: 4 }] }, { id: 'b2', name: 'Tyre', quantity: 2, shopFloor: 2, warehouses: [] }];

let view: ReturnType<typeof mount>;
let failStock: boolean;

beforeEach(() => {
  failStock = false;
  view = mount();
  api.get.mockImplementation(async (url: string, config?: { params?: { currency?: string } }) => {
    if (url.endsWith('/new-sale/stock')) {
      if (failStock) throw new Error('offline');
      return { data: { data: [{ productId: 'p1', branches: fanStock }] } };
    }
    return newSaleGet(url, config);
  });
  api.post.mockImplementation(async () => ({ data: { data: { id: 'o1', orderNumber: 'SO-1' } } }));
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

const text = () => document.body.textContent ?? '';
const places = () => [...document.querySelectorAll<HTMLSelectElement>('[aria-label="Place for Fan"]')];
const quantities = () => [...document.querySelectorAll<HTMLInputElement>('[aria-label="Quantity"]')];
const saveDisabled = () => buttonWith('Confirm sale')!.disabled;
const items = () => (api.post.mock.calls[0]![1] as { items: Array<{ quantity: number; warehouseId?: string }> }).items;

async function sellFans(quantity: number) {
  await openNewSale(view);
  await press('Quick sale');
  await press('pick Fan');
  await waitFor(() => expect(places()).toHaveLength(1));
  if (quantity > 1) await type(quantities()[0]!, String(quantity));
  await settle(20);
}

describe('New sale with a warehouse', () => {
  it('starts on the shop floor, showing what each place holds, and sends no warehouse', async () => {
    await sellFans(1);
    expect(places()[0]!.value).toBe('');
    expect(text()).toContain('Shop floor 1 · Store A 4');
    await ready('Confirm sale');
    await press('Confirm sale');
    await settle(20);
    expect(items()[0]).not.toHaveProperty('warehouseId');
  });

  it('blocks a short floor until the seller picks a place that holds enough', async () => {
    await sellFans(2);
    expect(text()).toContain('Shop floor holds 1; this line needs 2.');
    expect(places()[0]!.value).toBe('');
    expect(saveDisabled()).toBe(true);
    await type(places()[0]!, 'w1');
    await ready('Confirm sale');
    await press('Confirm sale');
    await settle(20);
    expect(items()).toEqual([expect.objectContaining({ quantity: 2, warehouseId: 'w1' })]);
  });

  it('splits into a floor line and a second line the seller places', async () => {
    await sellFans(3);
    await press('Split into two lines');
    await settle(20);
    expect(quantities().map((input) => input.value)).toEqual(['1', '2']);
    expect(saveDisabled()).toBe(true);
    await type(places()[1]!, 'w1');
    await ready('Confirm sale');
    await press('Confirm sale');
    await settle(20);
    expect(items().map((item) => [item.quantity, item.warehouseId])).toEqual([[1, undefined], [2, 'w1']]);
  });

  it('adds up two lines of one product taken from the same place', async () => {
    await sellFans(3);
    await press('Split into two lines');
    await settle(20);
    await type(places()[0]!, 'w1');
    await type(places()[1]!, 'w1');
    await type(quantities()[1]!, '4');
    await settle(20);
    expect(text()).toContain('Store A holds 4; the 2 lines from it need 5.');
    expect(saveDisabled()).toBe(true);
  });

  it('does not save, or claim zero, when the stock could not be read', async () => {
    failStock = true;
    await openNewSale(view);
    await press('Quick sale');
    await press('pick Fan');
    await waitFor(() => expect(text()).toContain('Could not read the stock.'));
    expect(text()).not.toContain('Here: 0');
    expect(saveDisabled()).toBe(true);
    failStock = false;
    await press('Retry');
    await waitFor(() => expect(places()).toHaveLength(1));
  });

  it('offers no place for a branch without a warehouse, and clears a choice on a branch change', async () => {
    await sellFans(2);
    await type(places()[0]!, 'w1');
    await openNewSale(view, branchScope('b2'));
    await settle(20);
    expect(places()).toHaveLength(0);
    await openNewSale(view, branchScope('b1'));
    await waitFor(() => expect(places()).toHaveLength(1));
    expect(places()[0]!.value).toBe('');
  });

  it('forgets the warehouse when the stock comes from somewhere else', async () => {
    await sellFans(1);
    await type(places()[0]!, 'w1');
    await type(field('Stock comes from'), 'FROM_BRANCH:b2');
    await settle(20);
    await type(field('Stock comes from'), 'HERE');
    await settle(20);
    expect(places()[0]!.value).toBe('');
  });
});

describe('the place rules New sale shares with the phone', () => {
  const line = (patch: Partial<SaleLine> = {}): SaleLine => ({ key: 'a', productId: 'p1', name: 'Fan', sku: null, trackStock: true, quantity: 2, unitPrice: '1', stockSource: 'HERE', stockBranchId: null, ...patch });
  const stockFor = () => fanStock;

  it('counts stock sold from another branch against that branch’s places', () => {
    const problems = placeProblems([line({ stockSource: 'FROM_BRANCH', stockBranchId: 'b1' })], 'b2', stockFor);
    expect(problems.a).toMatchObject({ held: 1, needed: 2, name: null });
  });

  it('leaves a branch without a warehouse, a waiting line and a transfer alone', () => {
    expect(placeProblems([line({ quantity: 9 })], 'b2', stockFor)).toEqual({});
    expect(placeProblems([line({ stockSource: 'WAITING' }), line({ key: 'b', stockSource: 'TRANSFER', stockBranchId: 'b1' })], 'b2', stockFor)).toEqual({});
  });

  it('flags a warehouse that is no longer offered', () => {
    expect(placeProblems([line({ warehouseId: 'gone' })], 'b1', stockFor).a).toMatchObject({ gone: true });
  });

  it('sends a warehouse only for goods that leave now', () => {
    const draft = (patch: Partial<SaleLine>): SaleDraft => ({ mode: 'INVOICE', currency: 'USD', orderDate: '2026-12-25', customerId: 'c', salesChannel: 'SHOP_DIRECT', deliveryDate: '', deliveryFee: '0', deliveryAddress: '', debtDueDate: '', notes: '', payments: [], lines: [line(patch)] });
    expect(buildNewSalePayload(draft({ warehouseId: 'w1' }), 'k').items[0]).toMatchObject({ warehouseId: 'w1' });
    expect(buildNewSalePayload(draft({ warehouseId: 'w1', stockSource: 'WAITING' }), 'k').items[0]).not.toHaveProperty('warehouseId');
  });
});
