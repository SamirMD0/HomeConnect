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
    matches: [{ id: 'p1', sku: 'HC-1', name: 'Midea AC', model: 'AC12', brand: 'Midea', isActive: true, trackStock: true, stockQuantity: 3, hasOpeningBalance: true, bucket: 'SAME', reasons: ['Same brand and model'] }],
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

it('maps organized categories through the fallback chain, marks missing cost, and resolves an invalid row', async () => {
  act(() => root.render(<ProductCsvImportDialog open onClose={() => {}} />));
  const fileInput = container.querySelector('input[type=file]')!;
  Object.defineProperty(fileInput, 'files', { value: [{ name: 'INV_organized.csv', text: async () => 'csv' }] });
  act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => button('Read CSV').click());

  // "Split Air Conditioners" and "Heating & Cooling" do not exist; the guessed type does.
  expect(updateImport).toHaveBeenCalledWith({
    id: 'draft',
    categoryMappings: { 'csv:Split Air Conditioners > Heating & Cooling > Home Appliances': 'ac' },
  });
  expect(container.textContent).toContain('Cost missing');
  expect(container.textContent).toContain('Needs review: Check stock');
  expect(container.querySelector('[data-testid=import-buckets]')?.textContent).toContain('1 same product');
  expect(container.textContent).toContain('the file says -1');

  expect(button('Import products').disabled).toBe(true);
  act(() => {
    const select = selectWith('Exclude this row');
    select.value = 'EXCLUDE';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(button('Import products').disabled).toBe(false);
  await act(async () => button('Import products').click());
  expect(commitImport).toHaveBeenCalledWith({
    id: 'draft',
    decisions: [
      { rowNumber: 1, action: 'MERGE', targetProductId: 'p1', inventoryAction: 'KEEP' },
      { rowNumber: 2, action: 'EXCLUDE' },
    ],
  });
});

it('asks beside each uncounted product whether to count it, keeps it linked, and shows a refusal on its row', async () => {
  const uncounted = { ...rows[0], quantity: 4, suggestedDecision: { action: 'MERGE', targetProductId: 'p1', inventoryAction: 'OPEN_BRANCH' },
    matches: [{ ...(rows[0].matches as object[])[0], unassignedQuantity: 9, branchStock: [{ branchId: 'jadra', quantity: 5, counted: true }] }] };
  const draft = { ...preview, rows: [uncounted] };
  createImport.mockResolvedValue(draft);
  updateImport.mockImplementation(async ({ categoryMappings }) => ({ ...draft, categoryMappings }));
  const barja = { id: 'barja', name: 'Barja', isActive: true };
  act(() => root.render(
    <BranchScopeContext.Provider value={{ selectedBranch: barja, branches: [barja], selection: { kind: 'branch', branchId: 'barja' }, ready: true, select: () => {} } as never}>
      <ProductCsvImportDialog open onClose={() => {}} />
    </BranchScopeContext.Provider>
  ));
  const fileInput = container.querySelector('input[type=file]')!;
  Object.defineProperty(fileInput, 'files', { value: [{ name: 'INV_organized.csv', text: async () => 'csv' }] });
  act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => button('Read CSV').click());

  const question = () => container.querySelector('[data-testid=stock-question-1]')!;
  expect(question().textContent).toContain('Not counted in Barja yet. Old count: 9 (in no branch). File: 4. Count it now?');
  expect(button('Place 9 unassigned here and count 4').getAttribute('aria-pressed')).toBe('false');
  expect(button('Import products').disabled).toBe(true);
  act(() => button('Place unassigned stock for all pending rows in Barja').click());
  expect(button('Import products').disabled).toBe(false);
  act(() => button('Skip this product').click());
  expect(question().textContent).toContain('Linked to Midea AC');
  act(() => button('Place 9 unassigned here and count 4').click());
  commitImport.mockRejectedValueOnce(Object.assign(new Error('x'), { isAxiosError: true, response: { status: 409, data: { error: { message: 'Row 1: Stock changed' } } } }));
  await act(async () => button('Import products').click());
  expect(commitImport).toHaveBeenCalledWith({ id: 'draft', decisions: [{ rowNumber: 1, action: 'MERGE', targetProductId: 'p1', inventoryAction: 'OPEN_BRANCH', placeUnassignedIn: 'barja', expectedStock: { branchId: 'barja', quantity: 0, counted: false, unassignedQuantity: 9 } }] });
  expect(container.querySelector('#import-row-1 [role=alert]')?.textContent).toBe('Stock changed');
});

it('selects all ready rows and sends a bulk brand edit without changing CSV codes', async () => {
  const ready = [1,2,3].map(rowNumber => organizedRow({ rowNumber, externalCode: 'CSV' + rowNumber }));
  createImport.mockResolvedValue({ ...preview, rows: ready });
  updateImport.mockResolvedValue({ ...preview, rows: ready });
  act(() => root.render(<ProductCsvImportDialog open onClose={() => {}} />));
  const fileInput = container.querySelector('input[type=file]')!;
  Object.defineProperty(fileInput, 'files', { value: [{ name: 'test.csv', text: async () => 'test' }] });
  act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => button('Read CSV').click());
  act(() => button('Select all filtered').click());
  const input = container.querySelector<HTMLInputElement>('[role=combobox]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'TCL');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => button('Set brand').click());
  expect(button('Import products').disabled).toBe(true);
  await act(async () => button('Save edits and re-check').click());
  expect(updateImport).toHaveBeenLastCalledWith(expect.objectContaining({
    rowEdits: [1,2,3].map(rowNumber => ({ rowNumber, brand: 'TCL' })),
  }));
});

it('takes only the quantity of a product already counted here, and never asks for its category', async () => {
  const existing = { ...rows[0], quantity: 4, suggestedDecision: { action: 'MERGE', targetProductId: 'p1', inventoryAction: 'OPEN_BRANCH' },
    conflicts: [...(rows[0].conflicts as object[]), { kind: 'CATEGORY', message: 'Choose a category mapping for Unknown' }],
    matches: [{ ...(rows[0].matches as object[])[0], unassignedQuantity: 0, branchStock: [{ branchId: 'barja', quantity: 7, counted: true }] }] };
  const draft = { ...preview, rows: [existing] };
  createImport.mockResolvedValue(draft);
  updateImport.mockImplementation(async ({ categoryMappings }) => ({ ...draft, categoryMappings }));
  const barja = { id: 'barja', name: 'Barja', isActive: true };
  act(() => root.render(
    <BranchScopeContext.Provider value={{ selectedBranch: barja, branches: [barja], selection: { kind: 'branch', branchId: 'barja' }, ready: true, select: () => {} } as never}>
      <ProductCsvImportDialog open onClose={() => {}} />
    </BranchScopeContext.Provider>
  ));
  const fileInput = container.querySelector('input[type=file]')!;
  Object.defineProperty(fileInput, 'files', { value: [{ name: 'stock.csv', text: async () => 'csv' }] });
  act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => button('Read CSV').click());

  expect(container.textContent).toContain('7 → 4');
  expect(container.textContent).toContain('Not changed');
  expect(container.textContent).not.toContain('Choose a category mapping');
  expect(button('Save classifications and continue')).toBeUndefined();
  expect(button('Import products').disabled).toBe(false);
  await act(async () => button('Import products').click());
  expect(commitImport).toHaveBeenCalledWith({ id: 'draft', decisions: [{ rowNumber: 1, action: 'MERGE', targetProductId: 'p1', inventoryAction: 'RECONCILE',
    expectedStock: { branchId: 'barja', quantity: 7, counted: true, unassignedQuantity: 0 } }] });
});
