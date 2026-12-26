// @vitest-environment jsdom
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { api, auth, product } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
  auth: { user: { id: 'u1', role: 'EMPLOYEE' } },
  product: { id: 'p1', sku: 'HC-1', name: 'Fan', model: 'F1', price: '10.00', netPrice: '10.00', isActive: true, trackStock: true, stockQuantity: 5, stockStatus: 'IN_STOCK', image: null, specifications: [] },
}));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../products/hooks/useProducts', () => ({ useProduct: () => ({ data: product, isLoading: false, isError: false }) }));
vi.mock('../../customers/components/CustomerPicker', () => ({ CustomerPicker: () => null }));

import { branchScope, click, findButton, mount, settle, type, waitFor } from '../../customers/test-dom';
import { ScannerQuickOrderDialog } from './ScannerQuickOrderDialog';

const saida = (extra: object = {}) => ({ id: 'b1', name: 'Saida', quantity: 5, shopFloor: 1, warehouses: [{ id: 'w1', name: 'Store A', quantity: 4 }], ...extra });
const tyre = { id: 'b2', name: 'Tyre', quantity: 5, shopFloor: 5, warehouses: [] };
let branches: object[];
let failStock: boolean;
let view: ReturnType<typeof mount>;

beforeEach(() => {
  branches = [saida(), tyre];
  failStock = false;
  view = mount();
  api.get.mockImplementation(async (url: string) => {
    if (url.endsWith('/new-sale/boxes')) return { data: { data: [{ id: 'box', name: 'My box', kind: 'CUSTODY', currency: 'USD', isDefault: true }] } };
    if (url.endsWith('/new-sale/stock')) { if (failStock) throw new Error('offline'); return { data: { data: [{ productId: 'p1', branches }] } }; }
    return { data: { data: null } };
  });
  api.post.mockResolvedValue({ data: { data: { id: 'o1', orderNumber: 'SO-1' } } });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

const text = () => document.body.textContent ?? '';
const place = () => [...document.querySelectorAll('select')].find((select) => select.textContent?.includes('Shop floor'));
const saveButton = () => [...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Create Sales Order'))!;
const open = async (branch: 'b1' | 'b2' = 'b1') => {
  await view.render(<MemoryRouter><ScannerQuickOrderDialog productId="p1" isOpen onClose={() => undefined} /></MemoryRouter>, branchScope(branch));
  await waitFor(() => expect(text()).toContain('5 here'));
};
const quantity = (value: string) => type(document.querySelector('input[type=number]'), value);
const save = async () => { saveButton().click(); await settle(30); };
const item = () => (api.post.mock.calls[0]![1] as { items: object[] }).items[0];

it('waits for the seller to choose when the floor is short, then sells from that warehouse', async () => {
  await open();
  await quantity('3');
  expect(place()!.value).toBe('');
  expect(text()).toContain('Shop floor holds 1; this sale needs 3. Choose a place');
  expect(saveButton().disabled).toBe(true);
  await type(place()!, 'w1');
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  await save();
  expect(item()).toMatchObject({ quantity: 3, warehouseId: 'w1' });
});

it('starts on the shop floor and sends no warehouse, and points to New Sale when no one place is enough', async () => {
  await open();
  await quantity('5');
  expect(text()).toContain('No single place holds enough: use New Sale');
  await quantity('1');
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  await save();
  expect(item()).not.toHaveProperty('warehouseId');
});

it('shows no place in a branch without a warehouse, and forgets a choice when the branch changes', async () => {
  await open();
  await type(place()!, 'w1');
  await open('b2');
  expect(place()).toBeUndefined();
  await open('b1');
  await waitFor(() => expect(place()).toBeDefined());
  expect(place()!.value).toBe('');
});

it('offers Retry when the stock could not be read', async () => {
  failStock = true;
  await view.render(<MemoryRouter><ScannerQuickOrderDialog productId="p1" isOpen onClose={() => undefined} /></MemoryRouter>, branchScope('b1'));
  await waitFor(() => expect(text()).toContain('Could not read the stock.'));
  failStock = false;
  await click('Retry / إعادة المحاولة');
  await waitFor(() => expect(place()).toBeDefined());
  expect(findButton('Retry / إعادة المحاولة')).toBeUndefined();
});
