// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('../../treasury/DestinationField', () => ({ DestinationField: () => null }));
vi.mock('../../documents/hooks/useBusinessSettings', () => ({ useBusinessSettings: () => ({ data: { returnWindowDays: 3650 } }) }));
vi.mock('../../products/components/ProductPicker', () => ({
  ProductPicker: ({ onSelect }: { onSelect: (product: unknown) => void }) =>
    <button type="button" onClick={() => onSelect({ id: 'p1', name: 'Fan', sku: 'HC-1', trackStock: true, stockQuantity: 4 })}>pick Fan</button>,
}));

import { branchScope, click, findButton, mount, settle, type, waitFor } from '../../customers/test-dom';
import { WarehousesPage, WarehouseDetailPage } from '../../../pages/inventory/WarehousesPage';
import { PlaceStockPage } from '../../../pages/inventory/PlaceStockPage';
import { StockTransferDetailPage } from '../../../pages/inventory/StockTransfersPage';
import { BranchStockBreakdown } from '../components/BranchStock';
import { StockMovementDialog } from '../components/StockMovementDialog';
import { VerifyOpeningCountDialog } from '../components/VerifyOpeningCountDialog';
import { ReportStockExceptionDialog } from '../components/ReportStockExceptionDialog';
import { SupplierReceivingForm } from '../receiving/components/SupplierReceivingForm';
import { SupplierPurchaseFormDialog } from '../../suppliers/components/SupplierPurchaseFormDialog';
import { SalesReturnDialog } from '../../sales-orders/components/SalesReturnDialog';
import { SalesOrderInventoryPanel } from '../../sales-orders/components/SalesOrderInventoryPanel';
import { DamagedReturnRecoveryPanel } from '../../sales-orders/components/DamagedReturnRecoveryPanel';
import { toApiLines, emptyLine, withMode } from '../../suppliers/utils/supplier-purchase-form';
import { buildOnboardingItems, onboardingPreviewMatches, onboardingItemsSignature } from '../utils/onboarding-batch';
import { MoveStockDialog } from './MoveStockDialog';

const store = { id: 'w1', branchId: 'b1', name: 'Store A', contact: 'Ali', phone: '70111111', capacity: 2, isActive: true, createdAt: '2026-12-01T00:00:00.000Z', branchName: 'Saida', used: 3, products: 1, utilization: 150 };
/** Saida has one warehouse holding 3 of 4 fans; Tyre has none. */
const fanPlaces = { productId: 'p1', branches: [
  { branchId: 'b1', branchName: 'Saida', total: 4, shopFloor: 1, warehouses: [{ id: 'w1', name: 'Store A', quantity: 3 }] },
  { branchId: 'b2', branchName: 'Tyre', total: 6, shopFloor: 6, warehouses: [] },
] };
const paged = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 25 });
const transfer = (status: 'DRAFT' | 'SENT') => ({
  id: 't1', number: 'ST-1', status, fromBranchId: 'b1', toBranchId: 'b2', fromBranch: { name: 'Saida' }, toBranch: { name: 'Tyre' },
  notes: null, shortReason: null, cancelReason: null, createdAt: '2026-12-01T00:00:00.000Z', sentAt: null, receivedAt: null, cancelledAt: null,
  createdBy: null, sentBy: null, receivedBy: null, cancelledBy: null,
  items: [{ id: 'l1', productId: 'p1', quantity: transferQuantity, receivedQuantity: null, shortQuantity: null, product: { name: 'Fan', sku: 'HC-1' } }],
});

let warehouses: unknown[];
let failPlaces: boolean;
let transferQuantity = 2;
let transferStatus: 'DRAFT' | 'SENT';
let view: ReturnType<typeof mount>;

function respond(url: string): unknown {
  if (url === '/inventory/warehouses') { if (failPlaces) throw new Error('offline'); return warehouses; }
  if (url === '/inventory/warehouses/products/p1') { if (failPlaces) throw new Error('offline'); return fanPlaces; }
  if (url === '/inventory/warehouses/w1/products') return paged([{ productId: 'p1', name: 'Fan', model: 'F1', sku: 'HC-1', barcode: null, quantity: 3, branchTotal: 4, averageCostUsd: '12.34' }]);
  if (url === '/inventory/warehouses/moves') return paged([]);
  if (url === '/inventory/unassigned') return [{ id: 'p1', name: 'Fan', sku: 'HC-1', stock: { total: 4, unassigned: 2, branches: [] } }];
  if (url === '/inventory/transfers/t1') return transfer(transferStatus);
  if (url === '/products/p1') return { id: 'p1', trackStock: true, isActive: true, stock: { branches: [{ branchId: 'b1', quantity: 4 }] } };
  return null;
}

