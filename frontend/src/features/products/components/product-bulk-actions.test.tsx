// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductBulkResult } from '../types/product.types';

const { mutate, singleMutate, toast } = vi.hoisted(() => ({ mutate: vi.fn(), singleMutate: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn() }) }));
vi.mock('react-hot-toast', () => ({ default: toast }));
vi.mock('../hooks/useProducts', async (original) => ({
  ...(await original<typeof import('../hooks/useProducts')>()),
  useBulkProductAction: () => ({ mutate, isPending: false }),
  useArchiveProduct: () => ({ mutate: singleMutate, isPending: false }),
  useRestoreProduct: () => ({ mutate: singleMutate, isPending: false }),
}));
vi.mock('../../pricing-card/hooks/useRolloutMode', () => ({ useRolloutMode: () => ({ pricingCardEnabled: true, legacyEnabled: true }) }));

import { bulkMatchingBody } from '../api/products.api';
import { bulkMatchingFilters } from '../../../pages/products/ProductsPage';
import { bulkResultSummary } from '../utils/product-bulk';
import { ProductBulkActionDialog, type ProductBulkActionRequest } from './ProductBulkActionDialog';
import { ProductBulkActionsBar, type ProductBulkManage } from './ProductBulkActionsBar';
import { ProductArchiveDialog } from './ProductArchiveDialog';
import { ProductRestoreDialog } from './ProductRestoreDialog';
import type { Product } from '../types/product.types';

let host: HTMLDivElement;
let root: Root;
const render = async (node: React.ReactNode) => { await act(async () => { root.render(<MemoryRouter>{node}</MemoryRouter>); }); };
const text = () => document.body.textContent ?? '';
const button = (label: string) => {
  const found = Array.from(document.body.querySelectorAll('button')).find((element) => element.textContent?.includes(label));
  if (!found) throw new Error(`No button "${label}" in: ${text()}`);
  return found;
};
const click = async (label: string) => { await act(async () => { button(label).click(); }); };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

describe('bulk actions bar', () => {
  const manage = (patch: Partial<ProductBulkManage> = {}): ProductBulkManage => ({
    archived: false, totalMatching: 120, allMatching: false,
    onSelectAllMatching: vi.fn(), onSelectPageOnly: vi.fn(), onAction: vi.fn(), ...patch,
  });

  it('offers Archive selected on the active list and Delete selected on the archived list, admins only', async () => {
    await render(<ProductBulkActionsBar selectedIds={['a', 'b']} visibleIds={['a', 'b', 'c']} onClear={() => undefined} manage={manage()} />);
    expect(text()).toContain('Archive selected (2)');
    expect(text()).not.toContain('Delete selected');
    await render(<ProductBulkActionsBar selectedIds={['a', 'b']} visibleIds={['a', 'b', 'c']} onClear={() => undefined} manage={manage({ archived: true })} />);
    expect(text()).toContain('Delete selected (2)');
    // No manage block means the viewer is not an admin.
    await render(<ProductBulkActionsBar selectedIds={['a', 'b']} visibleIds={['a', 'b', 'c']} onClear={() => undefined} />);
    expect(text()).not.toContain('Archive selected');
    expect(text()).not.toContain('Delete selected');
  });

  it('says a ticked page is only this page, and offers every matching product with its count', async () => {
    const options = manage();
    await render(<ProductBulkActionsBar selectedIds={['a', 'b']} visibleIds={['a', 'b']} onClear={() => undefined} manage={options} />);
    expect(text()).toContain('Only the 2 ticked on this page.');
    await click('Select all 120 matching products');
    expect(options.onSelectAllMatching).toHaveBeenCalled();
  });

  it('counts every matching product once "all matching" is on, and hides printing', async () => {
    const options = manage({ allMatching: true });
    await render(<ProductBulkActionsBar selectedIds={['a', 'b']} visibleIds={['a', 'b']} onClear={() => undefined} manage={options} />);
    expect(text()).toContain('All 120 matching products selected');
    expect(text()).toContain('Archive selected (120)');
    expect(text()).not.toContain('Print');
    await click('Select this page only');
    expect(options.onSelectPageOnly).toHaveBeenCalled();
    await click('Archive selected (120)');
    expect(options.onAction).toHaveBeenCalled();
  });
});

