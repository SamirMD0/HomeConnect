// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';

const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../services/api', () => ({
  api: { get: vi.fn(() => new Promise(() => undefined)), post: vi.fn() },
}));
vi.mock('./api/products.api', async (original) => {
  const actual = await original<typeof import('./api/products.api')>();
  return { ...actual, productsApi: { ...actual.productsApi, list } };
});

import { ProductsPage } from '../../pages/products/ProductsPage';

/** A catalogue of `totalItems` products; a page past the end has no rows, as the server answers. */
const answer = (totalItems: number) => async (filters: { page?: number; pageSize?: number }) => {
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 10;
  const count = Math.max(0, Math.min(pageSize, totalItems - (page - 1) * pageSize));
  return {
    items: Array.from({ length: count }, (_, index) => ({
      id: `p${page}-${index}`, sku: `HC-${page}-${index}`, name: `Product ${page}-${index}`, isActive: true,
      trackStock: false, stockStatus: 'NOT_TRACKED', images: [],
    })),
    pagination: { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) },
  };
};

let host: HTMLDivElement;
let root: Root;
function Probe() {
  return <output>{useLocation().search}</output>;
}
const urlParams = () => new URLSearchParams(host.querySelector('output')!.textContent!);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  list.mockReset();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

async function mount(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 'a', username: 'admin', fullName: 'Admin', role: 'ADMIN' }, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
        <MemoryRouter initialEntries={[url]}><ProductsPage /><Probe /></MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  ));
  await settle();
}

it('moves a page past the end to the last page, keeping the other URL parameters', async () => {
  list.mockImplementation(answer(10));
  await mount('/products?page=2&brand=Kozano&sortBy=name&view=table');
  await settle();
  const params = urlParams();
  expect(params.get('page')).toBe('1');
  expect(params.get('brand')).toBe('Kozano');
  expect(params.get('sortBy')).toBe('name');
  expect(params.get('view')).toBe('table');
  expect(host.textContent).toContain('Product 1-0');
});

it('leaves the page alone while the count is still loading', async () => {
  list.mockImplementation(() => new Promise(() => undefined));
  await mount('/products?page=3');
  expect(urlParams().get('page')).toBe('3');
});

it('leaves a valid page alone', async () => {
  list.mockImplementation(answer(25));
  await mount('/products?page=3');
  expect(urlParams().get('page')).toBe('3');
});