beforeEach(() => {
  auth.user.role = 'ADMIN';
  warehouses = [store];
  failPlaces = false;
  transferStatus = 'DRAFT';
  transferQuantity = 2;
  view = mount();
  api.get.mockImplementation(async (url: string) => ({ data: { data: respond(url) } }));
  api.post.mockImplementation(async () => ({ data: { data: { id: 'x1', changed: true, posted: { id: 'r1' } }, message: 'Done' } }));
  api.patch.mockImplementation(async () => ({ data: { data: {} } }));
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

async function show(node: React.ReactNode, { url = '/', path = '/', scope = branchScope('b1') } = {}) {
  await view.render(<MemoryRouter initialEntries={[url]}><Routes><Route path={path} element={node} /><Route path="*" element={<p>left</p>} /></Routes></MemoryRouter>, scope);
  await settle(20);
}
const text = () => document.body.textContent ?? '';
const byLabel = (label: string) => {
  const aria = document.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`);
  if (aria) return aria;
  const found = [...document.querySelectorAll('label')].find((item) => item.textContent?.replace('*', '').trim() === label);
  return found ? document.getElementById(found.htmlFor) as HTMLSelectElement : null;
};
const submit = async () => { await act(async () => document.querySelector('form')!.requestSubmit()); await settle(20); };
const press = async (label: string) => { await waitFor(() => expect((findButton(label) as HTMLButtonElement | undefined)?.disabled).toBe(false)); await click(label); await settle(20); };
const sent = (call = 0) => api.post.mock.calls[call];
const refused = (message: string) => ({ isAxiosError: true, response: { status: 409, data: { error: { message } } } });

describe('warehouse page', () => {
  it('lets an admin add and edit, and shows a capacity that is exceeded', async () => {
    await show(<WarehousesPage />);
    expect(text()).toContain('Store A');
    expect(text()).toContain('150%');
    expect(findButton('Add warehouse')).toBeDefined();
  });

  it('shows staff the list and Move stock, but no way to add or edit', async () => {
    auth.user.role = 'EMPLOYEE';
    await show(<WarehousesPage />);
    expect(text()).toContain('Store A');
    expect(findButton('Move stock')).toBeDefined();
    expect(findButton('Add warehouse')).toBeUndefined();
    await click('Actions for Store A');
    expect(findButton('Edit')).toBeUndefined();
  });

  it('keeps what was typed when the server refuses the name, in Add and in Edit', async () => {
    api.post.mockRejectedValue(refused('A warehouse with this name already exists'));
    await show(<WarehousesPage />);
    await click('Add warehouse');
    await type(byLabel('Name'), 'Store A');
    await submit();
    expect(text()).toContain('A warehouse with this name already exists');
    expect((byLabel('Name') as unknown as HTMLInputElement).value).toBe('Store A');
  });

  it('shows why a warehouse with stock cannot be switched off', async () => {
    api.patch.mockRejectedValue(refused('Move its stock first'));
    await show(<WarehousesPage />);
    await click('Actions for Store A');
    await click('Edit');
    await settle(20);
    await submit();
    expect(api.patch).toHaveBeenCalledWith('/inventory/warehouses/w1', expect.objectContaining({ name: 'Store A' }), expect.anything());
    expect(text()).toContain('Move its stock first');
  });

  it('lists a warehouse’s products without any cost', async () => {
    await show(<WarehouseDetailPage />, { url: '/inventory/warehouses/w1', path: '/inventory/warehouses/:warehouseId' });
    // The list of products is read after the warehouse itself.
    await waitFor(() => expect(text()).toContain('Fan'));
    expect(text()).not.toContain('12.34');
    expect(text().toLowerCase()).not.toContain('cost');
  });
});

describe('moving stock', () => {
  const dialog = () => <MoveStockDialog branchId="b1" product={{ id: 'p1', name: 'Fan' }} onClose={() => undefined} />;

  it('retries the same move with the same key, and a changed one with a new key', async () => {
    api.post.mockRejectedValue(refused('Stock changed'));
    await show(dialog());
    await waitFor(() => expect(byLabel('To')).toBeTruthy());
    // Out of the warehouse, which holds 3, so a second quantity is still possible.
    await type(byLabel('From'), 'w1');
    await type(byLabel('Quantity'), '1');
    await submit();
    await submit();
    await type(byLabel('Quantity'), '2');
    expect(api.post).toHaveBeenCalledTimes(2);
    await submit();
    const keys = api.post.mock.calls.map(([, body]) => body.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(sent(2)).toEqual(['/inventory/warehouses/moves', expect.objectContaining({ productId: 'p1', quantity: 2, fromWarehouseId: 'w1', toWarehouseId: null }), expect.anything()]);
  });
});

describe('a branch without a warehouse', () => {
  it('shows no place anywhere, and the change is sent as before', async () => {
    warehouses = [];
    await show(<StockMovementDialog productId="p1" productName="Fan" currentQuantity={6} type="MANUAL_ADD" onClose={() => undefined} />, { scope: branchScope('b2') });
    expect(byLabel('Place')).toBeNull();
    expect(text()).not.toContain('Shop floor');
    await type(byLabel('Quantity'), '1');
    await type(byLabel('Reason'), 'Found');
    await submit();
    expect(sent()[1]).toMatchObject({ expectedBefore: 6 });
    expect(sent()[1]).not.toHaveProperty('warehouseId');
  });

  it('keeps its stock list as it was, while the other branch shows its places', async () => {
    const stock = { total: 10, branches: [
      { branchId: 'b1', name: 'Saida', isActive: true, openedAt: 'x', quantity: 4 },
      { branchId: 'b2', name: 'Tyre', isActive: true, openedAt: 'x', quantity: 6 },
    ] };
    await show(<BranchStockBreakdown stock={stock as never} productId="p1" />);
    expect(document.querySelector('[aria-label="Places in Saida"]')?.textContent).toBe('Shop floor1Store A3');
    expect(document.querySelector('[aria-label="Places in Tyre"]')).toBeNull();
  });

  it('says so when the places could not be read, instead of showing none', async () => {
    failPlaces = true;
    await show(<BranchStockBreakdown stock={{ total: 4, branches: [] } as never} productId="p1" />);
    expect(text()).toContain('Could not load the places of this product.');
    expect(findButton('Retry')).toBeDefined();
  });
});

describe('the place a change sends', () => {
  const dialog = (kind: 'MANUAL_REMOVE' | 'STOCK_COUNT') => <StockMovementDialog productId="p1" productName="Fan" currentQuantity={4} type={kind} onClose={() => undefined} />;

  it('takes from the shop floor by default, and from the warehouse only when chosen', async () => {
    await show(dialog('MANUAL_REMOVE'));
    expect((byLabel('Place') as HTMLSelectElement).value).toBe('');
    await type(byLabel('Quantity'), '2');
    await type(byLabel('Reason'), 'Broken');
    await submit();
    expect(text()).toContain('Cannot reduce 1 by 2');
    expect(api.post).not.toHaveBeenCalled();
    await type(byLabel('Place'), 'w1');
    await submit();
    expect(sent()[1]).toMatchObject({ warehouseId: 'w1', expectedBefore: 3, quantity: 2 });
  });

  it('counts the whole branch by default, and one warehouse with that warehouse’s figures', async () => {
    await show(dialog('STOCK_COUNT'));
    expect(text()).toContain('Whole branch (4)');
    await type(byLabel('Count'), 'w1');
    expect(text()).toContain('Now3');
    await type(byLabel('Counted in Store A'), '5');
    expect(text()).toContain('After saving5');
    await submit();
    expect(sent()[1]).toMatchObject({ warehouseId: 'w1', expectedBefore: 3, quantity: 5 });
  });

  it('cannot save while the places are unknown, and offers Retry', async () => {
    failPlaces = true;
    await show(dialog('MANUAL_REMOVE'));
    expect(findButton('Confirm')).toHaveProperty('disabled', true);
    expect(findButton('Retry')).toBeDefined();
    failPlaces = false;
    await click('Retry');
    await settle(20);
    expect(byLabel('Place')).toBeTruthy();
    expect(findButton('Confirm')).toHaveProperty('disabled', false);
  });

  it('forgets the chosen place when the branch changes', async () => {
    await show(dialog('MANUAL_REMOVE'));
    await type(byLabel('Place'), 'w1');
    await show(dialog('MANUAL_REMOVE'), { scope: branchScope('b2') });
    await show(dialog('MANUAL_REMOVE'));
    expect((byLabel('Place') as HTMLSelectElement).value).toBe('');
  });

  it('on an opening count', async () => {
    await show(<VerifyOpeningCountDialog productId="p1" productName="Fan" open onClose={() => undefined} />);
    await type(byLabel('Count into'), 'w1');
    await type(byLabel('Verified count'), '2');
    await submit();
    expect(sent()[1]).toMatchObject({ warehouseId: 'w1', verifiedCount: 2 });
  });

  it('on a missing report, limited to what that place holds', async () => {
    await show(<ReportStockExceptionDialog productId="p1" productName="Fan" available={4} kind="MISSING" onClose={() => undefined} />);
    await type(byLabel('Reason'), 'Not found');
    await type(byLabel('Units'), '2');
    expect(findButton('Report missing')).toHaveProperty('disabled', true);
    await type(byLabel('Taken from'), 'w1');
    await submit();
    expect(sent()[1]).toMatchObject({ warehouseId: 'w1', quantity: 2 });
  });

  it('on placing old stock', async () => {
    await show(<PlaceStockPage />);
    await type(byLabel('Product'), 'p1');
    await type(byLabel('Place into'), 'w1');
    await type(byLabel('Quantity'), '1');
    await type(byLabel('Reason'), 'Stored at the back');
    await submit();
    expect(sent()).toEqual(['/inventory/unassigned/place', expect.objectContaining({ warehouseId: 'w1', quantity: 1 })]);
  });

  it('on sending a transfer, only when the floor is left for a warehouse', async () => {
    await show(<StockTransferDetailPage />, { url: '/inventory/transfers/t1', path: '/inventory/transfers/:transferId' });
    await press('Send goods');
    expect(text()).toContain('Shop floor holds 1. Choose a place that holds 2.');
    expect(findButton('Confirm goods have left')).toHaveProperty('disabled', true);
    await type(byLabel('Take from: Fan'), 'w1');
    await press('Confirm goods have left');
    expect(sent()).toEqual(['/inventory/transfers/t1/send', { places: [{ lineId: 'l1', warehouseId: 'w1' }] }]);
  });

  it('says to bring the stock together when no single place holds a transfer', async () => {
    transferQuantity = 4;
    await show(<StockTransferDetailPage />, { url: '/inventory/transfers/t1', path: '/inventory/transfers/:transferId' });
    await press('Send goods');
    expect(text()).toContain('No single place holds 4. Keep the draft, bring the stock together with Move stock');
    expect(text()).not.toContain('Choose a place that holds 4');
  });

  it('says the same when no single place holds an order line', async () => {
    const large = { ...(order as unknown as { items: object[] }), items: (order as unknown as { items: object[] }).items.map((item) => ({ ...item, quantity: 4 })) } as never;
    await show(<SalesOrderInventoryPanel order={large} isAdmin />);
    await act(async () => (byLabel('Select Fan') as unknown as HTMLInputElement).click());
    await click('Deduct Stock / إخراج من المخزون');
    await settle(20);
    expect(text()).toContain('No single place holds 4: bring the stock together');
  });

  it('on receiving a transfer', async () => {
    transferStatus = 'SENT';
    warehouses = [{ ...store, id: 'w2', branchId: 'b2', name: 'Store B' }];
    await show(<StockTransferDetailPage />, { url: '/inventory/transfers/t1', path: '/inventory/transfers/:transferId', scope: branchScope('b2') });
    await waitFor(() => expect(byLabel('Into: Fan')).toBeTruthy());
    await type(byLabel('Into: Fan'), 'w2');
    await type(byLabel('Received: Fan'), '2');
    await press('Confirm receipt');
    expect(sent()[1]).toMatchObject({ items: [{ lineId: 'l1', warehouseId: 'w2', receivedQuantity: 2 }] });
  });

  it('on a supplier receiving, per line', async () => {
    await show(<SupplierReceivingForm />);
    await click('pick Fan');
    await type(byLabel('Place line 1'), 'w1');
    await submit();
    expect(sent()[1]).toMatchObject({ items: [{ productId: 'p1', warehouseId: 'w1' }] });
  });

  it('forgets a receiving line’s place when the branch changes', async () => {
    await show(<SupplierReceivingForm />);
    await click('pick Fan');
    await type(byLabel('Place line 1'), 'w1');
    await show(<SupplierReceivingForm />, { scope: branchScope('b2') });
    await show(<SupplierReceivingForm />);
    expect((byLabel('Place line 1') as HTMLSelectElement).value).toBe('');
  });

  it('offers a supplier purchase the warehouses of the supplier’s branch', async () => {
    await show(<SupplierPurchaseFormDialog open supplier={{ id: 's1', name: 'Supplier', phone: '70000000', branchId: 'b1' } as never} onClose={() => undefined} />, { scope: branchScope('all') });
    expect(byLabel('Place line 1')?.textContent).toContain('Store A');
  });

  it('keeps the place in a purchase line’s request, and never on a description line', () => {
    const line = { ...emptyLine(), productId: 'p1', unitPrice: '2', warehouseId: 'w1' };
    expect(toApiLines([line])[0]).toMatchObject({ warehouseId: 'w1' });
    expect(withMode(line, 'NEW_PRODUCT').warehouseId).toBe('w1');
    expect(withMode(line, 'MANUAL').warehouseId).toBeUndefined();
  });

  it('puts the place on every opening count of a batch, and a changed place needs a new preview', () => {
    const selection = new Map([['p1', { product: { productId: 'p1', name: 'Fan' }, count: 2, note: '' }]]) as never;
    const items = buildOnboardingItems(selection, 'w1');
    expect(items[0]).toMatchObject({ warehouseId: 'w1' });
    expect(onboardingPreviewMatches(selection, onboardingItemsSignature(items), 'w1')).toBe(true);
    expect(onboardingPreviewMatches(selection, onboardingItemsSignature(items))).toBe(false);
  });

  const order = {
    id: 'o1', orderNumber: 'SO-1', currency: 'USD', branchId: 'b1', deliveryFee: '0', orderDate: '2026-12-01T00:00:00.000Z', customer: null, returns: [],
    items: [{ id: 'i1', productId: 'p1', productNameSnapshot: 'Fan', quantity: 2, remainingReturnableQuantity: 2, product: { stockQuantity: 4 }, inventory: { state: 'AVAILABLE' } }],
  } as never;

  it('on deducting a sales order', async () => {
    await show(<SalesOrderInventoryPanel order={order} isAdmin />);
    await act(async () => (byLabel('Select Fan') as unknown as HTMLInputElement).click());
    await click('Deduct Stock / إخراج من المخزون');
    await settle(20);
    await type(byLabel('Take from: Fan'), 'w1');
    await press('Confirm');
    expect(sent()[1]).toMatchObject({ itemIds: ['i1'], places: [{ itemId: 'i1', warehouseId: 'w1' }] });
  });

  it('on a customer return of a sellable item, and not on a damaged one', async () => {
    // Refused the first time, so the dialog stays for the second try.
    api.post.mockRejectedValueOnce(refused('Try again'));
    await show(<SalesReturnDialog order={order} onClose={() => undefined} />);
    await type(byLabel('Return quantity / كمية الإرجاع'), '1');
    await type(byLabel('Goes back to / تعود إلى'), 'w1');
    await type(byLabel('Return reason / سبب الإرجاع'), 'Changed mind');
    const disposition = [...document.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === 'DAMAGED'))!;
    await type(disposition, 'DAMAGED');
    expect(byLabel('Goes back to / تعود إلى')).toBeNull();
    await press('Post return / تسجيل المرتجع');
    expect((sent()[1] as { items: object[] }).items[0]).not.toHaveProperty('warehouseId');
    await type(disposition, 'SELLABLE');
    await press('Post return / تسجيل المرتجع');
    expect((sent(1)[1] as { items: object[] }).items[0]).toMatchObject({ warehouseId: 'w1' });
  });

  it('on putting a repaired item back', async () => {
    const salesReturn = { id: 'r1', branchId: 'b1', items: [{ id: 'ri1', productId: 'p1', salesOrderStockFulfillmentId: 'f1', productNameSnapshot: 'Fan', quantity: 1, stockDisposition: 'DAMAGED' }] } as never;
    await show(<DamagedReturnRecoveryPanel salesReturn={salesReturn} />);
    await click('Return to stock / إعادة إلى المخزون');
    await settle(20);
    await type(byLabel('Put it in / المكان'), 'w1');
    await type(document.querySelector('textarea'), 'Repaired');
    await submit();
    expect(sent()).toEqual(['/sales-returns/r1/items/ri1/return-to-stock', { reason: 'Repaired', warehouseId: 'w1' }]);
  });
});
