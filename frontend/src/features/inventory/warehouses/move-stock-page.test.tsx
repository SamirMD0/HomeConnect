// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'staff', fullName: 'Staff', role: 'EMPLOYEE' } },
}));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../products/components/ProductPicker', () => ({
  ProductPicker: ({ onSelect }: { onSelect: (product: unknown) => void }) => <>
    <button type="button" onClick={() => onSelect({ id: 'p1' })}>pick Fan</button>
    <button type="button" onClick={() => onSelect({ id: 'p2' })}>pick Heater</button>
  </>,
}));

import { branchScope, click, findButton, mount, settle, type, waitFor } from '../../customers/test-dom';
import { MoveStockPage } from '../../../pages/inventory/MoveStockPage';

const store = { id: 'w1', branchId: 'b1', name: 'Store A', isActive: true };
const roof = { id: 'w2', branchId: 'b1', name: 'Roof', isActive: true };
/** The fan: 1 on the floor, 3 in Store A. The heater: 5 on the floor, none stored. */
let stock: Record<string, { total: number; store: number }>;
let warehouses: unknown[];
let failStock: boolean;
let fanName: string;
let view: ReturnType<typeof mount>;

const item = (productId: string) => ({
  productId, name: productId === 'p1' ? fanName : 'Heater', model: 'M', sku: productId, image: null,
  total: stock[productId].total, shopFloor: stock[productId].total - stock[productId].store,
  warehouses: stock[productId].store ? [{ id: 'w1', quantity: stock[productId].store }] : [],
});
const answer = (data: unknown) => ({ data: { data } });
const refused = (message: string, details?: unknown, status = 409) => ({ isAxiosError: true, response: { status, data: { error: { message, details } } } });
const lost = () => ({ isAxiosError: true });

