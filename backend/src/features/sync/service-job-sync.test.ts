import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncWorkerState } from '@prisma/client';

const mocks = vi.hoisted(() => ({
  db: {
    $transaction: vi.fn(), $executeRaw: vi.fn(),
    syncChange: { findMany: vi.fn(), findFirst: vi.fn() },
    serviceAudit: { findFirst: vi.fn() },
  },
  repairer: vi.fn(), get: vi.fn(), counts: vi.fn(), inScope: vi.fn(),
  activity: vi.fn(async (branchId: string) => ({ branchId, items: [] })),
}));
vi.mock('../../lib/prisma', () => ({ prisma: mocks.db }));
vi.mock('../branches/parent-branch', () => ({ assertRecordInScope: mocks.inScope, documentBranch: vi.fn() }));
vi.mock('../service/service-jobs/service-jobs.service', () => ({ ServiceJobsService: { get: mocks.get } }));
vi.mock('../service/service-jobs/service-jobs.repository', () => ({ ServiceJobsRepository: { repairer: mocks.repairer }, ACTIVE_ADMIN: {} }));
vi.mock('../service/service-jobs/service-job-photos', () => ({ serviceJobPhotoCounts: mocks.counts }));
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
vi.mock('./activity-feed-records', async (original) => ({ ...await original<typeof import('./activity-feed-records')>(), loadActivityFeed: mocks.activity }));

import { NotFoundError } from '../../lib/errors';
import { buildSyncRecord, readChanges } from './sync-feed.service';
import { closedBetween, loadServiceJob, serviceJobSnapshotWhere } from './service-job-records';
import { expireServiceJobs, type ServiceJobExpiryDependencies } from './worker/service-job-expiry';

const scope = { mode: 'all' as const, branchIds: ['branch-a'] };
const change = (seq: number, entity: string, entityId: string, op = 'upsert') => ({
  seq: BigInt(seq), entity, entityId, branchId: 'branch-a', op, changedAt: new Date(),
});
const now = new Date('2027-03-01T10:00:00Z');
const DAY = 86400000;
/** The job as `ServiceJobsService.get` serializes it (dates as business dates, money as strings). */
const job = (over: Record<string, unknown> = {}) => ({
  id: 'job-1', branchId: 'branch-a', jobNumber: 'SV-2027-0007',
  customerId: 'cust-1', customer: { id: 'cust-1', name: 'Customer One', phone: '+961 70 000 000', isActive: true },
  productId: 'prod-1', product: { id: 'prod-1', name: 'Washer', model: 'W-9', brand: 'Acme', barcode: '123', isActive: true },
  manualProductName: null, manualProductModel: null, manualProductBrand: null, manualProductNotes: null,
  quantity: 2, repairBy: { id: 'admin-1', fullName: 'Samir', username: 'samir' }, supplier: { id: 'sup-1', name: 'Acme Lebanon' },
  serialNumber: 'SN-9', accessoriesReceived: 'Hose', idempotencyKey: 'action-1',
  requestType: 'WORKSHOP_DROP_OFF', issueDescription: 'Does not spin', requestedPartName: null,
  routingDecision: null, companyName: null, warrantyStatus: 'UNDER_WARRANTY', warrantyNotes: 'internal', warrantyProvider: 'Acme',
  warrantyExpiresAt: '2027-06-01', estimatedPrice: '40.00', finalPrice: null, currency: 'USD', exchangeRate: '1',
  baseEstimatedPrice: '40', baseFinalPrice: null, priceNotes: 'quoted by phone',
  serviceCreatedDate: '2027-02-27', homeVisitScheduledDate: null, sentToCompanyDate: null, receivedFromCompanyDate: null, returnedToCustomerDate: null,
  status: 'IN_WORKSHOP_REPAIR', notes: 'Left at the counter',
  createdById: 'staff-1', createdBy: { id: 'staff-1', fullName: 'Rami', username: 'rami' }, updatedById: null, updatedBy: null,
  createdAt: new Date('2027-02-27T09:00:00Z'), updatedAt: new Date('2027-02-28T09:00:00Z'),
  completedAt: null, cancelledAt: null, cancelledById: null, cancelledBy: null, cancelledReason: null,
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.$transaction.mockImplementation(async (operation: (tx: unknown) => unknown) => operation(mocks.db));
  mocks.db.syncChange.findFirst.mockResolvedValue(null);
  mocks.get.mockResolvedValue(job());
  mocks.counts.mockResolvedValue({ intake: 2, delivery: 0 });
  mocks.db.serviceAudit.findFirst.mockResolvedValue({ action: 'CHANGE_STATUS', afterValues: { status: 'IN_WORKSHOP_REPAIR' },
    changedAt: new Date('2027-02-28T09:00:00Z'), changedByName: 'Rami' });
});

