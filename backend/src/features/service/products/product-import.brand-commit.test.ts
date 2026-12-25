import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tx } = vi.hoisted(() => ({ tx: {
  productBranchStock: { findUnique: vi.fn() },
  productImport: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  productExternalIdentifier: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  product: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  stockMovement: { findMany: vi.fn(), create: vi.fn() },
  warehouseStock: { findMany: async () => [] },
  user: { findUniqueOrThrow: vi.fn() },
} }));
vi.mock('../../inventory/branch-stock.service', () => ({ BranchStockService: { writeBranch: () => 'branch-a', open: vi.fn(), change: vi.fn(), place: vi.fn() } }));
vi.mock('../../../lib/prisma', () => ({ prisma: tx }));
vi.mock('../../financial/infrastructure/transaction', () => ({ runFinancialTransaction: (work: (client: unknown) => unknown) => work(tx) }));
vi.mock('../audit/service-audit', () => ({ writeServiceAudit: vi.fn() }));
vi.mock('./product-sku', () => ({ generateProductSku: () => 'HC-1' }));
vi.mock('./product-internal-barcode', () => ({ generateInternalBarcode: () => '1234' }));

vi.mock('../../../lib/admin-verification', () => ({ requireCurrentAdmin: vi.fn() }));
vi.mock('../../inventory/stock-exceptions/stock-exceptions.service', () => ({ StockExceptionsService: { createFromImport: vi.fn() } }));
import { StockExceptionsService } from '../../inventory/stock-exceptions/stock-exceptions.service';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { ProductImportService } from './product-import.service';
import { ALL_PRODUCT_IMPORT_BRANDS } from './product-catalog-defaults';

const user = { userId: 'admin', role: 'ADMIN' };
const rows = ['TCL TV', 'DSP DRYER', 'MILK POT'].map((description, index) => ({
  rowNumber: index + 1, family: 'ELECTRONICS', externalCode: `CODE-${index}`, description,
  quantity: 1, costUsd: null, issues: [],
}));

beforeEach(() => {
  vi.resetAllMocks();
  tx.productImport.findFirst.mockResolvedValue(null);
  tx.productExternalIdentifier.findMany.mockResolvedValue([]);
  tx.productExternalIdentifier.findUnique.mockResolvedValue(null);
  tx.product.findMany.mockResolvedValue([]);
  tx.product.findFirst.mockResolvedValue(null);
  tx.user.findUniqueOrThrow.mockResolvedValue({ fullName: 'Admin', username: 'admin' });
  tx.product.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...data, id: 'product' }));
});

describe('brand values written by CSV import', () => {
  it.each([
    { selection: ALL_PRODUCT_IMPORT_BRANDS, expected: ['TCL', 'DSP', null] },
    { selection: 'TCL', expected: ['TCL', 'TCL', 'TCL'] },
  ])('creates products using row brands for selection $selection', async ({ selection, expected }) => {
    tx.productImport.findUnique.mockResolvedValue({
      id: 'draft', fileName: 'all.csv', fileHash: 'hash', sourceSystem: 'legacy', brand: selection,
      status: 'DRAFT', rows, categoryMappings: { 'type:TVs': null, 'type:Cookware': null, unclassified: null }, createdAt: new Date(),
    });
    const result = await ProductImportService.commit('draft', { decisions: [] }, user, { requestId: null, ipAddress: null, branchScope: { mode: 'single', branchIds: ['branch-a'] } });
    expect(result).toMatchObject({ summary: { created: 3 } });
    expect(tx.product.create.mock.calls.map(([input]) => input.data.brand)).toEqual(expected);
    expect(tx.productImport.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'COMMITTED' }) }));
  });
});

const context = { requestId: null, ipAddress: null, branchScope: { mode: 'single' as const, branchIds: ['branch-a'] } };
const editedDraft = {
  id: 'draft', fileName: 'test', sourceSystem: 'legacy', brand: 'TCL', status: 'DRAFT', createdAt: new Date(),
  rows: [{ ...rows[0], edit: { name: 'New TV', model: 'LG123', brand: 'LG' } }], categoryMappings: { 'row:1': null },
};
it.each([false, true])('uses draft values and keeps CSV code on merge=%s', async merge => {
  const product = { id: 'p', name: 'Existing', model: 'LG123', brand: 'LG' };
  tx.productImport.findUnique.mockResolvedValue(editedDraft);
  tx.product.findUnique.mockResolvedValue(product);
  tx.product.findMany.mockResolvedValue(merge ? [product] : []);
  tx.stockMovement.findMany.mockResolvedValue([]);
  tx.product.update.mockResolvedValue(product);
  await ProductImportService.commit('draft', { decisions: merge ? [{ rowNumber: 1, action: 'MERGE', targetProductId: 'p' }] : [] }, user, context);
  expect((merge ? tx.product.update : tx.product.create).mock.calls[0][0].data).toMatchObject(editedDraft.rows[0].edit);
  expect(tx.productExternalIdentifier.create.mock.calls[0][0].data.externalCode).toBe('CODE-0');
  if (!merge) expect(tx.product.findFirst.mock.calls[0][0].where.model.equals).toBe('LG123');
});

