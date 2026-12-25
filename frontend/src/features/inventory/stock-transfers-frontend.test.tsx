// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';
import { BranchScopeContext } from '../branches/scope/BranchScopeProvider';
import { productKeys } from '../products/hooks/useProducts';

const { get, post, auth } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), auth: { role: 'ADMIN' } }));
vi.mock('./warehouses/places', async (original) => (await import('./warehouses/no-warehouse.test-utils')).noWarehouse(await original()));
vi.mock('./warehouses/warehouses.api', async (original) => ({ ...(await original<object>()), warehousesApi: { productPlaces: async () => ({ branches: [] }) } }));
vi.mock('../../services/api', () => ({ api: { get, post } }));

import { NewStockTransferPage, StockTransferDetailPage, StockTransfersPage } from '../../pages/inventory/StockTransfersPage';

const branch = (id: string, name: string) => ({ id, name, code: id, isActive: true, address: null, phone: null });
const barja = branch('b1', 'Barja');
const jadra = branch('b2', 'Jadra');

const transfer = (over: Record<string, unknown> = {}) => ({
  id: 't1', number: 'ST-20261209-AAAA', status: 'DRAFT', fromBranchId: 'b1', toBranchId: 'b2', fromBranch: { name: 'Barja' }, toBranch: { name: 'Jadra' },
  notes: null, shortReason: null, cancelReason: null, createdAt: '2026-12-09T10:00:00Z', sentAt: null, receivedAt: null, cancelledAt: null,
  createdBy: { fullName: 'Ali' }, sentBy: null, receivedBy: null, cancelledBy: null,
  items: [{ id: 'l1', productId: 'p1', quantity: 2, receivedQuantity: null, shortQuantity: null, product: { name: 'Fan', model: 'F1', sku: 'HC-1' } }],
  ...over,
});
const product = (quantity: number) => ({
  id: 'p1', sku: 'HC-1', name: 'Fan', model: 'F1', barcode: null, trackStock: true, isActive: true, stockQuantity: quantity, pricing: { costPrice: '99.99' },
  stock: { branches: [{ branchId: 'b1', quantity }] },
});

let host: HTMLDivElement;
let root: Root;
let downloads: Blob[];
/** Every transfer the server holds; the list answers from it the way the server pages and filters. */
let stored: ReturnType<typeof transfer>[];
let available: number;

beforeEach(() => {
  auth.role = 'ADMIN';
  stored = [transfer()];
  available = 5;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  downloads = [];
  URL.createObjectURL = vi.fn((blob: Blob) => { downloads.push(blob); return 'blob:x'; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (!this.download) this.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  get.mockImplementation(async (url: string, options?: { params: { page: number; pageSize: number; status?: string } }) => {
    if (url === '/inventory/transfers/branches') return { data: { data: { sources: [barja, jadra], destinations: [barja, jadra] } } };
    if (url === '/inventory/transfers') {
      const { page, pageSize, status } = options!.params;
      const matches = stored.filter((row) => !status || row.status === status);
      return { data: { data: matches.slice((page - 1) * pageSize, page * pageSize), meta: { pagination: { page, pageSize, totalItems: matches.length, totalPages: Math.ceil(matches.length / pageSize) } } } };
    }
    if (url.startsWith('/inventory/transfers/')) return { data: { data: stored.find((row) => url.endsWith(`/${row.id}`)) } };
    if (url === '/products/p1') return { data: { data: product(available) } };
    return { data: { data: [], meta: { pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 0 } } } };
  });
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

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

function tree(node: ReactNode, client: QueryClient, selected: typeof barja | null, url: string) {
  const user = { id: 'a', username: 'u', fullName: 'User', role: auth.role as 'ADMIN' };
  return <QueryClientProvider client={client}>
    <AuthContext.Provider value={{ user, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
      <BranchScopeContext.Provider value={{ ready: true, branches: [barja, jadra], selectedBranch: selected, selection: selected ? { kind: 'branch', branchId: selected.id } : { kind: 'all' }, select: () => undefined }}>
        <MemoryRouter initialEntries={[url]}>{node}</MemoryRouter>
      </BranchScopeContext.Provider>
    </AuthContext.Provider>
  </QueryClientProvider>;
}
const screens = <Routes>
  <Route path="/inventory/transfers" element={<StockTransfersPage />} />
  <Route path="/inventory/transfers/new" element={<NewStockTransferPage />} />
  <Route path="/inventory/transfers/:transferId" element={<StockTransferDetailPage />} />
</Routes>;
async function mount(url: string, selected: typeof barja | null = barja) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => root.render(tree(screens, client, selected, url)));
  await settle();
  return client;
}

const buttons = () => [...document.body.querySelectorAll('button')];
const button = (text: string) => buttons().find((item) => item.textContent?.trim() === text)!;
const click = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); }); await settle(); };
const clickTwice = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); (element as HTMLElement).click(); }); await settle(); };
const field = (label: string) => {
  const match = [...document.body.querySelectorAll('label')].find((item) => item.textContent?.replace('*', '').trim() === label);
  return document.getElementById(match!.htmlFor) as HTMLInputElement;
};
const labelled = (label: string) => document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
async function type(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  await settle();
}
const rejected = (message: string) => ({ isAxiosError: true, response: { status: 409, data: { error: { message } } } });
const listCalls = () => get.mock.calls.filter(([url]) => url === '/inventory/transfers').map(([, options]) => options.params);
const many = (count: number, over: Record<string, unknown> = {}) => Array.from({ length: count }, (_, index) => transfer({ id: `t${index}`, number: `ST-${index}`, ...over }));
const savedPage = () => JSON.parse(sessionStorage.getItem('homeconnect.list.a.stock-transfers')!).query.page;
const onPage = (page: number) => sessionStorage.setItem('homeconnect.list.a.stock-transfers', JSON.stringify({ scope: JSON.stringify({ branch: 'b1' }), query: { page } }));