describe('service job records', () => {
  it('copies a job to every role in its branch with what the phone shows, and nothing internal', async () => {
    const record = await buildSyncRecord(change(1, 'service_job', 'job-1'), scope);
    expect(mocks.inScope).toHaveBeenCalledWith('serviceJob', 'job-1', scope);
    expect(record).toMatchObject({ entity: 'service_job', id: 'job-1', branchId: 'branch-a', minRole: null, op: 'upsert', data: {
      jobNumber: 'SV-2027-0007', customer: { id: 'cust-1', name: 'Customer One', phone: '+961 70 000 000' },
      product: { id: 'prod-1', name: 'Washer', model: 'W-9' }, manualProduct: null, serialNumber: 'SN-9', accessoriesReceived: 'Hose',
      quantity: 2, repairBy: { id: 'admin-1', fullName: 'Samir' }, supplier: { id: 'sup-1', name: 'Acme Lebanon' },
      issueDescription: 'Does not spin', status: 'IN_WORKSHOP_REPAIR', warrantyStatus: 'UNDER_WARRANTY', warrantyExpiresAt: '2027-06-01',
      estimatedPrice: '40.00', finalPrice: null, serviceCreatedDate: '2027-02-27', photos: { intake: 2, delivery: 0 }, closedAt: null,
      lastChange: { status: 'IN_WORKSHOP_REPAIR', at: '2027-02-28T09:00:00.000Z', byName: 'Rami' } } });
    expect(record).not.toHaveProperty('userId');
    const data = JSON.stringify(record);
    // Audit-only, accounting and repeat-protection fields stay on the PC.
    for (const hidden of ['idempotencyKey', 'exchangeRate', 'baseEstimatedPrice', 'priceNotes', 'warrantyNotes', 'createdById', 'username'])
      expect(data).not.toContain(hidden);
  });

  it("sends the admins' names to every role, and a removal once somebody is no longer an active admin", async () => {
    mocks.repairer.mockResolvedValueOnce({ id: 'admin-1', fullName: 'Samir' });
    expect(await buildSyncRecord(change(1, 'repairer', 'admin-1'), scope)).toEqual({ entity: 'repairer', id: 'admin-1', branchId: null, minRole: null, op: 'upsert', data: { id: 'admin-1', fullName: 'Samir' } });
    mocks.repairer.mockResolvedValueOnce(null);
    expect(await buildSyncRecord(change(1, 'repairer', 'admin-1'), scope)).toBeNull();
  });

  it('drops a job closed before the 90-day cutoff, keeps one closed after it, and keeps any open job', async () => {
    mocks.get.mockResolvedValueOnce(job({ status: 'DELIVERED_TO_CUSTOMER', completedAt: new Date(now.getTime() - 91 * DAY) }));
    expect(await loadServiceJob('job-1', scope, now)).toBeNull();
    mocks.get.mockResolvedValueOnce(job({ status: 'CANCELLED', cancelledAt: new Date(now.getTime() - 89 * DAY), cancelledReason: 'Customer left' }));
    expect(await loadServiceJob('job-1', scope, now)).toMatchObject({ status: 'CANCELLED', cancelledReason: 'Customer left' });
    mocks.get.mockResolvedValueOnce(job({ serviceCreatedDate: '2026-01-01', updatedAt: new Date('2026-01-02T00:00:00Z') }));
    expect(await loadServiceJob('job-1', scope, now)).toMatchObject({ status: 'IN_WORKSHOP_REPAIR', closedAt: null });
  });

  it('sends a delete when a job leaves scope, is expired, or is removed', async () => {
    mocks.db.syncChange.findMany.mockResolvedValue([
      change(1, 'service_job', 'job-gone', 'delete'), change(2, 'service_job', 'job-other'), change(3, 'service_job', 'job-old'),
    ]);
    mocks.inScope.mockImplementation(async (_kind: string, id: string) => { if (id === 'job-other') throw new NotFoundError('Service job not found'); });
    mocks.get.mockResolvedValueOnce(job({ id: 'job-old', status: 'NOT_REPAIRABLE', completedAt: new Date('2020-01-01T00:00:00Z') }));
    const feed = await readChanges(0, 500, scope, { system: true });
    expect(feed.records.filter((record) => record.entity === 'service_job')).toEqual(['job-gone', 'job-other', 'job-old'].map((id) =>
      ({ entity: 'service_job', id, branchId: 'branch-a', minRole: null, op: 'delete' })));
    // A service job change refreshes the branch's recent-activity feed once.
    expect(feed.records.filter((record) => record.entity === 'activity_feed')).toEqual([expect.objectContaining({ id: 'branch-a', op: 'upsert' })]);
  });

  it('snapshots open jobs and jobs closed since the cutoff, using the same closing time as the sweep', () => {
    const where = serviceJobSnapshotWhere(now);
    expect(where.OR?.[0]).toEqual({ status: { notIn: ['DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'CANCELLED', 'NOT_REPAIRABLE'] } });
    const from = new Date(now.getTime() - 90 * DAY);
    expect(where.OR?.[1]).toEqual(closedBetween(from));
    expect(closedBetween(from, now).OR).toEqual([
      { completedAt: { gte: from, lt: now } },
      { completedAt: null, cancelledAt: { gte: from, lt: now } },
      { completedAt: null, cancelledAt: null, updatedAt: { gte: from, lt: now } },
    ]);
  });
});

describe('daily expiry of jobs closed more than 90 days ago', () => {
  const relay = { request: vi.fn() };
  const deps = { now: () => now, page: vi.fn(), save: vi.fn() };
  const cutoff = new Date(now.getTime() - 90 * DAY);
  const run = (state: Partial<SyncWorkerState>, deadline = Infinity) =>
    expireServiceJobs({ lastPushedSeq: '42', serviceJobExpiryThrough: null, ...state } as SyncWorkerState, relay, deadline, deps as unknown as ServiceJobExpiryDependencies);

  it('sends a branch delete for each job that crossed the line, then remembers the sweep', async () => {
    deps.page.mockResolvedValueOnce([{ id: 'job-1', branchId: 'branch-a' }, { id: 'job-2', branchId: 'branch-b' }]);
    await run({});
    expect(deps.page).toHaveBeenCalledWith(new Date(cutoff.getTime() - 90 * DAY), cutoff, '', 500);
    expect(relay.request).toHaveBeenCalledWith('/records', { pcSeq: '42', records: [
      { entity: 'service_job', id: 'job-1', branchId: 'branch-a', minRole: null, op: 'delete' },
      { entity: 'service_job', id: 'job-2', branchId: 'branch-b', minRole: null, op: 'delete' },
    ] });
    expect(deps.save).toHaveBeenCalledWith({ serviceJobExpiryThrough: cutoff });
  });

  it('runs at most once a day, pages past 500, and saves nothing when out of time', async () => {
    await run({ serviceJobExpiryThrough: new Date(cutoff.getTime() - DAY + 60000) });
    expect(deps.page).not.toHaveBeenCalled();
    const through = new Date(cutoff.getTime() - DAY);
    deps.page.mockResolvedValueOnce(Array.from({ length: 500 }, (_, n) => ({ id: `job-${String(n).padStart(4, '0')}`, branchId: 'b' })));
    deps.page.mockResolvedValueOnce([{ id: 'job-9999', branchId: 'b' }]);
    await run({ serviceJobExpiryThrough: through });
    expect(deps.page).toHaveBeenNthCalledWith(2, through, cutoff, 'job-0499', 500);
    expect(relay.request).toHaveBeenCalledTimes(2);
    expect(deps.save).toHaveBeenCalledTimes(1);
    vi.resetAllMocks();
    await run({}, Date.now() - 1);
    expect(deps.save).not.toHaveBeenCalled();
  });
});

describe('service job sync migration', () => {
  const sql = fs.readFileSync(path.resolve('backend/prisma/migrations/20261216100000_service_job_photos_mobile_sync/migration.sql'), 'utf8');
  const body = (name: string) => sql.split(`CREATE FUNCTION ${name}()`)[1].split('$$;')[0];
  it('logs every job change, and re-sends a job when a photo is added or removed', () => {
    expect(sql).toContain('AFTER INSERT OR UPDATE OR DELETE ON service_jobs FOR EACH ROW EXECUTE FUNCTION sync_capture_service_jobs()');
    expect(body('sync_capture_service_jobs')).toContain("VALUES ('service_job', r.\"id\", r.\"branchId\"");
    expect(sql).toContain('AFTER INSERT OR DELETE ON service_job_photos FOR EACH ROW EXECUTE FUNCTION sync_capture_service_job_photos()');
    expect(body('sync_capture_service_job_photos')).toContain("SELECT 'service_job', j.id, j.\"branchId\", 'upsert' FROM service_jobs j WHERE j.id = job_id");
  });
  it('re-sends the jobs phones hold when their customer is renamed or re-numbered, or their product renamed', () => {
    expect(sql).toMatch(/AFTER UPDATE OF name, phone ON customers\s+FOR EACH ROW WHEN \(OLD\.name IS DISTINCT FROM NEW\.name OR OLD\.phone IS DISTINCT FROM NEW\.phone\)/);
    expect(sql).toMatch(/AFTER UPDATE OF name, model ON products\s+FOR EACH ROW WHEN \(OLD\.name IS DISTINCT FROM NEW\.name OR OLD\.model IS DISTINCT FROM NEW\.model\)/);
    const parent = body('sync_capture_service_job_parent');
    expect(parent).toContain("CASE WHEN TG_TABLE_NAME = 'customers' THEN j.\"customerId\" ELSE j.\"productId\" END) = NEW.id");
    expect(parent).toContain("COALESCE(j.\"completedAt\", j.\"cancelledAt\", j.\"updatedAt\") >= now() - interval '90 days'");
  });
  it('starts a fresh snapshot so existing jobs reach phones', () => {
    expect(sql).toContain('UPDATE "sync_worker_state" SET "snapshot_done" = false, "snapshot_progress" = NULL;');
  });
});
