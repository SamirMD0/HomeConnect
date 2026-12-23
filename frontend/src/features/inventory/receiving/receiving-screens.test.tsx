// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../../../context/AuthContext';
import { BranchScopeContext } from '../../branches/scope/BranchScopeProvider';

const { get, post, patch } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../../../services/api', () => ({ api: { get, post, patch } }));
vi.mock('../../products/hooks/useProducts', () => {
  const products = [
    { id: 'product-1', name: 'Tracked fan', model: 'TF-1', sku: 'HC-1', barcode: null, stockQuantity: 5, trackStock: true },
    { id: 'product-2', name: 'Desk lamp', model: 'DL-1', sku: 'HC-2', barcode: null, stockQuantity: 2, trackStock: true },
  ];
  return {
    productKeys: { all: ['products'] },
    useProducts: () => ({ data: { items: products }, isLoading: false, isError: false, isFetching: false }),
    useProduct: (id: string) => ({ data: products.find((product) => product.id === id), isLoading: false, isError: false, refetch: vi.fn() }),
    useCreateProduct: () => ({ mutate: vi.fn() }),
  };
});
vi.mock('../hooks/useInventory', () => ({
  inventoryKeys: { all: ['inventory'] },
  useProductInventory: () => ({ data: { onboardingStatus: 'ONBOARDED' }, isLoading: false, isError: false }),
}));
vi.mock('../../suppliers/components/SupplierBills', () => ({ SupplierBills: () => <section data-testid="bills">Attached bills</section> }));

import { NewSupplierReceivingPage } from './pages/NewSupplierReceivingPage';
import { SupplierReceivingDetailPage } from './pages/SupplierReceivingDetailPage';
import { SupplierReceivingListPage } from './pages/SupplierReceivingListPage';

const branch = (id: string, name: string) => ({ id, name, code: id, isActive: true, address: null, phone: null });
const barja = branch('b1', 'Barja');
const jadra = branch('b2', 'Jadra');

const receiving = (n: number, status: 'POSTED' | 'VOIDED' = 'POSTED') => ({
  id: `r${n}`, supplierId: 's1', supplier: { id: 's1', name: 'Supplier One', isActive: true }, referenceNumber: `INV-${n}`, note: null,
  receivedOn: '2026-12-01', receivedById: 'a', receivedBy: { id: 'a', fullName: 'Admin', username: 'admin' }, createdAt: '2026-12-01T10:00:00Z',
  status, branchId: 'b1', _count: { items: 2 },
});
const detail = {
  ...receiving(1),
  items: [{
    id: 'i1', receivingId: 'r1', productId: 'product-1', quantity: 4, stockMovementId: 'm1', createdAt: '2026-12-01T10:00:00Z', status: 'ACTIVE',
    product: { id: 'product-1', name: 'Tracked fan', sku: 'HC-1', stockQuantity: 9 },
    stockMovement: { id: 'm1', quantityBefore: 5, quantityAfter: 9 },
  }],
  audits: [],
};

let host: HTMLDivElement;
let root: Root;
let downloads: Blob[];
let printed: number;
let stored: ReturnType<typeof receiving>[];

