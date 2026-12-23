// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';
import { brandActions, brandRows, BrandsPage } from '../../pages/products/BrandsPage';
import { pricingCardApi } from '../pricing-card/api/pricing-card.api';
import { productKeys } from './hooks/useProducts';
import type { ProductBrandSummary } from './types/product.types';

const brand = (canonical: string, productCount: number, spellings = [canonical]): ProductBrandSummary => ({
  canonical, productCount, spellings, spellingCounts: spellings.map((spelling) => ({ spelling, productCount })),
});
/** Two brands that share a prefix, and eleven more so the list has a second page. */
const brands = [
  brand('Geepas', 7), brand('Geepas Pro', 2), brand('Kozano', 20, ['Kozano', 'KOZANO']),
  ...Array.from({ length: 9 }, (_, index) => brand(`Zeta ${index}`, 1)),
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mount = async () => {
  vi.spyOn(pricingCardApi, 'brandLogos').mockResolvedValue([]);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(productKeys.brands(), brands);
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 'a', username: 'admin', fullName: 'Admin', role: 'ADMIN' }, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
        <MemoryRouter><BrandsPage /></MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  ));
};
const type = (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const button = (label: string) => [...document.querySelectorAll('button')].find((item) => item.textContent === label || item.getAttribute('aria-label') === label)!;

it('keeps brands that share a prefix apart, each with its own count and filter link', () => {
  const rows = brandRows(brands, 'geepas', 'name', 'asc');
  expect(rows.map((row) => [row.canonical, row.productCount])).toEqual([['Geepas', 7], ['Geepas Pro', 2]]);
  expect(brandRows(brands, 'KOZ', 'name', 'asc').map((row) => row.canonical)).toEqual(['Kozano']);
  expect(brandRows(brands, '', 'products', 'desc')[0].canonical).toBe('Kozano');
  const navigate = vi.fn();
  brandActions(rows[1], navigate, vi.fn())[0].onSelect!();
  expect(navigate).toHaveBeenCalledWith('/products?brand=Geepas%20Pro');
});

it('offers to fix spellings only where a brand has more than one', () => {
  const labels = (row: ProductBrandSummary) => brandActions(row, vi.fn(), vi.fn()).map((item) => item.label);
  expect(labels(brands[0])).toEqual(['View products']);
  expect(labels(brands[2])).toEqual(['View products', 'Fix spellings']);
});

it('pages ten brands at a time and returns to the first page on a search', async () => {
  await mount();
  expect(host.querySelectorAll('tbody tr')).toHaveLength(10);
  act(() => button('Page 2').click());
  expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  type(host.querySelector<HTMLInputElement>('input[aria-label="Search brands"]')!, 'geepas');
  expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(host.textContent).toContain('Geepas Pro');
});

it('refuses an existing brand name and saves a new one', async () => {
  const create = vi.spyOn(pricingCardApi, 'createBrandLogo').mockResolvedValue(undefined as never);
  await mount();
  await act(async () => button('Add brand').click());
  const name = document.querySelector<HTMLInputElement>('[role="dialog"] input[maxlength="120"]')!;
  type(name, 'geepaspro');
  expect(document.body.textContent).toContain('Brand already exists: Geepas Pro');
  expect(button('Save brand').disabled).toBe(true);
  type(name, ' Sanford ');
  await act(async () => button('Save brand').click());
  expect(create).toHaveBeenCalledWith({ displayName: 'Sanford' });
});