describe('transfer list', () => {
  it.each(['row', 'menu'])('opens the transfer from the %s with its source, destination and status', async (way) => {
    stored = [transfer({ status: 'SENT', sentAt: '2026-12-09T11:00:00Z' })];
    await mount('/inventory/transfers');
    expect(host.querySelector('table')!.textContent).toContain('ST-20261209-AAAA');
    if (way === 'row') await click(host.querySelector('tbody tr')!);
    else {
      await click(labelled('Actions for ST-20261209-AAAA'));
      await click([...document.body.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes('Open transfer'))!);
    }
    expect(host.querySelector('h1')!.textContent).toBe('ST-20261209-AAAA');
    expect(host.textContent).toContain('From: Barja');
    expect(host.textContent).toContain('To: Jadra');
    expect(host.textContent).toContain('In transit');
  });

  it('asks the server for the status and dates, from page one', async () => {
    stored = many(25);
    onPage(2);
    await mount('/inventory/transfers');
    await click(button('Draft'));
    expect(listCalls().at(-1)).toEqual({ page: 1, pageSize: 10, status: 'DRAFT' });
    await type(labelled('From date'), '2026-12-01');
    await type(labelled('To date'), '2026-12-09');
    expect(listCalls().at(-1)).toEqual({ page: 1, pageSize: 10, status: 'DRAFT', dateFrom: '2026-12-01', dateTo: '2026-12-09' });
  });

  it('moves a page past the end back to the last page only once the total is known', async () => {
    onPage(5);
    const answer = get.getMockImplementation()!;
    get.mockImplementation(() => new Promise(() => undefined));
    await mount('/inventory/transfers');
    expect(savedPage()).toBe(5);
    await act(async () => root.unmount());
    root = createRoot(host);
    stored = many(12);
    get.mockImplementation(answer);
    await mount('/inventory/transfers');
    await settle();
    expect(savedPage()).toBe(2);
    expect(host.textContent).toContain('ST-11');
  });

  it('exports every match of the chosen filters', async () => {
    stored = [...many(205), transfer({ id: 'x', number: 'ST-SENT', status: 'SENT' })];
    await mount('/inventory/transfers');
    await click(button('Draft'));
    await click(button('Export'));
    await click(buttons().find((item) => item.textContent?.includes('Export CSV'))!);
    await settle();
    const lines = (await downloads[0].text()).trim().split('\r\n');
    expect(lines).toHaveLength(206);
    expect(lines[0]).toContain('Number,From,To,Status');
    expect(lines.join('\n')).not.toContain('ST-SENT');
    expect(listCalls().filter((call) => call.pageSize === 100).every((call) => call.status === 'DRAFT')).toBe(true);
  });
});

