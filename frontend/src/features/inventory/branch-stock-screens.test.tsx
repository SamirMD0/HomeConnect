// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';
import { BranchScopeContext } from '../branches/scope/BranchScopeProvider';

const { get, post, auth } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), auth: { role: 'ADMIN' } }));
vi.mock('./warehouses/places', async (original) => (await import('./warehouses/no-warehouse.test-utils')).noWarehouse(await original()));
vi.mock('../../services/api', () => ({ api: { get, post } }));
vi.mock('../scanner/hooks/useScannerEvents', () => ({ useScannerEvents: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { InventoryPage } from '../../pages/inventory/InventoryPage';
import { PlaceStockPage } from '../../pages/inventory/PlaceStockPage';
import { InventoryOnboardingPage } from '../../pages/inventory/InventoryOnboardingPage';
import { StockExceptionsPage } from '../../pages/inventory/StockExceptionsPage';
import { StockMovementDialog } from './components/StockMovementDialog';
import { VerifyOpeningCountDialog } from './components/VerifyOpeningCountDialog';

const branch = (id: string, name: string) => ({ id, name, code: id, isActive: true, address: null, phone: null });
const barja = branch('b1', 'Barja');
const jadra = branch('b2', 'Jadra');
const paged = <T,>(items: T[], page: number, pageSize: number, totalItems: number) => ({
  data: { data: items, meta: { pagination: { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) } } },
});

let host: HTMLDivElement;
let root: Root;
let downloads: Blob[];

beforeEach(() => {
  auth.role = 'ADMIN';
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  localStorage.clear();
  downloads = [];
  URL.createObjectURL = vi.fn((blob: Blob) => { downloads.push(blob); return 'blob:x'; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  get.mockReset();
  post.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

function tree(node: ReactNode, client: QueryClient, selected = barja, url = '/') {
  const user = { id: 'a', username: 'admin', fullName: 'Admin', role: auth.role as 'ADMIN' };
  return <QueryClientProvider client={client}>
    <AuthContext.Provider value={{ user, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
      <BranchScopeContext.Provider value={{ ready: true, branches: [barja, jadra], selectedBranch: selected, selection: { kind: 'branch', branchId: selected.id }, select: () => undefined }}>
        <MemoryRouter initialEntries={[url]}>{node}</MemoryRouter>
      </BranchScopeContext.Provider>
    </AuthContext.Provider>
  </QueryClientProvider>;
}
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
async function mount(node: ReactNode, url = '/') {
  const client = newClient();
  await act(async () => root.render(tree(node, client, barja, url)));
  await settle();
  return client;
}

const buttons = () => [...document.body.querySelectorAll('button')];
const button = (text: string) => buttons().find((item) => item.textContent?.trim() === text)!;
const click = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); }); await settle(); };
/** A labelled control, found the way a screen reader finds it. */
const field = (label: string) => {
  const match = [...document.body.querySelectorAll('label')].find((item) => item.textContent?.replace('*', '').trim() === label);
  return document.getElementById(match!.htmlFor) as HTMLInputElement;
};
async function type(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
/** Two presses before the screen has had a chance to redraw. */
const pressTwice = async (form: HTMLFormElement) => { await act(async () => { form.requestSubmit(); form.requestSubmit(); }); await settle(); };
const rejected = (message: string) => ({ isAxiosError: true, response: { status: 409, data: { error: { message } } } });

describe('stock adjustment form', () => {
  const dialog = () => <StockMovementDialog productId="p1" productName="Fan" currentQuantity={4} type="MANUAL_ADD" onClose={() => undefined} />;

  it('sends one request however fast it is pressed', async () => {
    post.mockImplementation(() => new Promise(() => undefined));
    await mount(dialog());
    await type(field('Quantity'), '3');
    await type(field('Note (optional)'), 'Found on a shelf');
    await pressTwice(document.querySelector('form')!);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/products/p1/stock-movements', expect.objectContaining({ movementType: 'MANUAL_ADD', quantity: 3, expectedBefore: 4, reason: '', note: 'Found on a shelf' }));
  });

  it('keeps what was typed after a failed save, shows the reason and retries with the same key', async () => {
    post.mockRejectedValue(rejected('Stock changed meanwhile'));
    await mount(dialog());
    await type(field('Quantity'), '3');
    await type(field('Note (optional)'), 'Found on a shelf');
    await act(async () => document.querySelector('form')!.requestSubmit());
    await settle();
    expect(document.body.textContent).toContain('Stock changed meanwhile');
    expect(field('Quantity').value).toBe('3');
    expect(field('Note (optional)').value).toBe('Found on a shelf');
    await act(async () => document.querySelector('form')!.requestSubmit());
    await settle();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1].idempotencyKey).toBe(post.mock.calls[0][1].idempotencyKey);
  });

  it('sends one opening count however fast it is pressed', async () => {
    post.mockImplementation(() => new Promise(() => undefined));
    await mount(<VerifyOpeningCountDialog productId="p1" productName="Fan" open onClose={() => undefined} />);
    await type(field('Verified count'), '2');
    await pressTwice(document.querySelector('form')!);
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('branch stock list', () => {
  /** `total` products; a page past the end has no rows, as the server answers. */
  const answer = (total: number) => async (url: string, options?: { params: { page?: number; pageSize?: number } }) => {
    if (url === '/products') {
      const page = options?.params.page ?? 1;
      const pageSize = options?.params.pageSize ?? 10;
      const count = Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize));
      return paged(Array.from({ length: count }, (_, index) => ({
        id: `p${page}-${index}`, sku: `HC-${page}-${index}`, name: `Product ${page}-${index}`, barcode: null, trackStock: true,
        stockStatus: 'IN_STOCK', stockQuantity: 5, pricing: { costPrice: '99.99' },
      })), page, pageSize, total);
    }
    if (url === '/inventory/summary') return { data: { data: { trackedProducts: total } } };
    return paged([], 1, 25, 0);
  };
  const savedPage = () => JSON.parse(sessionStorage.getItem('homeconnect.list.a.inventory-stock')!).query.page;
  const onPage = (page: number) => sessionStorage.setItem('homeconnect.list.a.inventory-stock', JSON.stringify({ scope: JSON.stringify({ branch: 'b1' }), query: { page } }));

  it('moves a page past the end back to the last page once the total is known', async () => {
    onPage(5);
    get.mockImplementation(answer(12));
    await mount(<InventoryPage />);
    await settle();
    expect(savedPage()).toBe(2);
    expect(host.textContent).toContain('Product 2-0');
  });

  it('leaves the page alone while the total is still loading', async () => {
    onPage(5);
    get.mockImplementation(() => new Promise(() => undefined));
    await mount(<InventoryPage />);
    expect(savedPage()).toBe(5);
  });

  it('exports every match, names the branch shown and never includes cost', async () => {
    get.mockImplementation(answer(205));
    await mount(<InventoryPage />);
    expect(host.textContent).toContain('Quantity · Barja');
    await click(button('Export'));
    await click(buttons().find((item) => item.textContent?.includes('Stock levels CSV'))!);
    await settle();
    const lines = (await downloads[0].text()).trim().split('\r\n');
    expect(lines).toHaveLength(206);
    expect(lines[0]).toContain('Product,Model,SKU,Barcode,Branch,Quantity,Status');
    expect(lines[205]).toContain('Barja,5,In stock');
    expect(lines.join('\n')).not.toContain('99.99');
  });
});

describe('place stock', () => {
  const row = { id: 'p1', sku: 'HC-1', name: 'Old fan', stock: { quantity: 0, total: 8, unassigned: 8, branches: [] } };
  const open = async () => {
    get.mockResolvedValue({ data: { data: [row] } });
    await mount(<PlaceStockPage />);
    await type(field('Product') as unknown as HTMLSelectElement, 'p1');
    await type(field('Quantity'), '3');
    await type(field('Note (optional)'), 'Kept in Barja');
  };

  it('places once however fast it is pressed, into the branch named on the button', async () => {
    post.mockImplementation(() => new Promise(() => undefined));
    await open();
    expect(button('Confirm placement in Barja')).toBeTruthy();
    await pressTwice(document.querySelector('form')!);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/inventory/unassigned/place', expect.objectContaining({ productId: 'p1', quantity: 3, reason: 'Kept in Barja' }));
  });

  it('keeps what was typed after a failed save and shows the reason', async () => {
    post.mockRejectedValue(rejected('Only 2 units are unassigned'));
    await open();
    await act(async () => document.querySelector('form')!.requestSubmit());
    await settle();
    expect(host.textContent).toContain('Only 2 units are unassigned');
    expect(field('Quantity').value).toBe('3');
    expect(field('Note (optional)').value).toBe('Kept in Barja');
  });
});

describe('opening balances', () => {
  const pending = { productId: 'p1', sku: 'HC-1', name: 'New fan', model: 'N1', brand: null, barcode: null, trackStock: false, stockQuantity: 0, status: 'NOT_IN_INVENTORY' };
  const open = async () => {
    get.mockResolvedValue(paged([pending], 1, 50, 1));
    const client = await mount(<InventoryOnboardingPage />);
    await click(document.querySelector('[aria-label="Select New fan"]')!);
    await type(document.querySelector<HTMLInputElement>('[aria-label="Opening count for New fan"]')!, '4');
    return client;
  };
  const previewed = { data: { data: { dryRun: true, batchId: null, valid: [{ productId: 'p1', openingCount: 4 }], skipped: [], counts: { valid: 1, skipped: 0 } } } };

  it('previews and saves once each, and keeps the counts when saving fails', async () => {
    post.mockResolvedValueOnce(previewed);
    await open();
    const preview = button('Preview batch');
    await act(async () => { preview.click(); preview.click(); });
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Opening counts will be recorded for Barja');

    post.mockRejectedValue(rejected('The product was already onboarded'));
    await pressTwice(button('Submit 1 products').closest('form')!);
    expect(post).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('The product was already onboarded');
    expect(document.querySelector<HTMLInputElement>('[aria-label="Opening count for New fan"]')!.value).toBe('4');
  });

  it('drops a preview that answers after the branch was switched', async () => {
    let answer: (value: unknown) => void = () => undefined;
    post.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const client = await open();
    await click(button('Preview batch'));
    await act(async () => root.render(tree(<InventoryOnboardingPage />, client, jadra)));
    await act(async () => answer(previewed));
    await settle();
    expect(host.textContent).not.toContain('Confirm batch');
  });
});

describe('stock exceptions', () => {
  const entry = (index: number) => ({
    id: `e${index}`, kind: 'MISSING', status: 'OPEN', open: true, productId: 'p1', product: { id: 'p1', name: `Fan ${index}`, model: null, sku: 'HC-1', barcode: null },
    branchId: 'b1', branchName: 'Barja', quantity: 1, heldQuantity: 1, source: 'REPORT', reason: 'Not on the shelf', notes: null,
    reportedAt: '2026-12-01T10:00:00Z', reportedByName: 'Ali', ageDays: 3, overdue: false, closeReason: null,
    ...(auth.role === 'ADMIN' ? { cost: { unitCostUsd: '7.77', heldValueUsd: '7.77', lossUsd: null } } : {}),
  });
  const serve = (total: number) => get.mockImplementation(async (url: string, options?: { params: { page: number; pageSize: number } }) => {
    if (url === '/inventory/stock-exceptions') {
      const { page, pageSize } = options!.params;
      const count = Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize));
      return paged(Array.from({ length: count }, (_, index) => entry((page - 1) * pageSize + index)), page, pageSize, total);
    }
    if (url.endsWith('/summary')) return { data: { data: { openMissing: total, openMissingUnits: total, overdueMissing: 0, openNotSellable: 0, openNotSellableUnits: 0 } } };
    return { data: { data: { ...entry(0), events: [] } } };
  });
  const exported = async () => {
    await click(button('Export'));
    await click(buttons().find((item) => item.textContent?.includes('Export CSV'))!);
    await settle();
    return (await downloads[0].text()).trim().split('\r\n');
  };

  it('exports every match, with the held value for an admin', async () => {
    serve(130);
    await mount(<StockExceptionsPage />);
    const lines = await exported();
    expect(lines).toHaveLength(131);
    expect(lines[0]).toContain('Value held (USD)');
    expect(lines[130]).toContain('7.77');
  });

  it('exports no cost for someone who is not an admin', async () => {
    auth.role = 'EMPLOYEE';
    serve(2);
    await mount(<StockExceptionsPage />);
    const lines = await exported();
    expect(lines[0]).not.toContain('Value held');
    expect(lines.join('\n')).not.toContain('7.77');
  });

  it('closes an entry once however fast Confirm is pressed', async () => {
    serve(1);
    post.mockImplementation(() => new Promise(() => undefined));
    await mount(<StockExceptionsPage />, '/?entry=e0');
    await settle();
    await click(document.querySelector('[role="radio"]')!);
    const confirm = button('Return to stock');
    await act(async () => { confirm.click(); confirm.click(); });
    await settle();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/inventory/stock-exceptions/e0/close', { reason: 'FOUND', note: null, salesOrderId: null });
  });
});