type Params = { page: number; pageSize: number; status?: string; supplierId?: string; referenceNumber?: string };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  downloads = [];
  printed = 0;
  // 12 posted then 11 voided: a status filtered in the browser would leave page one of "Voided" empty.
  stored = Array.from({ length: 23 }, (_, i) => receiving(i + 1, i < 12 ? 'POSTED' : 'VOIDED'));
  URL.createObjectURL = vi.fn((blob: Blob) => { downloads.push(blob); return 'blob:x'; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  window.print = vi.fn(() => { printed = document.querySelectorAll('tbody tr').length; window.dispatchEvent(new Event('afterprint')); });
  get.mockImplementation(async (url: string, options?: { params: Params }) => {
    if (url === '/inventory/receivings') {
      const params = options!.params;
      const matches = stored.filter((row) => (!params.status || row.status === params.status) && (!params.supplierId || row.supplierId === params.supplierId));
      return { data: {
        data: matches.slice((params.page - 1) * params.pageSize, params.page * params.pageSize),
        meta: { pagination: { page: params.page, pageSize: params.pageSize, totalItems: matches.length, totalPages: Math.ceil(matches.length / params.pageSize) } },
      } };
    }
    if (url === '/inventory/receivings/duplicate-check') return { data: { data: { duplicate: false, match: null } } };
    if (url === '/inventory/receivings/r1') return { data: { data: detail } };
    if (url === '/suppliers') return { data: { data: [{ id: 's1', name: 'Supplier One', phone: '70000001', branchId: 'b1' }], meta: { pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 } } } };
    return { data: { data: [] } };
  });
  post.mockResolvedValue({ data: { data: { id: 'r99' } } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
const Location = () => { const at = useLocation(); return <output data-testid="at" hidden>{at.pathname}</output>; };
const address = () => host.querySelector('[data-testid="at"]')!.textContent;

type Selected = typeof barja | 'all';
type Entry = string | { pathname: string; state: unknown };
function tree(client: QueryClient, selected: Selected, entry: Entry): ReactNode {
  const user = { id: 'a', username: 'u', fullName: 'User', role: 'ADMIN' as const };
  const one = selected === 'all' ? null : selected;
  return <QueryClientProvider client={client}>
    <AuthContext.Provider value={{ user, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
      <BranchScopeContext.Provider value={{ ready: true, branches: [barja, jadra], selectedBranch: one, selection: one ? { kind: 'branch', branchId: one.id } : { kind: 'all' }, select: () => undefined }}>
        <MemoryRouter initialEntries={[entry]}>
          <Location />
          <Routes>
            <Route path="/inventory/receiving" element={<SupplierReceivingListPage />} />
            <Route path="/inventory/receiving/new" element={<NewSupplierReceivingPage />} />
            <Route path="/inventory/receiving/:receivingId" element={<SupplierReceivingDetailPage />} />
          </Routes>
        </MemoryRouter>
      </BranchScopeContext.Provider>
    </AuthContext.Provider>
  </QueryClientProvider>;
}
async function open(entry: Entry) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(tree(client, barja, entry)));
  await settle();
  return { client, switchTo: async (selected: Selected) => { await act(async () => root.render(tree(client, selected, entry))); await settle(); } };
}
const button = (name: string) => [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === name || item.getAttribute('aria-label') === name)!;
const press = async (name: string) => { await act(async () => button(name).click()); await settle(); };
const rows = () => host.querySelectorAll('tbody tr').length;
const listCalls = () => get.mock.calls.filter(([url]) => url === '/inventory/receivings').map(([, options]) => (options as { params: Params }).params);

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const type = async (input: Field, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const named = <T extends Field = HTMLInputElement>(label: string): T => {
  const direct = document.querySelector<T>(`[aria-label="${label}"]`);
  if (direct) return direct;
  const found = [...document.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!;
  return (found.querySelector<T>('input, textarea, select') ?? document.getElementById(found.htmlFor)) as T;
};
const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); await settle(); };

/**
 * jsdom has no implicit submission: a browser submits the form when Enter reaches an input
 * and nobody cancelled it. Do the same, so a missing guard shows up as a post.
 */
const enter = async (input: HTMLInputElement) => {
  await act(async () => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    if (input.dispatchEvent(event)) input.form?.requestSubmit();
  });
  await settle();
};

const SUPPLIER_SEARCH = 'Search supplier / البحث عن مورد';
const PRODUCT_SEARCH = 'Search products / بحث عن المنتجات';
const RECEIVE = 'Receive Stock / إدخال إلى المخزون';
const scanned = { pathname: '/inventory/receiving/new', state: { prefillReceivingProductId: 'product-1' } };

describe('receiving register', () => {
  it('asks the server for the status, restarts at page one, and keeps the filter across pages', async () => {
    await open('/inventory/receiving');
    expect(listCalls().at(-1)).toEqual({ page: 1, pageSize: 10 });
    await press('Page 3');
    expect(rows()).toBe(3);
    await press('Filter');
    await type(named<HTMLSelectElement>('Status / الحالة'), 'VOIDED');
    await settle();
    expect(listCalls().at(-1)).toEqual({ page: 1, pageSize: 10, status: 'VOIDED' });
    expect(rows()).toBe(10);
    await press('Page 2');
    expect(listCalls().at(-1)).toEqual({ page: 2, pageSize: 10, status: 'VOIDED' });
    expect(rows()).toBe(1);
  });

  it('searches the reference on the server', async () => {
    await open('/inventory/receiving');
    const before = listCalls().length;
    for (const typed of ['I', 'IN', 'INV', 'INV-', 'INV-2']) {
      await type(named('Search reference / بحث بالمرجع'), typed);
      await settle();
      expect(rows()).toBe(10);
    }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    // One request once typing pauses, and the table stays up until then.
    expect(listCalls()).toHaveLength(before + 1);
    expect(listCalls().at(-1)).toMatchObject({ referenceNumber: 'INV-2', page: 1 });
  });

  it('names the branch of each supplier in the filter only under all branches', async () => {
    const base = get.getMockImplementation()!;
    get.mockImplementation(async (url: string, options?: unknown) => url === '/suppliers'
      ? { data: { data: [{ id: 's1', name: 'Samsung', branchId: 'b1' }, { id: 's2', name: 'Samsung', branchId: 'b2' }], meta: { pagination: { page: 1, pageSize: 100, totalItems: 2, totalPages: 1 } } } }
      : base(url, options));
    const page = await open('/inventory/receiving');
    await press('Filter');
    const names = () => [...named<HTMLSelectElement>('Supplier / المورد').options].slice(1).map((option) => option.text);
    expect(names()).toEqual(['Samsung', 'Samsung']);
    await page.switchTo('all');
    expect(names()).toEqual(['Samsung — Barja', 'Samsung — Jadra']);
  });

  it('exports and prints every matching row, not the page on screen', async () => {
    await open('/inventory/receiving');
    await press('Filter');
    await type(named<HTMLSelectElement>('Status / الحالة'), 'VOIDED');
    await settle();
    await press('Export');
    await press('Export CSV (Excel)');
    const csv = await downloads[0]!.text();
    expect(csv.match(/INV-\d+/g)).toHaveLength(11);
    expect(csv).not.toContain("'");
    expect(csv).toContain(',2,Voided,');
    await press('Print');
    expect(printed).toBe(11);
    expect(rows()).toBe(10);
  });

  it('drops the chosen supplier on a branch switch but keeps the status', async () => {
    sessionStorage.setItem('homeconnect.list.a.supplier-receivings', JSON.stringify({
      scope: JSON.stringify({ branch: 'b1' }), query: { filters: { supplierId: 's1', status: 'POSTED' } },
    }));
    const page = await open('/inventory/receiving');
    expect(listCalls().at(-1)).toMatchObject({ supplierId: 's1', status: 'POSTED' });
    await page.switchTo(jadra);
    expect(listCalls().at(-1)).toMatchObject({ status: 'POSTED', page: 1 });
    expect(listCalls().at(-1)).not.toHaveProperty('supplierId');
  });
});

describe('new receipt', () => {
  it('posts the scanned product with the typed quantity, once, however fast the button is pressed', async () => {
    post.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ data: { data: { id: 'r99' } } }), 10)));
    await open(scanned);
    await type(named('Quantity line 1'), '6');
    await act(async () => { button(RECEIVE).click(); button(RECEIVE).click(); });
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe('/inventory/receivings');
    expect(post.mock.calls[0][1]).toMatchObject({ supplierId: null, items: [{ productId: 'product-1', quantity: 6 }] });
    expect(post.mock.calls[0][1].idempotencyKey).toEqual(expect.any(String));
    expect(address()).toBe('/inventory/receiving/r99');
  });

  it('keeps the same key when a failed save is tried again', async () => {
    post.mockRejectedValueOnce(new Error('offline'));
    await open(scanned);
    await press(RECEIVE);
    expect(document.querySelector('[role="alert"]')!.textContent).toContain('Unable to receive stock');
    await press(RECEIVE);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1].idempotencyKey).toBe(post.mock.calls[0][1].idempotencyKey);
  });

  it('never posts on Enter in the supplier search, the product search or a field', async () => {
    await open(scanned);
    for (const input of [named(SUPPLIER_SEARCH), named(PRODUCT_SEARCH), named('Quantity line 1'), named('Reference number (optional)'), named('Receiving date')]) await enter(input);
    expect(post).not.toHaveBeenCalled();
  });

  it('shows the total quantity and no money', async () => {
    await open(scanned);
    await type(named('Quantity line 1'), '6');
    expect(document.querySelector('[data-testid="total-quantity"]')!.textContent).toBe('6');
    expect(host.textContent).not.toMatch(/\$|USD|LBP/);
  });

  it('clears the supplier on a branch switch and keeps the quantities, reference and note', async () => {
    const page = await open(scanned);
    await press('Supplier One');
    await type(named('Quantity line 1'), '7');
    await type(named('Reference number (optional)'), 'INV-7');
    await type(named<HTMLTextAreaElement>('Note (optional)'), 'by the door');
    expect(document.querySelector('[data-testid="chosen-supplier"]')!.textContent).toContain('Supplier One');

    await page.switchTo('all');
    // Nothing can be posted from "All branches", and nothing typed is thrown away.
    expect(host.textContent).toContain('Choose one branch to change stock');
    expect(button(RECEIVE).closest('[hidden]')).not.toBeNull();

    await page.switchTo(jadra);
    expect(button(RECEIVE).closest('[hidden]')).toBeNull();
    expect(document.querySelector('[data-testid="chosen-supplier"]')).toBeNull();
    expect(host.textContent).toContain('choose the supplier again');
    expect(named('Quantity line 1').value).toBe('7');
    expect(named('Reference number (optional)').value).toBe('INV-7');
    expect(named<HTMLTextAreaElement>('Note (optional)').value).toBe('by the door');
    await press(RECEIVE);
    expect(post.mock.calls[0][1]).toMatchObject({ supplierId: null, referenceNumber: 'INV-7', note: 'by the door', items: [{ productId: 'product-1', quantity: 7 }] });
  });

  it('keeps the supplier when the branch comes back unchanged', async () => {
    const page = await open(scanned);
    await press('Supplier One');
    await page.switchTo('all');
    await page.switchTo(barja);
    expect(document.querySelector('[data-testid="chosen-supplier"]')!.textContent).toContain('Supplier One');
  });
});

describe('receipt correction dialogs', () => {
  const openDialog = async (name: string) => { await open('/inventory/receiving/r1'); await press(name); };

  it.each([
    ['Void receiving / إلغاء الإدخال', 'Reason for voiding / سبب الإلغاء'],
    ['Correct reference & note / تعديل المرجع والملاحظة', 'Reason for this correction / سبب التصحيح'],
  ])('asks before Escape drops a half-written reason: %s', async (opener, label) => {
    await openDialog(opener);
    await type(named<HTMLTextAreaElement>(label), 'Wrong delivery');
    await escape();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    // Escape again closes only the question.
    await escape();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(named<HTMLTextAreaElement>(label).value).toBe('Wrong delivery');
    await press('Close dialog');
    await press('Confirm');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('closes an untouched dialog on Escape without asking', async () => {
    await openDialog('Void receiving / إلغاء الإدخال');
    await escape();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
