import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncWorkerState } from '@prisma/client';

const mocks = vi.hoisted(() => ({ db: { printJob: { findFirst: vi.fn(), findMany: vi.fn() }, branch: { findUnique: vi.fn() } } }));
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
import { loadPrintJob, printJobSnapshotWhere, printJobsClosedBetween } from './print-job-records';
import { expirePrintJobs, type PrintJobExpiryDependencies } from './worker/print-job-expiry';
import { USER_SCOPED_ENTITIES } from '../../../../shared/user-scoped-records';

const DAY = 86400000;
const now = new Date('2027-03-01T10:00:00Z');
const scope = { mode: 'all' as const, branchIds: ['branch-a'] };
const change = (entityId = 'job-1') => ({ entity: 'print_job', entityId, branchId: 'branch-a' });
const jobRow = (over: Record<string, unknown> = {}) => ({
  id: 'job-1', branchId: 'branch-a', kind: 'PRICING_CARD', status: 'WAITING', copies: 2, note: null, templateId: null, template: null,
  requestedById: 'user-1', createdAt: new Date('2027-02-28T09:00:00Z'), printedAt: null, printedBy: null, dismissedAt: null, dismissedBy: null, dismissReason: null,
  items: [{ productId: 'p-1', product: { name: 'Washer', model: 'W-9', sku: 'HC-1', barcode: '123456' } }, { productId: 'p-2', product: { name: 'Dryer', model: null, sku: 'HC-2', barcode: null } }],
  ...over,
});
beforeEach(() => { vi.resetAllMocks(); mocks.db.printJob.findFirst.mockResolvedValue(jobRow()); });

describe('print request records', () => {
  it("sends a request to its requester's phones only, with live product names and no price or cost", async () => {
    const record = await buildSyncRecord(change(), scope);
    expect(record).toMatchObject({ entity: 'print_job', id: 'job-1', branchId: 'branch-a', minRole: null, userId: 'user-1', op: 'upsert' });
    expect((record as { data: unknown }).data).toMatchObject({ kind: 'PRICING_CARD', status: 'WAITING', copies: 2,
      items: [{ productId: 'p-1', name: 'Washer', model: 'W-9', sku: 'HC-1', barcode: '123456' }, { productId: 'p-2', name: 'Dryer' }] });
    expect(USER_SCOPED_ENTITIES).toContain('print_job');
    expect(JSON.stringify(mocks.db.printJob.findFirst.mock.calls[0][0].select)).not.toMatch(/cost|price/i);
    expect(JSON.stringify(record)).not.toMatch(/cost|price/i);
  });

  it('is absent for a branch outside the PC scope', async () => {
    mocks.db.printJob.findFirst.mockResolvedValue(null);
    expect(await buildSyncRecord(change(), { mode: 'all', branchIds: ['branch-z'] })).toBeNull();
    expect(mocks.db.printJob.findFirst.mock.calls[0][0].where).toMatchObject({ branchId: { in: ['branch-z'] } });
  });

  it('shows who printed or dismissed it', async () => {
    mocks.db.printJob.findFirst.mockResolvedValue(jobRow({ status: 'PRINTED', printedAt: new Date(now.getTime() - DAY), printedBy: { fullName: 'Sam' }, templateId: 't-1', template: { name: 'Standard' } }));
    expect(await loadPrintJob('job-1', scope, now)).toMatchObject({ status: 'PRINTED', printedByName: 'Sam', templateName: 'Standard' });
  });

  it('keeps a waiting request of any age and drops a closed one after 30 days', async () => {
    mocks.db.printJob.findFirst.mockResolvedValueOnce(jobRow({ createdAt: new Date(now.getTime() - 90 * DAY) }));
    expect(await loadPrintJob('job-1', scope, now)).not.toBeNull();
    mocks.db.printJob.findFirst.mockResolvedValueOnce(jobRow({ status: 'PRINTED', printedAt: new Date(now.getTime() - 31 * DAY) }));
    expect(await loadPrintJob('job-1', scope, now)).toBeNull();
    mocks.db.printJob.findFirst.mockResolvedValueOnce(jobRow({ status: 'DISMISSED', dismissedAt: new Date(now.getTime() - 31 * DAY) }));
    expect(await loadPrintJob('job-1', scope, now)).toBeNull();
    mocks.db.printJob.findFirst.mockResolvedValueOnce(jobRow({ status: 'DISMISSED', dismissedAt: new Date(now.getTime() - 29 * DAY) }));
    expect(await loadPrintJob('job-1', scope, now)).not.toBeNull();
    const cutoff = new Date(now.getTime() - 30 * DAY);
    expect(printJobSnapshotWhere(now)).toEqual({ OR: [{ status: 'WAITING' }, { printedAt: { gte: cutoff } }, { dismissedAt: { gte: cutoff } }] });
    expect(printJobsClosedBetween(cutoff, now)).toEqual({ OR: [{ status: 'PRINTED', printedAt: { gte: cutoff, lt: now } }, { status: 'DISMISSED', dismissedAt: { gte: cutoff, lt: now } }] });
  });
});

