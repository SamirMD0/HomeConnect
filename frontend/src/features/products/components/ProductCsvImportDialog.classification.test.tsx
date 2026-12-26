// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProductCsvImportDialog } from './ProductCsvImportDialog';

const { createImport, updateImport, commitImport, categories } = vi.hoisted(() => ({
  createImport: vi.fn(),
  updateImport: vi.fn(),
  commitImport: vi.fn(),
  categories: [
    {
      id: 'beauty',
      name: 'Beauty',
      parentId: null,
      isActive: true,
      assignable: false,
      childCount: 1,
    },
    {
      id: 'home',
      name: 'Home Appliances',
      parentId: null,
      isActive: true,
      assignable: false,
      childCount: 1,
    },
    {
      id: 'dryer',
      name: 'Hair Dryers',
      parentId: 'beauty',
      isActive: true,
      assignable: true,
      childCount: 0,
    },
    {
      id: 'ac',
      name: 'Air Conditioners',
      parentId: 'home',
      isActive: true,
      assignable: true,
      childCount: 0,
    },
  ],
}));
vi.mock('../../inventory/warehouses/places', async (original) => (await import('../../inventory/warehouses/no-warehouse.test-utils')).noWarehouse(await original()));
vi.mock('../../categories/categories', () => ({
  useCategories: () => ({ data: categories, refetch: async () => ({ data: categories }) }),
}));
vi.mock('../hooks/useProducts', () => ({
  useProductBrands: () => ({ data: [] }),
  useCreateProductImport: () => ({ isPending: false, mutateAsync: createImport }),
  useUpdateProductImport: () => ({ isPending: false, mutateAsync: updateImport }),
  useCommitProductImport: () => ({ isPending: false, mutateAsync: commitImport }),
}));
vi.mock('../../../components/ui/Modal', () => ({
  Modal: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  createImport.mockResolvedValue({
    id: 'draft',
    rows: [
      {
        rowNumber: 1,
        family: 'ELECTRONICS',
        description: 'DSP HAIR DRYER',
        externalCode: 'D1',
        productType: 'Hair Dryers',
        quantity: 1,
        issues: [],
        conflicts: [],
        matches: [],
      },
      {
        rowNumber: 2,
        family: 'BEAUTY',
        description: 'UNKNOWN PRODUCT',
        externalCode: 'U1',
        productType: null,
        quantity: 1,
        issues: [],
        conflicts: [],
        matches: [],
      },
    ],
  });
  updateImport.mockImplementation(async ({ categoryMappings }) => {
    const initial = await createImport();
    const rows = initial.rows.map((row: { rowNumber: number }) => ({
      ...row,
      categoryId: categoryMappings[row.rowNumber === 1 ? 'type:Hair Dryers' : 'row:2'],
      status:
        row.rowNumber === 1 || Object.prototype.hasOwnProperty.call(categoryMappings, 'row:2')
          ? 'READY'
          : 'CONFLICT',
      conflicts:
        row.rowNumber === 2 && !Object.prototype.hasOwnProperty.call(categoryMappings, 'row:2')
          ? [{ kind: 'CATEGORY' }]
          : [],
    }));
    return {
      ...initial,
      rows,
      categoryMappings,
      counts: {
        total: 2,
        quantity: 2,
        ready: rows.filter((row: { status: string }) => row.status === 'READY').length,
        conflicts: 0,
        invalid: 0,
      },
    };
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const button = (text: string) =>
  [...document.querySelectorAll('button')].find((element) => element.textContent === text)!;
const pickers = () => [...document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup=dialog][aria-label=Category]')];
const choose = (picker: HTMLButtonElement, ...path: string[]) => {
  act(() => picker.click());
  for (const name of path) {
    const option = [...document.querySelectorAll<HTMLButtonElement>('[data-option]')].find((element) =>
      element.textContent?.startsWith(name)
    );
    expect(option, name).toBeTruthy();
    act(() => option!.click());
  }
};

it('automatically assigns known products and restricts unidentified products to the chosen family', async () => {
  act(() => root.render(<ProductCsvImportDialog open onClose={() => {}} />));
  const fileInput = container.querySelector('input[type=file]')!;
  Object.defineProperty(fileInput, 'files', {
    value: [{ name: 'ALLPRODUCTS.csv', text: async () => 'csv' }],
  });
  act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => button('Read CSV').click());
  expect(updateImport).toHaveBeenCalledWith({
    id: 'draft',
    categoryMappings: { 'type:Hair Dryers': 'dryer' },
  });
  // One picker in the classification step, and one per CSV row in the table.
  expect(document.querySelectorAll('button[aria-haspopup=dialog][aria-label^="Category "]')).toHaveLength(2);
  expect(pickers()).toHaveLength(1);
  expect(pickers()[0].textContent).toContain('Choose a category');

  // Family first, then only that family's categories.
  act(() => pickers()[0].click());
  expect([...document.querySelectorAll('[data-option]')].map((el) => el.textContent?.trim())).toEqual(
    expect.arrayContaining(['Beauty', 'Home Appliances'])
  );
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[data-option]')].find((el) => el.textContent?.startsWith('Beauty'))!.click());
  const names = [...document.querySelectorAll('section[aria-label=Sub-families] [data-option]')].map((el) => el.textContent?.trim());
  expect(names).toEqual(['Hair Dryers']);
  act(() => document.querySelector<HTMLButtonElement>('section[aria-label=Sub-families] [data-option]')!.click());
  expect(button('Import products').disabled).toBe(true);
  await act(async () => button('Save classifications and continue').click());
  expect(button('Import products').disabled).toBe(false);

  // Browsing another family changes nothing until a category is chosen.
  choose(pickers()[0], 'Home Appliances');
  const home = [...document.querySelectorAll('section[aria-label=Sub-families] [data-option]')].map((el) => el.textContent?.trim());
  expect(home).toEqual(['Air Conditioners']);
  expect(button('Import products').disabled).toBe(false);
  act(() => document.querySelector<HTMLButtonElement>('section[aria-label=Sub-families] [data-option]')!.click());
  expect(button('Import products').disabled).toBe(true);
});
