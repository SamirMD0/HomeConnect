import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma, type SyncWorkerState } from '@prisma/client';

const mocks = vi.hoisted(() => ({
  db: { salesReturn: { findUnique: vi.fn(), findMany: vi.fn() }, salesReturnRequest: { findUnique: vi.fn(), findMany: vi.fn() }, branch: { findUnique: vi.fn() } },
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
import { loadReturnRequest, loadSalesReturn, requestsExpiredBetween, returnRequestSnapshotWhere, returnsExpiredBetween, salesReturnSnapshotWhere } from './sales-return-records';
import { expireSalesReturns, type SalesReturnExpiryDependencies } from './worker/sales-return-expiry';
import { USER_SCOPED_ENTITIES } from '../../../../shared/user-scoped-records';
import { ADMIN_ONLY_ENTITIES } from '../../../../shared/admin-only-records';

const DAY = 86400000;
const now = new Date('2027-03-01T10:00:00Z');
const scope = { mode: 'all' as const, branchIds: ['branch-a'] };
const change = (entity: string, entityId = 'ret-1') => ({ entity, entityId, branchId: 'branch-a' });
const returnRow = (over: Record<string, unknown> = {}) => ({
  id: 'ret-1', branchId: 'branch-a', returnNumber: 'RET-2027-0001', returnDate: new Date('2027-02-27T00:00:00Z'), processedAt: new Date('2027-02-27T09:00:00Z'),
  reason: 'Faulty', currency: 'USD', totalIncVat: new Prisma.Decimal('12.5'), refundMethod: 'CASH_OUT', refundableAmount: new Prisma.Decimal('12.5'),
  receivableReliefAmount: new Prisma.Decimal('0'), deliveryReturned: false, processedByName: 'Rami', processedByRole: 'ACCOUNTANT',
  reviewStatus: 'PENDING_REVIEW', reviewedByName: null, reviewedAt: null, windowOverride: false, windowOverrideReason: null, reversesReturnId: null,
  salesOrder: { id: 'so-1', orderNumber: 'SO-1' }, customer: { id: 'c-1', name: 'Hadi', phone: '0300' },
  reversal: null, reversesReturn: null, cashRefund: { amount: new Prisma.Decimal('12.5'), currency: 'USD' }, customerCredit: null,
  items: [{ id: 'l-1', salesOrderItemId: 'soi-1', productId: 'p-1', quantity: 1, soldQuantitySnapshot: 2, stockDisposition: 'SELLABLE', conditionNote: null,
    totalIncVat: new Prisma.Decimal('12.5'), productNameSnapshot: 'Old name', productModelSnapshot: 'M', skuSnapshot: 'HC-1',
    product: { name: 'Washer', model: 'W-9', barcode: '123456' } }],
  ...over,
});
const requestRow = (over: Record<string, unknown> = {}) => ({
  id: 'req-1', status: 'PENDING', lineSummary: [{ productName: 'Washer', quantity: 1, stockDisposition: 'DAMAGED' }], approvalReasons: ['EMPLOYEE', 'WINDOW_EXPIRED'],
  reason: 'Faulty', currency: 'USD', totalIncVat: new Prisma.Decimal('12.5'), payload: { refundMethod: 'CASH_OUT', items: [] },
  requestedById: 'user-1', requestedByName: 'Rami', requestedByRole: 'EMPLOYEE', requestedAt: new Date('2027-02-27T09:00:00Z'),
  decidedByName: null, decidedAt: null, decisionReason: null,
  salesOrder: { id: 'so-1', orderNumber: 'SO-1', branchId: 'branch-a', orderDate: new Date(), deliveredAt: new Date(), customer: { id: 'c-1', name: 'Hadi', phone: '0300' } },
  salesReturn: null, ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.salesReturn.findUnique.mockResolvedValue(returnRow());
  mocks.db.salesReturnRequest.findUnique.mockResolvedValue(requestRow());
});

describe('return records', () => {
  it('sends a posted return to its branch for every role, with live product names and no cost', async () => {
    const record = await buildSyncRecord(change('sales_return'), scope);
    expect(record).toMatchObject({ entity: 'sales_return', id: 'ret-1', branchId: 'branch-a', minRole: null, op: 'upsert' });
    expect(record).not.toHaveProperty('userId');
    expect((record as { data: unknown }).data).toMatchObject({ returnNumber: 'RET-2027-0001', status: 'POSTED', totalIncVat: '12.50', reviewStatus: 'PENDING_REVIEW',
      cashRefund: { amount: '12.50', currency: 'USD' }, lines: [{ name: 'Washer', model: 'W-9', barcode: '123456', quantity: 1, soldQuantity: 2 }] });
    expect(JSON.stringify(mocks.db.salesReturn.findUnique.mock.calls[0][0].select)).not.toMatch(/cost|loss/i);
    expect(JSON.stringify(record)).not.toMatch(/cost|loss/i);
  });

  it('marks a reversed return and its mirror', async () => {
    mocks.db.salesReturn.findUnique.mockResolvedValueOnce(returnRow({ reversal: { id: 'ret-2', returnNumber: 'RET-2027-0002' } }));
    expect((await loadSalesReturn('ret-1', scope, now))!.status).toBe('REVERSED');
    mocks.db.salesReturn.findUnique.mockResolvedValueOnce(returnRow({ reversesReturnId: 'ret-0', reversesReturn: { id: 'ret-0', returnNumber: 'RET-0' } }));
    expect((await loadSalesReturn('ret-1', scope, now))!.status).toBe('REVERSAL');
  });

  it('re-sends the return with the product name as the PC holds it now (rename)', async () => {
    mocks.db.salesReturn.findUnique.mockResolvedValue(returnRow({ items: [{ ...returnRow().items[0]!, product: { name: 'Washer Pro', model: 'W-9', barcode: '123456' } }] }));
    const record = await buildSyncRecord(change('sales_return'), scope);
    expect((record as { data: { lines: { name: string }[] } }).data.lines[0]!.name).toBe('Washer Pro');
  });

  it('drops a return posted more than 90 days ago unless it still waits for an admin', async () => {
    const old = new Date(now.getTime() - 91 * DAY);
    mocks.db.salesReturn.findUnique.mockResolvedValueOnce(returnRow({ processedAt: old, reviewStatus: 'REVIEWED' }));
    expect(await loadSalesReturn('ret-1', scope, now)).toBeNull();
    mocks.db.salesReturn.findUnique.mockResolvedValueOnce(returnRow({ processedAt: old, reviewStatus: 'PENDING_REVIEW' }));
    expect(await loadSalesReturn('ret-1', scope, now)).not.toBeNull();
    mocks.db.salesReturn.findUnique.mockResolvedValueOnce(returnRow({ processedAt: new Date(now.getTime() - 89 * DAY), reviewStatus: 'REVIEWED' }));
    expect(await loadSalesReturn('ret-1', scope, now)).not.toBeNull();
    const cutoff = new Date(now.getTime() - 90 * DAY);
    expect(salesReturnSnapshotWhere(now)).toEqual({ OR: [{ processedAt: { gte: cutoff } }, { reviewStatus: 'PENDING_REVIEW', reversesReturnId: null }] });
    expect(returnsExpiredBetween(cutoff, now)).toMatchObject({ NOT: { reviewStatus: 'PENDING_REVIEW', reversesReturnId: null } });
  });
});

describe('return request records', () => {
  it("sends the requester their own request, user-scoped and open to any role", async () => {
    const record = await buildSyncRecord(change('sales_return_request', 'req-1'), scope);
    expect(record).toMatchObject({ entity: 'sales_return_request', id: 'req-1', branchId: 'branch-a', minRole: null, userId: 'user-1', op: 'upsert' });
    expect((record as { data: unknown }).data).toMatchObject({ status: 'PENDING', windowExpired: true, approvalReasons: ['EMPLOYEE', 'WINDOW_EXPIRED'], refundMethod: 'CASH_OUT' });
    expect((record as { data: { approvalMessages: string[] } }).data.approvalMessages).toHaveLength(2);
  });

  it('names the warehouse asked for on its own line, and adds nothing to a line without one', async () => {
    const lines = [{ productName: 'Washer', quantity: 1 }, { productName: 'Dryer', quantity: 1 }];
    mocks.db.salesReturnRequest.findUnique.mockResolvedValueOnce({ ...requestRow(), lineSummary: lines, payload: { items: [{}, { warehouseId: 'w-1' }] } });
    expect((await loadReturnRequest('req-1', scope))!.lines).toEqual([lines[0], { ...lines[1], warehouseId: 'w-1' }]);
  });

  it('sends every request to administrators only, with no owner', async () => {
    const record = await buildSyncRecord(change('sales_return_request_all', 'req-1'), scope);
    expect(record).toMatchObject({ entity: 'sales_return_request_all', id: 'req-1', branchId: 'branch-a', minRole: 'ADMIN' });
    expect(record).not.toHaveProperty('userId');
    expect(USER_SCOPED_ENTITIES).toContain('sales_return_request');
    expect(USER_SCOPED_ENTITIES).not.toContain('sales_return_request_all');
    expect(ADMIN_ONLY_ENTITIES).toContain('sales_return_request_all');
    expect(ADMIN_ONLY_ENTITIES).toContain('approvals');
  });

  it('is absent for a branch outside the PC scope', async () => {
    expect(await buildSyncRecord(change('sales_return_request', 'req-1'), { mode: 'all', branchIds: ['branch-z'] })).toBeNull();
  });

  it('keeps a waiting request of any age and drops a decided one older than 90 days', async () => {
    const old = new Date(now.getTime() - 91 * DAY);
    mocks.db.salesReturnRequest.findUnique.mockResolvedValueOnce(requestRow({ requestedAt: old }));
    expect(await loadReturnRequest('req-1', scope, now)).not.toBeNull();
    mocks.db.salesReturnRequest.findUnique.mockResolvedValueOnce(requestRow({ status: 'REJECTED', decidedAt: old }));
    expect(await loadReturnRequest('req-1', scope, now)).toBeNull();
    mocks.db.salesReturnRequest.findUnique.mockResolvedValueOnce(requestRow({ status: 'APPROVED', decidedAt: new Date(now.getTime() - 5 * DAY), decidedByName: 'Sam' }));
    expect(await loadReturnRequest('req-1', scope, now)).toMatchObject({ status: 'APPROVED', decidedByName: 'Sam' });
    const cutoff = new Date(now.getTime() - 90 * DAY);
    expect(returnRequestSnapshotWhere(now)).toEqual({ OR: [{ status: 'PENDING' }, { decidedAt: { gte: cutoff } }] });
    expect(requestsExpiredBetween(cutoff, now)).toMatchObject({ status: { not: 'PENDING' } });
  });
});

describe('daily expiry of returns and requests past 90 days', () => {
  const relay = { request: vi.fn() };
  const deps = { now: () => now, returns: vi.fn(), requests: vi.fn(), save: vi.fn() };
  const cutoff = new Date(now.getTime() - 90 * DAY);
  const run = (state: Partial<SyncWorkerState>, deadline = Infinity) =>
    expireSalesReturns({ lastPushedSeq: '42', salesReturnExpiryThrough: null, ...state } as SyncWorkerState, relay, deadline, deps as unknown as SalesReturnExpiryDependencies);
  beforeEach(() => { deps.returns.mockResolvedValue([]); deps.requests.mockResolvedValue([]); });

  it('deletes each expired return and both copies of each expired request, then remembers the sweep', async () => {
    deps.returns.mockResolvedValueOnce([{ id: 'ret-1', branchId: 'branch-a' }]);
    deps.requests.mockResolvedValueOnce([{ id: 'req-1', branchId: 'branch-a' }]);
    const through = new Date(cutoff.getTime() - 2 * DAY);
    await run({ salesReturnExpiryThrough: through });
    expect(deps.returns).toHaveBeenCalledWith(through, cutoff, '', 250);
    expect(relay.request).toHaveBeenCalledWith('/records', { pcSeq: '42', records: [{ entity: 'sales_return', id: 'ret-1', branchId: 'branch-a', minRole: null, op: 'delete' }] });
    expect(relay.request).toHaveBeenCalledWith('/records', { pcSeq: '42', records: [
      { entity: 'sales_return_request', id: 'req-1', branchId: 'branch-a', minRole: null, op: 'delete' },
      { entity: 'sales_return_request_all', id: 'req-1', branchId: 'branch-a', minRole: 'ADMIN', op: 'delete' },
    ] });
    expect(deps.save).toHaveBeenCalledWith({ salesReturnExpiryThrough: cutoff });
  });

  it('only remembers the cutoff on its first run, sending nothing', async () => {
    await run({});
    expect(deps.returns).not.toHaveBeenCalled();
    expect(relay.request).not.toHaveBeenCalled();
    expect(deps.save).toHaveBeenCalledWith({ salesReturnExpiryThrough: cutoff });
  });

  it('runs at most once a day and saves nothing when out of time', async () => {
    await run({ salesReturnExpiryThrough: new Date(cutoff.getTime() - DAY + 60000) });
    expect(deps.returns).not.toHaveBeenCalled();
    await run({ salesReturnExpiryThrough: new Date(cutoff.getTime() - 2 * DAY) }, Date.now() - 1);
    expect(deps.save).not.toHaveBeenCalled();
  });
});

describe('return sync migration', () => {
  const sql = fs.readFileSync(path.resolve('backend/prisma/migrations/20261218100000_sales_return_mobile_sync/migration.sql'), 'utf8');
  it('logs every return and request change, a request once for its requester and once for admins', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION sync_capture_sales_returns()');
    expect(sql).not.toContain('CREATE FUNCTION sync_capture_sales_returns');
    expect(sql).toContain("VALUES ('sales_return', NEW.id, NEW.\"branchId\", 'upsert')");
    expect(sql).toContain('AFTER INSERT OR UPDATE ON sales_return_requests');
    expect(sql).toContain("VALUES ('sales_return_request'), ('sales_return_request_all')");
  });
  it('re-sends held returns and requests when a customer or product in them is renamed', () => {
    expect(sql).toContain('AFTER UPDATE OF name, phone ON customers');
    expect(sql).toContain('AFTER UPDATE OF name, model, barcode, sku ON products');
    expect(sql).toContain("interval '90 days'");
  });
  it('re-runs the snapshot so phones receive returns that already exist', () => {
    expect(sql).toContain('"snapshot_done" = false');
  });
});
