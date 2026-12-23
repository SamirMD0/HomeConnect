// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../../../context/AuthContext';
import { BranchScopeProvider, useBranchScope, type BranchScopeContextValue } from './BranchScopeProvider';
import { getBranchScopeHeader } from './branch-scope-store';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../services/api', () => ({ api: { get, post: vi.fn(), patch: vi.fn() } }));
vi.mock('../../scanner/hooks/useScannerEvents', () => ({ useScannerEvents: vi.fn() }));
vi.mock('../branches', () => ({
  branchesApi: { accessible: async () => [{ id: 'b1', name: 'Barja', code: 'B', isActive: true }, { id: 'b2', name: 'Jadra', code: 'J', isActive: true }] },
}));
vi.mock('../../pricing-card/components/CanonicalSpecEditor', () => ({ CanonicalSpecEditor: () => null }));

import { InventoryPage } from '../../../pages/inventory/InventoryPage';
import { InlineProductEditor } from '../../pricing-card/components/InlineProductEditor';
import { ProductPicker } from '../../products/components/ProductPicker';

/** The same product, holding 111 units in Barja and 222 in Jadra. */
const product = () => ({
  id: 'p1', sku: 'HC-1', name: 'Fan', model: 'F-1', barcode: null, trackStock: true, isActive: true, stockStatus: 'IN_STOCK',
  specifications: [], specificationNotes: null, stockQuantity: getBranchScopeHeader() === 'b2' ? 222 : 111,
});
/** Rows the product list answers with: none stands for a search that no longer finds the chosen product. */
let listed = true;

let host: HTMLDivElement;
let root: Root;
const scope: { select?: BranchScopeContextValue['select'] } = {};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  listed = true;
  get.mockImplementation(async (url: string) => {
    if (url === '/products/p1') return { data: { data: product() } };
    const items = url === '/products' && listed ? [product()] : [];
    if (url === '/inventory/summary') return { data: { data: {} } };
    return { data: { data: items, meta: { pagination: { page: 1, pageSize: 10, totalItems: items.length, totalPages: items.length } } } };
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  get.mockReset();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
function Page({ children }: { children: ReactNode }) {
  const { ready, select } = useBranchScope();
  useEffect(() => { scope.select = select; }, [select]);
  return ready ? children : null;
}
async function mount(node: ReactNode) {
  const user = { id: 'a', username: 'admin', fullName: 'Admin', role: 'ADMIN' as const };
  await act(async () => root.render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={{ user, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
        <BranchScopeProvider><MemoryRouter><Page>{node}</Page></MemoryRouter></BranchScopeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  ));
  await settle();
  await switchTo('b1');
}
async function switchTo(branchId: string) {
  await act(async () => scope.select!({ kind: 'branch', branchId }));
  await settle();
}

it('shows the stock of the branch named in the list heading', async () => {
  await mount(<InventoryPage />);
  expect(host.textContent).toContain('Quantity · Barja');
  expect(host.textContent).toContain('111');
  await switchTo('b2');
  expect(host.textContent).toContain('Quantity · Jadra');
  expect(host.textContent).toContain('222');
  expect(host.textContent).not.toContain('111');
});

it('keeps the chosen product after a switch, with the new branch\'s stock', async () => {
  const onSelect = vi.fn();
  await mount(<ProductPicker english selectedProductId="p1" onSelect={onSelect} />);
  await act(async () => [...host.querySelectorAll('button')].find((item) => item.textContent?.includes('111 in stock'))!.click());
  expect(onSelect).toHaveBeenCalledTimes(1);
  listed = false;
  await switchTo('b2');
  expect(host.textContent).toContain('Fan');
  expect(host.textContent).toContain('In stock: 222');
  expect(host.textContent).not.toContain('111');
  expect(onSelect).toHaveBeenCalledTimes(1);
});

it('keeps what was typed in the product editor after a switch', async () => {
  await mount(<InlineProductEditor productId="p1" />);
  const name = () => [...host.querySelectorAll('input')].find((item) => item.value.startsWith('Fan'))!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name(), 'Fan 40cm');
    name().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await switchTo('b2');
  expect(name().value).toBe('Fan 40cm');
});
