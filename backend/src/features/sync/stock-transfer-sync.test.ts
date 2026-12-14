import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncWorkerState } from '@prisma/client';

const mocks = vi.hoisted(() => ({
  db: { stockTransfer: { findFirst: vi.fn() }, branch: { findUnique: vi.fn() } },
}));
vi.mock('../../lib/prisma', () => ({ prisma: mocks.db }));
vi.mock('../branches/parent-branch', () => ({ assertRecordInScope: vi.fn(), documentBranch: vi.fn() }));
vi.mock('../service/service-jobs/service-jobs.service', () => ({ ServiceJobsService: {} }));
vi.mock('../service/service-jobs/service-job-photos', () => ({ serviceJobPhotoCounts: vi.fn() }));
vi.mock('../treasury/treasury-reads', () => ({ voucherDetail: vi.fn() }));
vi.mock('../service/products/products.service', () => ({ ProductsService: {} }));
vi.mock('../../services/customers.service', () => ({ CustomersService: {} }));
vi.mock('../sales/sales-orders/sales-orders.service', () => ({ SalesOrdersService: {} }));
vi.mock('../suppliers/suppliers/suppliers.service', () => ({ SuppliersService: {} }));
vi.mock('../suppliers/purchases/supplier-purchases.service', () => ({ SupplierPurchasesService: {} }));
vi.mock('../suppliers/transactions/supplier-transactions.service', () => ({ SupplierTransactionsService: {} }));
vi.mock('../suppliers/receipts/receipts.service', () => ({ getUnlinkedBill: vi.fn() }));
vi.mock('../categories/categories.service', () => ({ CategoriesService: {} }));
vi.mock('../inventory/inventory.service', () => ({ InventoryService: {} }));
vi.mock('../financial/customer-summary/customer-financial-summary.service', () => ({ CustomerFinancialSummaryService: {} }));

import { buildSyncRecord } from './sync-feed.service';
import { loadStockTransfer, stockTransferSnapshotWhere, transfersClosedBetween } from './stock-transfer-records';
import { expireStockTransfers, type StockTransferExpiryDependencies } from './worker/stock-transfer-expiry';

const DAY = 86400000;
const now = new Date('2027-03-01T10:00:00Z');
const from = { id: 'branch-a', name: 'Main' };
const to = { id: 'branch-b', name: 'Barja' };
const row = (over: Record<string, unknown> = {}) => ({
  id: 'tr-1', number: 'TR-2027-0003', status: 'SENT', fromBranch: from, toBranch: to, notes: 'urgent', shortReason: null, cancelReason: null,
  createdAt: new Date('2027-02-27T09:00:00Z'), createdBy: { fullName: 'Rami' }, sentAt: new Date('2027-02-28T09:00:00Z'), sentBy: { fullName: 'Rami' },
  receivedAt: null, receivedBy: null, cancelledAt: null, cancelledBy: null,
  items: [{ id: 'line-1', productId: 'prod-1', quantity: 3, receivedQuantity: null, shortQuantity: null,
    product: { name: 'Washer', model: 'W-9', sku: 'HC-1', barcode: '123456' } }],
  ...over,
});
const change = (entity: string, entityId = 'tr-1') => ({ entity, entityId, branchId: 'branch-a' });
const scope = { mode: 'all' as const, branchIds: ['branch-a', 'branch-b'] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.stockTransfer.findFirst.mockResolvedValue(row());
});

describe('stock transfer records', () => {
  it('sends one record to each side, scoped to that branch and visible to every role', async () => {
    const out = await buildSyncRecord(change('stock_transfer_out'), scope);
    const into = await buildSyncRecord(change('stock_transfer_in'), scope);
    expect(out).toMatchObject({ entity: 'stock_transfer_out', id: 'tr-1', branchId: 'branch-a', minRole: null });
    expect(into).toMatchObject({ entity: 'stock_transfer_in', id: 'tr-1', branchId: 'branch-b', minRole: null });
    expect(out).not.toHaveProperty('userId');
    expect(mocks.db.stockTransfer.findFirst.mock.calls.map(([query]) => query.where)).toEqual([
      { id: 'tr-1', fromBranchId: { in: scope.branchIds } }, { id: 'tr-1', toBranchId: { in: scope.branchIds } },
    ]);
    expect((into as { data: unknown }).data).toMatchObject({ number: 'TR-2027-0003', status: 'SENT', fromBranch: from, toBranch: to, notes: 'urgent',
      createdByName: 'Rami', sentByName: 'Rami', sentAt: '2027-02-28T09:00:00.000Z', receivedAt: null,
      lines: [{ id: 'line-1', productId: 'prod-1', quantity: 3, receivedQuantity: null, name: 'Washer', model: 'W-9', sku: 'HC-1', barcode: '123456' }] });
  });

  it('never selects or sends a cost', async () => {
    const record = await buildSyncRecord(change('stock_transfer_out'), scope);
    expect(JSON.stringify(mocks.db.stockTransfer.findFirst.mock.calls[0][0].select)).not.toMatch(/cost/i);
    expect(JSON.stringify(record)).not.toMatch(/cost/i);
  });

  it('is absent for a branch the PC scope does not include', async () => {
    mocks.db.stockTransfer.findFirst.mockResolvedValue(null);
    expect(await buildSyncRecord(change('stock_transfer_in'), { mode: 'all', branchIds: ['branch-c'] })).toBeNull();
  });

  it('drops a transfer closed more than 90 days ago and keeps open ones of any age', async () => {
    const old = new Date(now.getTime() - 91 * DAY);
    for (const closed of [{ status: 'RECEIVED', receivedAt: old }, { status: 'CANCELLED', cancelledAt: old }]) {
      mocks.db.stockTransfer.findFirst.mockResolvedValueOnce(row(closed));
      expect(await loadStockTransfer('tr-1', 'from', scope, now)).toBeNull();
    }
    mocks.db.stockTransfer.findFirst.mockResolvedValueOnce(row({ status: 'RECEIVED', receivedAt: new Date(now.getTime() - 89 * DAY) }));
    expect(await loadStockTransfer('tr-1', 'from', scope, now)).not.toBeNull();
    mocks.db.stockTransfer.findFirst.mockResolvedValueOnce(row({ status: 'DRAFT', createdAt: old }));
    expect(await loadStockTransfer('tr-1', 'from', scope, now)).not.toBeNull();
    expect(stockTransferSnapshotWhere(now)).toEqual({ OR: [{ status: { in: ['DRAFT', 'SENT'] } }, transfersClosedBetween(new Date(now.getTime() - 90 * DAY))] });
  });

  it('gives every phone the branch names for the destination picker', async () => {
    mocks.db.branch.findUnique.mockResolvedValue({ id: 'branch-b', name: 'Barja', isActive: true });
    expect(await buildSyncRecord(change('transfer_branch', 'branch-b'), scope)).toEqual({ entity: 'transfer_branch', id: 'branch-b',
      branchId: null, minRole: null, op: 'upsert', data: { id: 'branch-b', name: 'Barja', isActive: true } });
  });
});

