// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';
import { BranchScopeContext } from '../branches/scope/BranchScopeProvider';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../services/api', () => ({ api: { get, post } }));

import { SupplierLedgerPage } from '../../pages/suppliers/SupplierLedgerPage';
import { SupplierProfilePage } from '../../pages/suppliers/SupplierProfilePage';
import { SupplierStatementPage } from '../../pages/suppliers/SupplierStatementPage';
import { SuppliersPage } from '../../pages/suppliers/SuppliersPage';

const branch = (id: string, name: string) => ({ id, name, code: id, isActive: true, address: null, phone: null });
const barja = branch('b1', 'Barja');
const jadra = branch('b2', 'Jadra');
const supplier = (n: number) => ({
  id: `s${n}`, name: `Supplier ${String(n).padStart(2, '0')}`, phone: `7000000${n}`, companyName: null, secondaryPhone: null, email: null, notes: null,
  isActive: true, archivedAt: null, archivedReason: null, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', balance: '10.00', branchId: 'b1',
});
const entry = (n: number, type: 'SUPPLIER_DEBT' | 'SUPPLIER_PAYMENT' | 'SUPPLIER_CREDIT') => ({
  id: `${type}-${n}`, supplierId: 's1', supplier: supplier(1), type, direction: type === 'SUPPLIER_DEBT' ? 'INCREASE_OWED' : 'DECREASE_OWED',
  amount: '10.00', transactionDate: '2026-12-01', description: `${type} entry ${n}`, reference: null, notes: null, status: 'ACTIVE',
  removedAt: null, removedReason: null, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z',
  createdBy: { id: 'a', fullName: 'Admin', username: 'admin' }, currency: 'USD',
});

let host: HTMLDivElement;
let root: Root;
let downloads: Blob[];
let stored: ReturnType<typeof entry>[];
let printed: number;

