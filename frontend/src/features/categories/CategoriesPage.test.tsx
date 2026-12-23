import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';
import { CategoriesPage, categoryActions } from '../../pages/products/CategoriesPage';
import type { Category } from './categories';

const render = (role: 'ADMIN' | 'EMPLOYEE', rows: Category[]) => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['categories'], rows);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AuthContext.Provider
        value={{
          user: { id: 'admin', username: 'admin', fullName: 'Admin', role },
          accessToken: 'unused',
          isAuthenticated: true,
          isLoading: false,
          login: vi.fn(),
          logout: vi.fn(),
          updateUser: vi.fn(),
        }}
      >
        <MemoryRouter>
          <CategoriesPage />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
};
const row: Category = {
  id: 'c',
  name: 'Cookers',
  parentId: 'b',
  isActive: true,
  assignable: true,
  path: 'Home Appliances → Kitchen → Cookers',
  productCount: 2,
  childCount: 0,
  level: 3,
};
describe('English-only category management', () => {
  it('renders configurable nested categories and ADMIN maintenance controls in English', () => {
    const html = render('ADMIN', [row]);
    expect(html).toContain('Product categories');
    expect(html).toContain(row.path);
    expect(html).toContain('Add family');
    expect(html).toContain('Actions for Cookers');
    expect(html).toContain(`/products?categoryId=${row.id}`);
    expect(html).not.toMatch(/[\u0600-\u06ff]/);
  });
  it('counts descendants and labels only genuinely inactive ancestors', () => {
    const family = { ...row, id: 'a', level: 1, name: 'Home', parentId: null, childCount: 1, assignable: false, productCount: 3 };
    const sub = { ...family, level: 2, name: 'Kitchen', id: 'b', parentId: 'a', productCount: 4 };
    const html = render('ADMIN', [family, sub, row]);
    expect(html).toContain('>9</td>');
  });
  it('offers only what each level allows, and deletes only an empty category', () => {
    const run = { addSubFamily: vi.fn(), addCategory: vi.fn(), edit: vi.fn(), remove: vi.fn() };
    const menu = (over: Partial<Category>) => categoryActions({ ...row, ...over }, run);
    const labels = (over: Partial<Category>) => menu(over).map((item) => item.label);
    expect(labels({ level: 1 })).toEqual(['Add sub-family', 'Add category', 'Edit', 'Delete']);
    expect(labels({ level: 2 })).toEqual(['Add category', 'Edit', 'Delete']);
    expect(labels({ level: 3 })).toEqual(['Edit', 'Delete']);
    expect(menu({}).at(-1)).toMatchObject({ disabled: true, title: 'In-use categories cannot be deleted. Deactivate instead.' });
    expect(menu({ productCount: 0, childCount: 1 }).at(-1)).toMatchObject({ disabled: true });
    expect(menu({ productCount: 0 }).at(-1)).toMatchObject({ disabled: false, title: 'Delete empty category' });
  });
  it('allows employees to read without exposing category mutation controls', () => {
    const html = render('EMPLOYEE', [row]);
    expect(html).toContain(row.path);
    expect(html).not.toContain('Add family');
    expect(html).not.toContain('Actions for');
  });
  it('does not hardcode or seed example categories when settings are empty', () => {
    const html = render('ADMIN', []);
    expect(html).toContain('No categories yet');
    expect(html).not.toContain('Home Appliances');
    expect(html).not.toContain('Electronics');
  });
});