describe('daily expiry of transfers closed more than 90 days ago', () => {
  const relay = { request: vi.fn() };
  const deps = { now: () => now, page: vi.fn(), save: vi.fn() };
  const cutoff = new Date(now.getTime() - 90 * DAY);
  const run = (state: Partial<SyncWorkerState>, deadline = Infinity) =>
    expireStockTransfers({ lastPushedSeq: '42', stockTransferExpiryThrough: null, ...state } as SyncWorkerState, relay, deadline, deps as unknown as StockTransferExpiryDependencies);

  it('deletes each expired transfer from both branches, then remembers the sweep', async () => {
    deps.page.mockResolvedValueOnce([{ id: 'tr-1', fromBranchId: 'branch-a', toBranchId: 'branch-b' }]);
    const through = new Date(cutoff.getTime() - 2 * DAY);
    await run({ stockTransferExpiryThrough: through });
    expect(deps.page).toHaveBeenCalledWith(through, cutoff, '', 250);
    expect(relay.request).toHaveBeenCalledWith('/records', { pcSeq: '42', records: [
      { entity: 'stock_transfer_out', id: 'tr-1', branchId: 'branch-a', minRole: null, op: 'delete' },
      { entity: 'stock_transfer_in', id: 'tr-1', branchId: 'branch-b', minRole: null, op: 'delete' },
    ] });
    expect(deps.save).toHaveBeenCalledWith({ stockTransferExpiryThrough: cutoff });
  });

  it('only remembers the cutoff on its first run, sending nothing', async () => {
    await run({});
    expect(deps.page).not.toHaveBeenCalled();
    expect(relay.request).not.toHaveBeenCalled();
    expect(deps.save).toHaveBeenCalledWith({ stockTransferExpiryThrough: cutoff });
  });

  it('runs at most once a day and saves nothing when out of time', async () => {
    await run({ stockTransferExpiryThrough: new Date(cutoff.getTime() - DAY + 60000) });
    expect(deps.page).not.toHaveBeenCalled();
    await run({ stockTransferExpiryThrough: new Date(cutoff.getTime() - 2 * DAY) }, Date.now() - 1);
    expect(deps.save).not.toHaveBeenCalled();
  });
});

describe('stock transfer sync migration', () => {
  const sql = fs.readFileSync(path.resolve('backend/prisma/migrations/20261217100000_stock_transfer_mobile_sync/migration.sql'), 'utf8');
  it('logs both sides of every transfer change', () => {
    expect(sql).toContain('AFTER INSERT OR UPDATE ON stock_transfers');
    expect(sql).toContain("VALUES ('stock_transfer_out', NEW.id, NEW.\"fromBranchId\", 'upsert'),");
    expect(sql).toContain("('stock_transfer_in', NEW.id, NEW.\"toBranchId\", 'upsert')");
  });
  it('re-sends the transfers phones hold when a product or branch in them is renamed', () => {
    expect(sql).toContain('AFTER UPDATE OF name, model, sku, barcode ON products');
    expect(sql).toContain('AFTER UPDATE OF name ON branches');
    // Deactivating a branch re-sends it, so the phone's destination picker drops it.
    expect(sql).toContain('AFTER INSERT OR UPDATE OF name, "isActive" OR DELETE ON branches');
    expect(sql).toContain('l."transferId" = t.id AND l."productId" = NEW.id');
    expect(sql).toContain("COALESCE(t.\"receivedAt\", t.\"cancelledAt\") >= now() - interval '90 days'");
  });
  it('starts a fresh snapshot so existing transfers reach phones', () => {
    expect(sql).toContain('UPDATE "sync_worker_state" SET "snapshot_done" = false, "snapshot_progress" = NULL;');
  });
});
