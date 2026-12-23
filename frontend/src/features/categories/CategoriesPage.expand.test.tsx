// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';
import { CategoriesPage } from '../../pages/products/CategoriesPage';
import { categoriesApi, type Category } from './categories';

const base = { isActive: true, assignable: false, productCount: 0, childCount: 0 };
const rows: Category[] = [
  { ...base, id: 'a', name: 'Home', parentId: null, path: 'Home', level: 1, childCount: 1 },
  { ...base, id: 'b', name: 'Kitchen', parentId: 'a', path: 'Home → Kitchen', level: 2, childCount: 1 },
  { ...base, id: 'c', name: 'Cookers', parentId: 'b', path: 'Home → Kitchen → Cookers', level: 3, assignable: true, productCount: 2 },
];

function mount(data: Category[]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['categories'], data);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={{ user: { id: 'a', username: 'admin', fullName: 'Admin', role: 'ADMIN' }, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
          <MemoryRouter><CategoriesPage /></MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>
    )
  );
  return { container, root };
}
let mounted: ReturnType<typeof mount> | undefined;
afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  vi.unstubAllGlobals();
});

it('starts with families only, opens a row on demand and always calls level 2 a sub-family', () => {
  mounted = mount(rows);
  const { container } = mounted;
  expect(container.textContent).toContain('Home');
  expect(container.textContent).not.toContain('Kitchen');
  act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Toggle Home"]')!.click());
  expect(container.textContent).toContain('2 · Sub-family');
  expect(container.textContent).not.toContain('2 · Category');
  expect(container.textContent).not.toContain('Cookers');
  act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Expand all')!.click());
  expect(container.textContent).toContain('3 · Category');
});

it('a search opens its matches, and Delete cannot run for a category in use', () => {
  mounted = mount(rows);
  const { container } = mounted;
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Search categories"]')!;
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, 'cook');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.textContent).toContain('Cookers');
  act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Actions for Home"]')!.click());
  const del = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'Delete')!;
  expect(del.getAttribute('aria-disabled')).toBe('true');
  expect(del.title).toContain('In-use categories cannot be deleted');
  act(() => del.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('adds a sub-family under the chosen family with the same request as before', async () => {
  const create = vi.spyOn(categoriesApi, 'create').mockResolvedValue(undefined as never);
  mounted = mount(rows);
  const { container } = mounted;
  act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Actions for Home"]')!.click());
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'Add sub-family')!.click());
  const name = document.querySelector<HTMLInputElement>('[role="dialog"] input[maxlength="120"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, ' Laundry ');
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Save category')!.click());
  expect(create).toHaveBeenCalledWith({ name: 'Laundry', parentId: 'a', isActive: true });
  create.mockRestore();
});