describe('daily expiry of print requests past 30 days', () => {
  const relay = { request: vi.fn() };
  const deps = { now: () => now, page: vi.fn(), save: vi.fn() };
  const cutoff = new Date(now.getTime() - 30 * DAY);
  const run = (state: Partial<SyncWorkerState>, deadline = Infinity) =>
    expirePrintJobs({ lastPushedSeq: '42', printJobExpiryThrough: null, ...state } as SyncWorkerState, relay, deadline, deps as unknown as PrintJobExpiryDependencies);
  beforeEach(() => { deps.page.mockResolvedValue([]); });

  it('deletes each request that crossed the line, then remembers the sweep', async () => {
    deps.page.mockResolvedValueOnce([{ id: 'job-1', branchId: 'branch-a' }]);
    const through = new Date(cutoff.getTime() - 2 * DAY);
    await run({ printJobExpiryThrough: through });
    expect(deps.page).toHaveBeenCalledWith(through, cutoff, '', 250);
    expect(relay.request).toHaveBeenCalledWith('/records', { pcSeq: '42', records: [{ entity: 'print_job', id: 'job-1', branchId: 'branch-a', minRole: null, op: 'delete' }] });
    expect(deps.save).toHaveBeenCalledWith({ printJobExpiryThrough: cutoff });
  });
  it('only remembers the cutoff on its first run, sending nothing', async () => {
    await run({});
    expect(deps.page).not.toHaveBeenCalled();
    expect(relay.request).not.toHaveBeenCalled();
    expect(deps.save).toHaveBeenCalledWith({ printJobExpiryThrough: cutoff });
  });
  it('runs at most once a day and saves nothing when out of time', async () => {
    await run({ printJobExpiryThrough: new Date(cutoff.getTime() - DAY + 60000) });
    expect(deps.page).not.toHaveBeenCalled();
    await run({ printJobExpiryThrough: new Date(cutoff.getTime() - 2 * DAY) }, Date.now() - 1);
    expect(deps.save).not.toHaveBeenCalled();
  });
});

describe('print queue sync migration', () => {
  const sql = fs.readFileSync(path.resolve('backend/prisma/migrations/20261219100000_print_jobs_mobile_sync/migration.sql'), 'utf8');
  it('logs every request change and re-sends a product when its card is printed', () => {
    expect(sql).toContain('CREATE FUNCTION sync_capture_print_jobs()');
    expect(sql).toContain('AFTER INSERT ON pricing_card_prints');
  });
  it('re-sends held requests and products when a name or template they carry changes', () => {
    expect(sql).toContain('sync_capture_print_job_parent');
    expect(sql).toContain('sync_capture_card_template_change');
  });
  it('re-runs the snapshot so phones receive requests that already exist', () => {
    expect(sql).toContain('"snapshot_done" = false');
  });
});