describe('bulk action confirm', () => {
  const deleteRequest: ProductBulkActionRequest = { action: 'DELETE', target: { productIds: ['a', 'b', 'c'] }, count: 3 };

  it('asks a plain confirm with the count and that delete cannot be undone, with no reason or password', async () => {
    await render(<ProductBulkActionDialog request={deleteRequest} onClose={() => undefined} onDone={() => undefined} />);
    expect(text()).toContain('Delete 3 products?');
    expect(text()).toContain('can’t be undone');
    expect(document.body.querySelector('input, textarea')).toBeNull();
  });

  it('sends the selection, then shows what was done and which products were kept, and why', async () => {
    const result: ProductBulkResult = {
      action: 'DELETE', requested: 3, done: 1, doneIds: ['a'],
      kept: [{ id: 'b', name: 'Ceiling fan', sku: 'HC-2', reason: 'SALES_HISTORY' }, { id: 'c', name: 'Heater', sku: 'HC-3', reason: 'SALES_HISTORY' }],
      keptByReason: { SALES_HISTORY: 2 },
    };
    mutate.mockImplementation((_variables, options: { onSuccess: (value: ProductBulkResult) => void }) => options.onSuccess(result));
    const onDone = vi.fn();
    await render(<ProductBulkActionDialog request={deleteRequest} onClose={() => undefined} onDone={onDone} />);
    await click('Delete 3 products');
    expect(mutate).toHaveBeenCalledWith({ action: 'DELETE', target: { productIds: ['a', 'b', 'c'] } }, expect.any(Object));
    expect(onDone).toHaveBeenCalledWith(result);
    expect(text()).toContain('1 deleted, 2 kept: 2 have sales history');
    expect(text()).toContain('Ceiling fan');
    expect(text()).toContain('has sales history');
  });

  it('shows the server’s refusal, such as a list that changed since the count was shown', async () => {
    mutate.mockImplementation((_variables, options: { onError: (error: unknown) => void }) => options.onError({
      response: { status: 409, data: { success: false, error: { code: 'CONFLICT', message: 'The list changed: 118 products match now, not 120.' } } },
    }));
    const request: ProductBulkActionRequest = { action: 'ARCHIVE', target: { matching: { brand: 'Kozano' }, expectedCount: 120 }, count: 120 };
    await render(<ProductBulkActionDialog request={request} onClose={() => undefined} onDone={() => undefined} />);
    expect(text()).toContain('Archive 120 products?');
    await click('Archive 120 products');
    expect(text()).toContain('The list changed');
  });
});

describe('bulk helpers', () => {
  it('summarises a result as one sentence', () => {
    expect(bulkResultSummary({ action: 'ARCHIVE', requested: 4, done: 4, doneIds: [], kept: [], keptByReason: {} })).toBe('4 archived');
    expect(bulkResultSummary({
      action: 'DELETE', requested: 15, done: 12, doneIds: [],
      kept: [{ id: '1', name: null, sku: null, reason: 'SALES_HISTORY' }, { id: '2', name: null, sku: null, reason: 'SALES_HISTORY' }, { id: '3', name: null, sku: null, reason: 'STOCK_HISTORY' }],
      keptByReason: { SALES_HISTORY: 2, STOCK_HISTORY: 1 },
    })).toBe('12 deleted, 3 kept: 2 have sales history, 1 has stock or stock history');
  });

  it('repeats the list filters, without status, sort or paging, as the list endpoint reads them', () => {
    const matching = bulkMatchingFilters({ search: 'fan', isActive: false, brand: 'Kozano', hasBarcode: false, costMissing: undefined, sortBy: 'price', page: 3, pageSize: 50 });
    expect(matching).not.toHaveProperty('isActive');
    expect(matching).not.toHaveProperty('page');
    expect(bulkMatchingBody(matching)).toEqual({ search: 'fan', brand: 'Kozano', hasBarcode: 'false' });
    expect(bulkMatchingBody({ costMissing: true, stockStatus: 'LOW_STOCK' })).toEqual({ costMissing: 'true', stockStatus: 'LOW_STOCK' });
  });
});

describe('single archive and restore', () => {
  const product = { id: 'p1', name: 'Ceiling fan', isActive: true } as Product;

  it.each([
    ['archive', ProductArchiveDialog, 'Archive Ceiling fan?'],
    ['restore', ProductRestoreDialog, 'Restore Ceiling fan?'],
  ] as const)('%s is a plain confirm with no reason or password, and sends no reason', async (_name, Dialog, question) => {
    singleMutate.mockImplementation((_variables, options: { onSuccess: () => void }) => options.onSuccess());
    const onClose = vi.fn();
    await render(<Dialog product={product} onClose={onClose} />);
    expect(text()).toContain(question);
    expect(document.body.querySelector('input, textarea')).toBeNull();
    await act(async () => { document.body.querySelector('form')!.requestSubmit(); });
    expect(singleMutate).toHaveBeenCalledWith({ id: 'p1', input: {} }, expect.any(Object));
    expect(onClose).toHaveBeenCalled();
  });
});