beforeEach(() => {
  stock = { p1: { total: 4, store: 3 }, p2: { total: 5, store: 0 } };
  warehouses = [store, roof];
  failStock = false;
  fanName = 'Fan';
  view = mount();
  api.get.mockImplementation(async (url: string, config?: { params?: { productIds?: string } }) => {
    if (url === '/inventory/warehouses') return answer(warehouses);
    if (url === '/inventory/warehouses/places') {
      if (failStock) throw new Error('offline');
      return answer({ items: config!.params!.productIds!.split(',').filter((id) => id in stock).map(item) });
    }
    return answer(null);
  });
  api.post.mockResolvedValue(answer({ pieces: 3 }));
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

let address = '';
function Address() {
  const location = useLocation();
  useEffect(() => { address = location.pathname + location.search; }, [location]);
  return null;
}

async function open(query = 'branch=b1', scope = branchScope('b1')) {
  await view.render(<MemoryRouter initialEntries={[`/inventory/warehouses/move?${query}`]}><Address /><Routes>
    <Route path="/inventory/warehouses/move" element={<MoveStockPage />} />
    <Route path="*" element={<p>left the page</p>} />
  </Routes></MemoryRouter>, scope);
  await settle(20);
}
const text = () => document.body.textContent ?? '';
const field = (label: string) => {
  const found = [...document.querySelectorAll('label')].find((entry) => entry.textContent?.trim() === label);
  return (found ? document.getElementById(found.htmlFor) : document.querySelector(`[aria-label="${label}"]`)) as HTMLInputElement | null;
};
const mainButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const submit = async () => { await act(async () => document.querySelector('form')!.requestSubmit()); await settle(20); };
const two = () => open('branch=b1&from=floor&to=w1&products=p1%2Cp2');
const fill = async (fan: string, heater: string) => { await type(field('Quantity: Fan'), fan); await type(field('Quantity: Heater'), heater); };

describe('Move stock page', () => {
  it('reads every chosen product in one request and keeps the choice in the address', async () => {
    await open();
    expect(text()).toContain('Add a product');
    await click('pick Fan');
    await click('pick Heater');
    await settle(20);
    expect(api.get.mock.calls.filter(([url]) => url === '/inventory/warehouses/places').at(-1)![1].params).toEqual({ productIds: 'p1,p2' });
    expect(address).toContain('products=p1%2Cp2');
    expect(text()).toContain('Fan');
    expect(text()).toContain('Heater');
  });

  it('opens from a warehouse toward the shop floor, with the product already listed', async () => {
    await open('branch=b1&from=w1&products=p1');
    expect(field('From')!.value).toBe('w1');
    expect(field('To')!.value).toBe('floor');
    expect(field('Quantity: Fan')).toBeTruthy();
  });

  it('shows what each place holds afterwards, and saves all lines in one request', async () => {
    await two();
    await fill('1', '2');
    expect(text()).toContain('Shop floor: 0');
    expect(text()).toContain('Store A: 4');
    expect(text()).toContain('Products2');
    expect(text()).toContain('Pieces3');
    await submit();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][0]).toBe('/inventory/warehouses/moves/batch');
    expect(api.post.mock.calls[0][1]).toMatchObject({ fromWarehouseId: null, toWarehouseId: 'w1', lines: [{ productId: 'p1', quantity: 1 }, { productId: 'p2', quantity: 2 }] });
    expect(text()).toContain('Moved 3 pieces');
    expect(findButton('See move history')?.getAttribute('href')).toBe('/inventory/warehouses/w1?tab=moves');
  });

  it('moves everything on a line, and says which line has too much without losing the others', async () => {
    await two();
    await fill('1', '9');
    expect(text()).toContain('Only 5 on the shop floor');
    expect(mainButton().disabled).toBe(true);
    await click('Move everything: Heater');
    expect(field('Quantity: Heater')!.value).toBe('5');
    expect(field('Quantity: Fan')!.value).toBe('1');
    expect(mainButton().disabled).toBe(false);
  });

  it('refuses a fraction, zero and an empty quantity', async () => {
    await two();
    await fill('1.5', '1');
    expect(text()).toContain('Enter a whole number');
    expect(mainButton().disabled).toBe(true);
    await fill('0', '1');
    expect(mainButton().disabled).toBe(true);
    await fill('', '1');
    expect(mainButton().disabled).toBe(true);
    await submit();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('shows only the English half of what the server says, as the rest of Inventory does', async () => {
    await two();
    await fill('1', '4');
    api.post.mockRejectedValue(refused('Not enough on the shop floor: Fan / Heater (0). Nothing was moved. / الكمية غير كافية. لم يُنقل شيء.'));
    await submit();
    expect(text()).toContain('Not enough on the shop floor: Fan / Heater (0). Nothing was moved.');
    expect(text()).not.toMatch(/[\u0600-\u06FF]/);
  });

  it('names a product whose own name is in two languages in full when the place holds too little', async () => {
    fanName = 'Fan / مروحة';
    await open('branch=b1&to=w1&products=p2,p1');
    await type(field('Quantity: Heater')!, '2');
    await type(field('Quantity: Fan / مروحة')!, '1');
    api.post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { error: { code: 'INSUFFICIENT_PLACE_STOCK',
      message: 'Not enough on the shop floor: Fan / مروحة (0), Heater (1). Nothing was moved. / الكمية غير كافية',
      details: { lines: [{ productId: 'p1', available: 0 }, { productId: 'p2', available: 1 }] } } } } });
    await submit();
    expect(text()).toContain('Not enough on the shop floor: Fan / مروحة (0), Heater (1). Nothing was moved.');
    expect(text()).not.toContain('الكمية');
  });

  it('leaves at once when only opened with a product, and asks once a quantity or another product is added', async () => {
    const back = async () => { await act(async () => [...document.querySelectorAll('a')].find((link) => link.textContent?.trim() === 'Back')!.click()); await settle(20); };
    await open('branch=b1&to=w1&products=p2');
    await click('pick Fan');
    await back();
    expect(text()).toContain('Leave this move?');
    await click('Cancel');
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Remove Fan"]')!.click());
    await type(field('Quantity: Heater')!, '2');
    await back();
    expect(text()).toContain('Leave this move?');
    await click('Cancel');
    await type(field('Quantity: Heater')!, '');
    await back();
    expect(text()).toContain('left the page');
  });

  it('drops a refusal once no line is left to be about', async () => {
    await two();
    await fill('1', '4');
    api.post.mockRejectedValue(refused('Not enough on the shop floor'));
    await submit();
    expect(text()).toContain('Not enough on the shop floor');
    await click('Remove Fan');
    await click('Remove Heater');
    expect(text()).not.toContain('Not enough on the shop floor');
  });

  it('keeps everything typed when the server refuses, and shows the new figure on that line', async () => {
    await two();
    await fill('1', '4');
    api.post.mockImplementationOnce(async () => { stock.p2 = { total: 2, store: 0 }; throw refused('Not enough on the shop floor', { lines: [{ productId: 'p2', available: 2 }] }); });
    await submit();
    expect(text()).toContain('Not enough on the shop floor');
    expect(field('Quantity: Fan')!.value).toBe('1');
    expect(field('Quantity: Heater')!.value).toBe('4');
    await waitFor(() => expect(text()).toContain('Only 2 on the shop floor'));
  });

  it('retries a lost save with the same key, even after the figures show it moved', async () => {
    await two();
    await fill('1', '5');
    api.post.mockImplementationOnce(async () => { stock.p2 = { total: 5, store: 5 }; throw lost(); });
    await submit();
    expect(text()).toContain('may have been saved');
    expect(findButton('Check the move history')?.getAttribute('href')).toBe('/inventory/warehouses/w1?tab=moves');
    await waitFor(() => expect(text()).toContain('Only 0 on the shop floor'));
    expect(mainButton().disabled).toBe(false);
    await submit();
    const keys = api.post.mock.calls.map(([, body]) => body.idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    expect(text()).toContain('Moved');
  });

  it('gives a changed move a new key', async () => {
    await two();
    await fill('1', '1');
    api.post.mockRejectedValue(refused('Stock changed'));
    await submit();
    await submit();
    await type(field('Quantity: Fan'), '0');
    await type(field('Quantity: Fan'), '1');
    await type(field('Quantity: Heater'), '2');
    await submit();
    const keys = api.post.mock.calls.map(([, body]) => body.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('saves once on a double click', async () => {
    await two();
    await fill('1', '1');
    await act(async () => { mainButton().click(); mainButton().click(); });
    await settle(20);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('asks before a new From drops lines, and keeps them when refused', async () => {
    await two();
    await fill('1', '1');
    await type(field('From'), 'w1');
    expect(text()).toContain('1 product has nothing in Store A');
    await click('Cancel');
    expect(field('From')!.value).toBe('floor');
    expect(field('Quantity: Heater')!.value).toBe('1');
    await type(field('From'), 'w1');
    await click('Confirm');
    await settle(20);
    expect(field('From')!.value).toBe('w1');
    expect(field('To')!.value).toBe('floor');
    expect(field('Quantity: Heater')).toBeNull();
    expect(field('Quantity: Fan')!.value).toBe('1');
  });

  it('changes To without losing anything', async () => {
    await two();
    await fill('1', '1');
    await type(field('To'), 'w2');
    expect(field('Quantity: Fan')!.value).toBe('1');
    await type(field('To'), 'floor');
    expect(text()).toContain('Choose two different places');
  });

  it('asks before leaving with unsaved lines, and goes back to where it came from', async () => {
    await open(`branch=b1&products=p1&back=${encodeURIComponent('/inventory/warehouses?q=sto')}`);
    await type(field('Quantity: Fan')!, '1');
    await click('Back');
    expect(text()).toContain('Leave this move?');
    expect(text()).not.toContain('left the page');
    await click('Confirm');
    expect(address).toBe('/inventory/warehouses?q=sto');
  });

  it('leaves at once with no lines, and never follows a back address outside the app', async () => {
    await open('branch=b1&back=%2F%2Fexample.com');
    await click('Back');
    expect(address).toBe('/inventory/warehouses');
  });

  it('says the stock could not be read, with Retry, and does not save', async () => {
    failStock = true;
    await two();
    expect(text()).toContain('Could not load the stock');
    expect(mainButton().disabled).toBe(true);
    failStock = false;
    await click('Retry');
    await settle(20);
    expect(field('Quantity: Fan')).toBeTruthy();
  });

  it('marks a product that no longer exists and lets it be removed', async () => {
    await open('branch=b1&to=w1&products=gone%2Cp1');
    expect(text()).toContain('This product is no longer available');
    await click('Remove unavailable product');
    await settle(20);
    expect(address).toContain('products=p1');
    expect(address).not.toContain('gone');
  });

  it('says so for a branch without a warehouse, a branch the person cannot use, and a warehouse that is gone', async () => {
    warehouses = [];
    await open();
    expect(text()).toContain('This branch has no active warehouse');
    view.unmount();
    view = mount();
    await open('branch=nope');
    expect(text()).toContain('You cannot move stock in this branch');
    view.unmount();
    view = mount();
    warehouses = [store];
    await open('branch=b1&from=w9&products=p1');
    expect(text()).toContain('no longer available');
    expect(mainButton().disabled).toBe(true);
  });
});
