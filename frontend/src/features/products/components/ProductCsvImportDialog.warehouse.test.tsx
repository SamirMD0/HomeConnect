// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BranchScopeContext } from '../../branches/scope/BranchScopeProvider';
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
vi.mock('../../inventory/warehouses/places', async (original) => {
  const actual = await original<typeof import('../../inventory/warehouses/places')>();
  return { ...actual, usePlaces: () => actual.knownPlaces({ branchId: 'b1', branchName: 'Saida', total: 0, shopFloor: 0, warehouses: [{ id: 'w1', name: 'Store A', quantity: 0 }] }) };
});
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

const organizedRow = (overrides: Record<string, unknown>) => ({
  rowNumber: 1, family: 'Home Appliances', externalCode: 'AC12', description: 'Midea Split AC 12000 BTU - AC12', brand: 'Midea',
  quantity: 2, costUsd: null, issues: [], conflicts: [], matches: [], status: 'READY', layout: 'ORGANIZED',
  categoryCandidates: ['Split Air Conditioners', 'Heating & Cooling', 'Home Appliances'],
  costMissing: true, matchBucket: 'NEW', suggestedDecision: null, ...overrides,
});
const rows = [
  organizedRow({
    status: 'CONFLICT', matchBucket: 'SAME',
    conflicts: [{ kind: 'MODEL', productId: 'p1', message: 'A product with the same brand and model already exists' }],
    matches: [{ id: 'p1', sku: 'HC-1', name: 'Midea AC', model: 'AC12', brand: 'Midea', isActive: true, trackStock: true, stockQuantity: 3, hasOpeningBalance: true, bucket: 'SAME', reasons: ['Same brand and model'], unassignedQuantity: 0, branchStock: [{ branchId: 'b1', quantity: 10, counted: true, warehouses: [{ id: 'w1', quantity: 2 }] }] }],
    suggestedDecision: { action: 'MERGE', targetProductId: 'p1', inventoryAction: 'KEEP' },
  }),
  organizedRow({
    rowNumber: 2, externalCode: 'HRF', description: 'Haier Refrigerator - HRF', status: 'INVALID', quantity: 0, fileQuantity: '-1',
    issues: ['Quantity must be a whole number between 0 and 100,000'], quantityFixable: true, reviewStatus: 'Needs review', reviewNotes: 'Check stock',
  }),
];
const preview = {
  id: 'draft', layout: 'ORGANIZED', rows, previousCommittedImport: null, categoryMappings: {},
  counts: { total: 2, quantity: 2, ready: 0, conflicts: 1, invalid: 1, costMissing: 2, needsReview: 1, buckets: { same: 1, possible: 0, different: 0, new: 1 } },
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  createImport.mockResolvedValue(preview);
  updateImport.mockImplementation(async ({ categoryMappings }) => ({ ...preview, categoryMappings }));
  commitImport.mockResolvedValue({ summary: { created: 0, merged: 1 } });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((element) => element.textContent === text)!;
const selectWith = (option: string) =>
  [...container.querySelectorAll('select')].find((select) => [...select.options].some((item) => item.text === option))!;

it('sends the warehouse the file’s quantities are in, and none while the shop floor is chosen', async () => {
  const scope = { ready: true, branches: [], selection: { kind: 'branch' as const, branchId: 'b1' }, selectedBranch: { id: 'b1', name: 'Saida' }, select: () => undefined };
  act(() => root.render(<BranchScopeContext.Provider value={scope as never}><ProductCsvImportDialog open onClose={() => {}} /></BranchScopeContext.Provider>));
  const fileInput = container.querySelector('input[type=file]')!;
  Object.defineProperty(fileInput, 'files', { value: [{ name: 'INV_organized.csv', text: async () => 'csv' }] });
  act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => button('Read CSV').click());
  act(() => {
    const select = selectWith('Exclude this row');
    select.value = 'EXCLUDE';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

  commitImport.mockRejectedValueOnce(new Error('offline'));
  await act(async () => button('Import products').click());
  expect(commitImport.mock.calls[0]![0]).not.toHaveProperty('warehouseId');

  act(() => {
    const place = selectWith('Shop floor (0)') ?? selectWith('Shop floor');
    place.value = 'w1';
    place.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('replaces the count of this warehouse only');
  expect(container.textContent).toContain('CSV quantities replace the count of Store A only');
  expect(container.textContent).toContain('2 of them in Store A');
  act(() => button('Change Store A to 2 (branch 10)').click());
  expect(container.textContent).toContain('Store A: 2 → 2');
  await act(async () => button('Import products').click());
  expect(commitImport.mock.calls[1]![0]).toMatchObject({ warehouseId: 'w1', decisions: expect.arrayContaining([expect.objectContaining({ rowNumber: 1, expectedStock: expect.objectContaining({ quantity: 10, warehouseQuantity: 2 }) })]) });
});
