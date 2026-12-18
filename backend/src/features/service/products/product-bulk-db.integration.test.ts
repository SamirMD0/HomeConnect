import { randomUUID } from 'node:crypto';
import { Role, ServiceAuditAction } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../../lib/prisma';
import { isIsolatedTestDatabase } from '../../../test/database';
import { ProductBulkService } from './product-bulk.service';

const enabled = process.env.RUN_SYNC_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL);
const marker = randomUUID().slice(0, 8);
const adminId = randomUUID();
const employeeId = randomUUID();
const admin = { userId: adminId, role: Role.ADMIN };
const context = { requestId: `bulk-${marker}`, ipAddress: '127.0.0.1' };
const created: string[] = [];

async function product(label: string, data: { isActive?: boolean; stockQuantity?: number } = {}) {
  const id = randomUUID();
  await prisma.product.create({ data: { id, sku: `BULK-${marker}-${created.length}`, name: `Bulk ${label} ${marker}`, model: 'Bulk', createdById: adminId, ...data } });
  created.push(id);
  return id;
}

const syncOps = async (ids: string[], afterSeq: bigint) => (await prisma.syncChange.findMany({
  where: { entity: 'product', entityId: { in: ids }, seq: { gt: afterSeq } }, orderBy: { seq: 'asc' },
})).map((row) => [row.entityId, row.op]);
const latestSeq = async () => (await prisma.syncChange.aggregate({ _max: { seq: true } }))._max.seq ?? 0n;

(enabled ? describe : describe.skip)('bulk product archive and delete, on an isolated database', () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: adminId, username: `bulk_admin_${marker}`, fullName: 'Bulk Admin', password: 'x', role: Role.ADMIN } });
    await prisma.user.create({ data: { id: employeeId, username: `bulk_emp_${marker}`, fullName: 'Bulk Employee', password: 'x', role: Role.EMPLOYEE } });
  }, 30000);

  afterAll(async () => {
    await prisma.serviceAudit.deleteMany({ where: { changedById: adminId } }).catch(() => undefined);
    await prisma.stockMovement.deleteMany({ where: { productId: { in: created } } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: { in: created } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: [adminId, employeeId] } } }).catch(() => undefined);
  }, 30000);

  it('archives many products at once, with an audit row and a sync record for each', async () => {
    const ids = [await product('A1'), await product('A2'), await product('A3')];
    const already = await product('A4', { isActive: false });
    const missing = randomUUID();
    const before = await latestSeq();

    const result = await ProductBulkService.archive([...ids, already, missing], admin, context);

    expect(result).toMatchObject({ action: 'ARCHIVE', requested: 5, done: 3, keptByReason: { ALREADY_ARCHIVED: 1, NOT_FOUND: 1 } });
    expect(result.doneIds.sort()).toEqual([...ids].sort());
    expect(await prisma.product.count({ where: { id: { in: ids }, isActive: false } })).toBe(3);
    const audits = await prisma.serviceAudit.findMany({ where: { recordId: { in: ids }, action: ServiceAuditAction.ARCHIVE } });
    expect(audits).toHaveLength(3);
    expect(audits.every((row) => row.reason.length > 0 && row.changedById === adminId)).toBe(true);
    // The phones learn about each archive the same way as a single one: an upsert.
    expect((await syncOps(ids, before)).filter(([, op]) => op === 'upsert').map(([id]) => id).sort()).toEqual([...ids].sort());
  }, 60000);

  it('deletes archived products without history and keeps the ones with history, saying why', async () => {
    const free = [await product('D1', { isActive: false }), await product('D2', { isActive: false })];
    const withMovement = await product('D3', { isActive: false });
    await prisma.stockMovement.create({ data: { productId: withMovement, movementType: 'OPENING_BALANCE', quantityChange: 0, quantityBefore: 0, quantityAfter: 0, reason: 'Bulk delete guard', createdById: adminId } });
    const withStock = await product('D4', { isActive: false, stockQuantity: 2 });
    const active = await product('D5');
    const before = await latestSeq();

    const result = await ProductBulkService.delete([...free, withMovement, withStock, active], admin, context);

    expect(result).toMatchObject({ action: 'DELETE', requested: 5, done: 2, keptByReason: { STOCK_HISTORY: 2, NOT_ARCHIVED: 1 } });
    expect(result.kept.find((item) => item.id === withMovement)).toMatchObject({ reason: 'STOCK_HISTORY', name: expect.stringContaining('D3') });
    expect(await prisma.product.count({ where: { id: { in: free } } })).toBe(0);
    expect(await prisma.product.count({ where: { id: { in: [withMovement, withStock, active] } } })).toBe(3);
    // A tombstone per deleted product, nothing for the kept ones.
    expect((await syncOps([...free, withMovement, withStock, active], before)).sort()).toEqual(free.map((id) => [id, 'delete']).sort());
    const audits = await prisma.serviceAudit.findMany({ where: { recordId: { in: free }, action: ServiceAuditAction.DELETE } });
    expect(audits).toHaveLength(2);
    expect(audits[0].beforeValues).toMatchObject({ sku: expect.stringContaining(`BULK-${marker}`) });
  }, 60000);

  it('resolves every product matching the filters and refuses a count that changed', async () => {
    const ids = [await product('M1', { isActive: false }), await product('M2', { isActive: false })];
    await product('M3');
    // The marker is in every name and SKU of this run, so it matches only these.
    const exact = { search: marker, hasBarcode: undefined, trackStock: undefined };
    const archived = await ProductBulkService.matchingIds(exact, false, admin);
    expect(archived).toEqual(expect.arrayContaining(ids));
    expect(archived.every((id) => created.includes(id))).toBe(true);
    await expect(ProductBulkService.resolveIds('DELETE', { matching: exact, expectedCount: archived.length + 1 }, admin))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(await ProductBulkService.resolveIds('DELETE', { matching: exact, expectedCount: archived.length }, admin)).toEqual(archived);
  }, 60000);

  it('refuses anyone who is not an admin and changes nothing', async () => {
    const id = await product('E1');
    await expect(ProductBulkService.archive([id], { userId: employeeId, role: Role.EMPLOYEE }, context)).rejects.toMatchObject({ statusCode: 403 });
    expect(await prisma.product.findUniqueOrThrow({ where: { id } })).toMatchObject({ isActive: true });
  }, 30000);
});