type Params = { page: number; pageSize: number; type?: string };
const page = <T,>(rows: T[], params: Params) => rows.slice((params.page - 1) * params.pageSize, params.page * params.pageSize);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  downloads = [];
  printed = 0;
  // 12 bills then 11 payments: a payments register filtered in the browser would be empty on page one.
  stored = [
    ...Array.from({ length: 12 }, (_, i) => entry(i + 1, 'SUPPLIER_DEBT')),
    ...Array.from({ length: 11 }, (_, i) => entry(i + 1, 'SUPPLIER_PAYMENT')),
    entry(1, 'SUPPLIER_CREDIT'),
  ];
  URL.createObjectURL = vi.fn((blob: Blob) => { downloads.push(blob); return 'blob:x'; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  window.print = vi.fn(() => { printed = document.querySelectorAll('tbody tr').length; window.dispatchEvent(new Event('afterprint')); });
  get.mockImplementation(async (url: string, options?: { params: Params }) => {
    if (url === '/supplier-ledger') {
      const params = options!.params;
      const matches = stored.filter((row) => !params.type || row.type === params.type);
      return { data: { data: {
        summary: { totalOwed: '120.00', totalPaid: '110.00', totalCredit: '10.00', balance: '0.00', transactionCount: matches.length, basis: 'filtered' },
        items: page(matches, params),
        pagination: { page: params.page, pageSize: params.pageSize, total: matches.length, totalPages: Math.ceil(matches.length / params.pageSize) },
      } } };
    }
    if (url === '/suppliers') {
      const params = options!.params;
      const all = Array.from({ length: 21 }, (_, i) => supplier(i + 1));
      return { data: { data: page(all, params), meta: { pagination: { page: params.page, pageSize: params.pageSize, totalItems: 21, totalPages: Math.ceil(21 / params.pageSize) } } } };
    }
    if (url === '/suppliers/s1') return { data: { data: supplier(1) } };
    if (url === '/suppliers/s1/statement') return { data: { data: {
      currency: 'USD', supplier: supplier(1), range: { from: '2026-01-01', to: '2026-01-31' }, openingBalance: '0.00', closingBalance: '0.00', entries: [],
    } } };
    return { data: { data: [], meta: { pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 0 } } } };
  });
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
const Location = () => { const at = useLocation(); return <output data-testid="at" hidden>{at.pathname + at.search}</output>; };
const address = () => host.querySelector('[data-testid="at"]')!.textContent;

function tree(client: QueryClient, selected: typeof barja, url: string): ReactNode {
  const user = { id: 'a', username: 'u', fullName: 'User', role: 'ADMIN' as const };
  return <QueryClientProvider client={client}>
    <AuthContext.Provider value={{ user, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
      <BranchScopeContext.Provider value={{ ready: true, branches: [barja, jadra], selectedBranch: selected, selection: { kind: 'branch', branchId: selected.id }, select: () => undefined }}>
        <MemoryRouter initialEntries={[url]}>
          <Location />
          <Routes>
            <Route path="/suppliers" element={<SuppliersPage />} />
            <Route path="/suppliers/:id" element={<SupplierProfilePage />} />
            <Route path="/suppliers/:id/statement" element={<SupplierStatementPage />} />
            <Route path="/supplier-ledger" element={<SupplierLedgerPage />} />
          </Routes>
        </MemoryRouter>
      </BranchScopeContext.Provider>
    </AuthContext.Provider>
  </QueryClientProvider>;
}
async function open(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(tree(client, barja, url)));
  await settle();
  return client;
}
const button = (name: string) => [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === name || item.getAttribute('aria-label') === name)!;
const press = async (name: string) => { await act(async () => button(name).click()); await settle(); };
const rows = () => host.querySelectorAll('tbody tr').length;
const ledgerCalls = () => get.mock.calls.filter(([url]) => url === '/supplier-ledger').map(([, options]) => (options as { params: Params }).params);

describe('supplier ledger registers', () => {
  it('asks the server for each register, so the separation covers every page', async () => {
    await open('/supplier-ledger');
    expect(ledgerCalls().at(-1)).toMatchObject({ type: 'SUPPLIER_DEBT', page: 1, pageSize: 10 });
    await press('Page 2');
    expect(rows()).toBe(2);
    await press('Payments / الدفعات');
    // Changing register starts again at page one.
    expect(ledgerCalls().at(-1)).toMatchObject({ type: 'SUPPLIER_PAYMENT', page: 1 });
    expect(rows()).toBe(10);
    expect(host.textContent).not.toContain('SUPPLIER_DEBT entry');
    await press('All entries / كل الحركات');
    expect(ledgerCalls().at(-1)?.type).toBeUndefined();
  });

  it('exports and prints every row of the register, not the page on screen', async () => {
    await open('/supplier-ledger');
    await press('Payments / الدفعات');
    await press('Export');
    await press('Export CSV (Excel)');
    const csv = await downloads[0]!.text();
    expect(csv.match(/SUPPLIER_PAYMENT entry/g)).toHaveLength(11);
    expect(csv).not.toContain('SUPPLIER_DEBT entry');
    await press('Print');
    expect(printed).toBe(11);
    expect(rows()).toBe(10);
  });
});

describe('supplier ledger details', () => {
  it('exports the effect as plain words a spreadsheet shows as they are', async () => {
    await open('/supplier-ledger');
    await press('All entries / كل الحركات');
    await press('Export');
    await press('Export CSV (Excel)');
    const csv = await downloads[0]!.text();
    expect(csv).toContain(',Increases owed,');
    expect(csv).toContain(',Reduces owed,');
    expect(csv).not.toContain("'");
  });

  it('drops the chosen supplier on a branch switch, and Add asks for one of the new branch', async () => {
    const answer = get.getMockImplementation()!;
    let listed = supplier(1);
    get.mockImplementation(async (url: string, options?: { params: Params }) => (url === '/suppliers'
      ? { data: { data: [listed], meta: { pagination: { page: 1, pageSize: 100, totalItems: 1, totalPages: 1 } } } }
      : answer(url, options)));
    sessionStorage.setItem('homeconnect.list.a.supplier-ledger', JSON.stringify({
      scope: JSON.stringify({ branch: 'b1' }), query: { filters: { register: 'payments', supplierId: 's1' } },
    }));
    const client = await open('/supplier-ledger');
    expect(ledgerCalls().at(-1)).toMatchObject({ supplierId: 's1' });
    const choice = () => host.querySelector<HTMLSelectElement>('[aria-label="Supplier for a new entry"]')!;
    const choose = async (id: string) => {
      await act(async () => { choice().value = id; choice().dispatchEvent(new Event('change', { bubbles: true })); });
      await settle();
    };
    await choose('s1');
    listed = supplier(2);
    await act(async () => root.render(tree(client, jadra, '/supplier-ledger')));
    await act(async () => { await client.resetQueries(); });
    await settle();
    // The register stays; the Barja supplier does not.
    expect(ledgerCalls().at(-1)?.type).toBe('SUPPLIER_PAYMENT');
    expect(ledgerCalls().at(-1)).not.toHaveProperty('supplierId', 's1');
    expect(choice().value).toBe('');
    await press('Add Payment / إضافة دفعة');
    await choose('s2');
    expect(document.querySelector('[role=dialog]')).toBeNull();
    await press('Add Payment / إضافة دفعة');
    expect(document.querySelector('[role=dialog]')!.textContent).toContain('Supplier 02');
  });
});

describe('supplier list', () => {
  it('pages, exports and prints all 21 suppliers', async () => {
    await open('/suppliers');
    expect(rows()).toBe(10);
    await press('Page 3');
    expect(rows()).toBe(1);
    await press('Export');
    await press('Export CSV (Excel)');
    expect((await downloads[0]!.text()).match(/Supplier \d\d/g)).toHaveLength(21);
    await press('Print');
    expect(printed).toBe(21);
  });
});

describe('supplier profile', () => {
  const type = async (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); await settle(); };
  const field = (label: string) => [...document.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!.querySelector('input')!;
  const dialog = () => document.querySelector('[role="dialog"]');

  it('asks before Escape drops a half-filled bill, and Escape there keeps it', async () => {
    await open('/suppliers/s1');
    await press('New bill');
    await type(field('Receipt / invoice no.'), 'INV-9');
    await escape();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await escape();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(field('Receipt / invoice no.').value).toBe('INV-9');
    await press('Close dialog');
    await press('Confirm');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(dialog()).toBeNull();
  });

  it('closes an untouched bill at once', async () => {
    await open('/suppliers/s1');
    await press('New bill');
    await escape();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    expect(dialog()).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('keeps Enter in a product search from saving the bill', async () => {
    await open('/suppliers/s1');
    await press('New bill');
    const search = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="search"]')!;
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => { search.dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  it('leaves for the list when the branch changes, so an open bill cannot keep old stock', async () => {
    const client = await open('/suppliers/s1');
    await press('New bill');
    await act(async () => root.render(tree(client, jadra, '/suppliers/s1')));
    await settle();
    expect(address()).toBe('/suppliers');
    expect(document.body.textContent).not.toContain('Add Supplier Purchase');
  });
});

describe('supplier statement', () => {
  const asked = () => get.mock.calls.filter(([url]) => url === '/suppliers/s1/statement').map(([, options]) => (options as { params: unknown }).params);

  it('reads the range from the address and writes a new one back', async () => {
    await open('/suppliers/s1/statement?from=2026-01-01&to=2026-01-31');
    expect(asked().at(-1)).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    const [, to] = host.querySelectorAll<HTMLInputElement>('input[type="date"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(to, '2026-02-28');
      to!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('Apply / تطبيق');
    expect(address()).toBe('/suppliers/s1/statement?from=2026-01-01&to=2026-02-28');
    expect(asked().at(-1)).toEqual({ from: '2026-01-01', to: '2026-02-28' });
  });
});