it.each(['OPEN_BRANCH','RECONCILE'] as const)('sets combined stock once in the selected branch via %s', async inventoryAction => {
  const product = { id: 'p', name: 'TV', model: 'LG123', brand: 'LG', trackStock: true, unassignedQuantity: 0, branchStock: inventoryAction === 'RECONCILE' ? [{ branchId: 'branch-a', quantity: 8, openedAt: new Date() }] : [] };
  const first = { ...editedDraft.rows[0], quantity: 3 };
  tx.productImport.findUnique.mockResolvedValue({ ...editedDraft, rows: [first, { ...first, rowNumber: 2, quantity: 2 }], categoryMappings: { 'row:1': null, 'row:2': null } });
  tx.product.findUnique.mockResolvedValue(product);
  tx.product.findMany.mockResolvedValue([product]);
  tx.stockMovement.findMany.mockResolvedValue([]);
  tx.product.update.mockResolvedValue(product);
  tx.productBranchStock.findUnique.mockResolvedValue(inventoryAction === 'RECONCILE' ? { quantity: 8, openedAt: new Date() } : null);
  vi.mocked(BranchStockService.change).mockResolvedValue({ changed: true } as Awaited<ReturnType<typeof BranchStockService.change>>);
  const run = () => ProductImportService.commit('draft', { decisions: [
    { rowNumber: 1, action: 'MERGE', targetProductId: 'p', inventoryAction, expectedStock: { branchId: 'branch-a', quantity: inventoryAction === 'RECONCILE' ? 8 : 0, counted: inventoryAction === 'RECONCILE', unassignedQuantity: 0 } },
    { rowNumber: 2, action: 'COMBINE', targetRowNumber: 1 },
  ] }, user, context);
  const result = await run();
  tx.productImport.findUnique.mockResolvedValue({ status: 'COMMITTED', result });
  expect(await run()).toEqual(result);
  const write = inventoryAction === 'RECONCILE' ? BranchStockService.change : BranchStockService.open;
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith(tx, expect.objectContaining({ branchId: 'branch-a', [inventoryAction === 'RECONCILE' ? 'targetQuantity' : 'quantity']: 5 }));
});
it('opens at zero and records negative units separately', async () => {
  tx.productImport.findUnique.mockResolvedValue({ ...editedDraft, rows: [{ ...editedDraft.rows[0], quantity: 0, missingQuantity: 4 }] });
  await ProductImportService.commit('draft', { decisions: [] }, user, context);
  expect(BranchStockService.open).toHaveBeenCalledWith(tx, expect.objectContaining({ quantity: 0, branchId: 'branch-a' }));
  expect(StockExceptionsService.createFromImport).toHaveBeenCalledWith(tx, expect.objectContaining({ quantity: 4, branchId: 'branch-a' }));
});

it('places legacy units before setting the CSV count and leaves the other branch alone', async () => {
  const product = { id: 'p', name: 'TV', model: 'LG123', brand: 'LG', trackStock: true, unassignedQuantity: 7,
    branchStock: [{ branchId: 'branch-b', quantity: 9, openedAt: new Date() }] };
  tx.productImport.findUnique.mockResolvedValue(editedDraft);
  tx.product.findUnique.mockResolvedValue(product);
  tx.product.findMany.mockResolvedValue([product]);
  tx.stockMovement.findMany.mockResolvedValue([]);
  tx.product.update.mockResolvedValue(product);
  tx.productBranchStock.findUnique.mockResolvedValue(null);
  await expect(ProductImportService.commit('draft', { decisions: [
    { rowNumber: 1, action: 'MERGE', targetProductId: 'p', inventoryAction: 'OPEN_BRANCH', expectedStock: { branchId: 'branch-a', quantity: 0, counted: false, unassignedQuantity: 7 } },
  ] }, user, context)).rejects.toThrow(/unassigned stock/);
  expect(BranchStockService.place).not.toHaveBeenCalled();
  await ProductImportService.commit('draft', { decisions: [
    { rowNumber: 1, action: 'MERGE', targetProductId: 'p', inventoryAction: 'OPEN_BRANCH', placeUnassignedIn: 'branch-a', expectedStock: { branchId: 'branch-a', quantity: 0, counted: false, unassignedQuantity: 7 } },
  ] }, user, context);
  expect(BranchStockService.place).toHaveBeenCalledExactlyOnceWith(tx, expect.objectContaining({ branchId: 'branch-a', quantity: 7 }));
  expect(BranchStockService.change).toHaveBeenCalledExactlyOnceWith(tx, expect.objectContaining({ branchId: 'branch-a', targetQuantity: 1 }));
  expect(BranchStockService.open).not.toHaveBeenCalled();
});

it('refuses every stale stock row before writing anything', async () => {
  tx.productImport.findUnique.mockResolvedValue(editedDraft);
  tx.product.findMany.mockResolvedValue([{ id: 'a', unassignedQuantity: 2 }, { id: 'b', branchStock: [{ branchId: 'branch-a', quantity: 4 }] }]);
  const decisions = ['a','b'].map((targetProductId,i) => ({
    rowNumber: i+1, action: 'MERGE' as const, targetProductId, inventoryAction: 'OPEN_BRANCH' as const,
    expectedStock: { branchId: 'branch-a', quantity: 0, counted: false, unassignedQuantity: 0 },
  }));
  await expect(ProductImportService.commit('draft', { decisions }, user, context)).rejects.toMatchObject({
    statusCode: 409, details: { changedRows: [{ rowNumber: 1 }, { rowNumber: 2 }] },
  });
  expect(tx.product.update).not.toHaveBeenCalled();
  expect(BranchStockService.open).not.toHaveBeenCalled();
});