describe('new transfer', () => {
  const fill = async () => {
    await mount('/inventory/transfers/new?product=p1');
    await type(field('To branch') as unknown as HTMLSelectElement, 'b2');
    await type(field('Units to send'), '3');
    await type(field('Notes (optional)'), 'For the window');
  };
  const submitTwice = async () => { await act(async () => { const form = document.querySelector('form')!; form.requestSubmit(); form.requestSubmit(); }); await settle(); };

  it('prefills the product and saves one draft however fast it is pressed, moving no goods', async () => {
    post.mockImplementation(() => new Promise(() => undefined));
    await fill();
    expect(host.textContent).toContain('Available in source: 5');
    expect(host.textContent).toContain('3 units from Barja to Jadra');
    // One isolated run, so right-to-left layout cannot move the count or swap the two branches.
    expect([...host.querySelectorAll('bdi')].map((node) => node.textContent)).toContain('3 units from Barja to Jadra');
    await submitTwice();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/inventory/transfers', { fromBranchId: 'b1', toBranchId: 'b2', notes: 'For the window', items: [{ productId: 'p1', quantity: 3 }], idempotencyKey: expect.any(String) });
  });

  it('keeps what was typed after a failed save, shows the reason and retries with the same key', async () => {
    post.mockRejectedValue(rejected('Insufficient stock in the source branch'));
    await fill();
    await submitTwice();
    expect(host.textContent).toContain('Insufficient stock in the source branch');
    expect(field('Units to send').value).toBe('3');
    expect(field('Notes (optional)').value).toBe('For the window');
    await submitTwice();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1].idempotencyKey).toBe(post.mock.calls[0][1].idempotencyKey);
  });

  it('shows the stock of the source branch, not a figure remembered from another one', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(productKeys.detail('p1'), product(9));
    await act(async () => root.render(tree(screens, client, barja, '/inventory/transfers/new?product=p1')));
    await settle();
    expect(host.textContent).toContain('Available in source: 5');
  });

  it('starts again when the source branch changes', async () => {
    await fill();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => root.render(tree(screens, client, jadra, '/inventory/transfers/new')));
    await settle();
    expect(field('To branch').value).toBe('');
    expect(field('Notes (optional)').value).toBe('');
    expect(field('Units to send').value).toBe('1');
    expect(host.textContent).toContain('From branch');
    expect(field('From branch').value).toBe('Jadra');
  });

  it('does not save the draft when Enter ends a product search', async () => {
    await fill();
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => { labelled('Search products').dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(true);
  });
});

describe('transfer actions', () => {
  const confirmInDialog = () => [...document.querySelectorAll('[role="dialog"] button')].find((item) => item.textContent?.trim() === 'Confirm goods have left')!;

  it('checks stock, asks to confirm the goods left, and sends once', async () => {
    post.mockImplementation(() => new Promise(() => undefined));
    await mount('/inventory/transfers/t1');
    await clickTwice(button('Send goods'));
    expect(post).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('5 available / 2 requested');
    await clickTwice(confirmInDialog());
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/inventory/transfers/t1/send');
  });

  it('does not offer to confirm when the source is short', async () => {
    available = 1;
    await mount('/inventory/transfers/t1');
    await click(button('Send goods'));
    expect(host.textContent).toContain('1 available / 2 requested');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('needs a count for every line, and an admin with a reason for a shortage', async () => {
    stored = [transfer({ status: 'SENT' })];
    auth.role = 'EMPLOYEE';
    await mount('/inventory/transfers/t1', jadra);
    expect((button('Confirm receipt') as HTMLButtonElement).disabled).toBe(true);
    await type(labelled('Received: Fan'), '1');
    await type(field('Reason for shortage'), 'Box was open');
    expect((button('Confirm receipt') as HTMLButtonElement).disabled).toBe(true);
    expect(button('Cancel transfer')).toBeUndefined();
  });

  it('receives once however fast it is pressed and keeps the counts when it fails', async () => {
    stored = [transfer({ status: 'SENT' })];
    post.mockRejectedValue(rejected('This transfer changed'));
    await mount('/inventory/transfers/t1', jadra);
    await type(labelled('Received: Fan'), '2');
    await clickTwice(button('Confirm receipt'));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/inventory/transfers/t1/receive', { items: [{ lineId: 'l1', receivedQuantity: 2, shortQuantity: 0 }], shortReason: '' });
    expect(host.textContent).toContain('This transfer changed');
    expect(labelled('Received: Fan').value).toBe('2');
  });

  it('cancels once with a reason, and keeps the reason when it fails', async () => {
    post.mockRejectedValue(rejected('Only a draft can be cancelled'));
    await mount('/inventory/transfers/t1');
    await click(button('Cancel transfer'));
    const dialog = () => document.querySelector('[role="dialog"]')!;
    await type(field('Cancellation reason'), 'Not needed');
    await clickTwice([...dialog().querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Confirm cancellation')!);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/inventory/transfers/t1/cancel', { reason: 'Not needed' });
    expect(dialog().textContent).toContain('Only a draft can be cancelled');
    expect(field('Cancellation reason').value).toBe('Not needed');
  });

  it('offers the destination nothing on a draft', async () => {
    await mount('/inventory/transfers/t1', jadra);
    expect(button('Send goods')).toBeUndefined();
    expect(button('Cancel transfer')).toBeUndefined();
  });
});
