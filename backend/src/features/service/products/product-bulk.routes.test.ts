import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../app';
import { deleteBlocker } from './product-bulk.service';

const { bulk } = vi.hoisted(() => ({ bulk: { resolveIds: vi.fn(), archive: vi.fn(), delete: vi.fn() } }));
vi.mock('../../inventory/stock-read.service', () => ({ StockReadService: { catalogSelection: vi.fn(async () => ({ stockQuery: 'scoped' })), getMany: vi.fn(), get: vi.fn() } }));
vi.mock('./product-bulk.service', async (original) => ({ ...(await original<typeof import('./product-bulk.service')>()), ProductBulkService: bulk }));
vi.mock('../../../lib/prisma', async () => ({ prisma: { ...(await import('../../../test/branch-scope-fixture.js')).singleBranchRouteModels(), $queryRaw: vi.fn().mockResolvedValue([{ result: 1 }]) }, transactionModel: {}, activityLogModel: {} }));

const secret = process.env.JWT_SECRET!;
const admin = jwt.sign({ userId: '11111111-1111-4111-8111-111111111111', role: 'ADMIN' }, secret);
const employee = jwt.sign({ userId: '22222222-2222-4222-8222-222222222222', role: 'EMPLOYEE' }, secret);
const accountant = jwt.sign({ userId: '44444444-4444-4444-8444-444444444444', role: 'ACCOUNTANT' }, secret);
const ids = ['33333333-3333-4333-8333-333333333333', '55555555-5555-4555-8555-555555555555'];
const result = { action: 'DELETE', requested: 2, done: 1, doneIds: [ids[0]], kept: [{ id: ids[1], name: 'Fan', sku: 'HC-1', reason: 'SALES_HISTORY' }], keptByReason: { SALES_HISTORY: 1 } };

describe('bulk product routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bulk.resolveIds.mockImplementation(async (_action: string, body: { productIds?: string[] }) => body.productIds ?? ids);
    bulk.archive.mockResolvedValue({ ...result, action: 'ARCHIVE', done: 2, kept: [], keptByReason: {} });
    bulk.delete.mockResolvedValue(result);
  });

  it('archives and deletes the chosen products for an admin, with no reason or password', async () => {
    const archive = await request(app).post('/api/v1/products/bulk/archive').set('Authorization', `Bearer ${admin}`).send({ productIds: ids });
    expect(archive.status).toBe(200);
    expect(bulk.archive).toHaveBeenCalledWith(ids, expect.objectContaining({ role: 'ADMIN' }), expect.any(Object));
    const remove = await request(app).post('/api/v1/products/bulk/delete').set('Authorization', `Bearer ${admin}`).send({ productIds: ids });
    expect(remove.status).toBe(200);
    expect(remove.body.data).toEqual(result);
  });

  it('is admin only', async () => {
    for (const token of [employee, accountant]) {
      expect((await request(app).post('/api/v1/products/bulk/archive').set('Authorization', `Bearer ${token}`).send({ productIds: ids })).status).toBe(403);
      expect((await request(app).post('/api/v1/products/bulk/delete').set('Authorization', `Bearer ${token}`).send({ productIds: ids })).status).toBe(403);
    }
    expect(bulk.archive).not.toHaveBeenCalled();
    expect(bulk.delete).not.toHaveBeenCalled();
  });

  it('takes either chosen ids or the list filters with the confirmed count, never both', async () => {
    const send = (body: object) => request(app).post('/api/v1/products/bulk/delete').set('Authorization', `Bearer ${admin}`).send(body);
    expect((await send({})).status).toBe(400);
    expect((await send({ productIds: [] })).status).toBe(400);
    expect((await send({ productIds: ['not-an-id'] })).status).toBe(400);
    expect((await send({ productIds: ids, matching: { brand: 'Kozano' }, expectedCount: 2 })).status).toBe(400);
    expect((await send({ matching: { brand: 'Kozano' } })).status).toBe(400);
    expect((await send({ matching: { isActive: 'true' }, expectedCount: 2 })).status).toBe(400);
    expect((await send({ productIds: ids, reason: 'typed' })).status).toBe(400);
    expect(bulk.delete).not.toHaveBeenCalled();
    expect((await send({ matching: { brand: 'Kozano', stockStatus: 'LOW_STOCK' }, expectedCount: 2 })).status).toBe(200);
    expect(bulk.resolveIds).toHaveBeenCalledWith('DELETE', expect.objectContaining({ matching: { brand: 'Kozano', stockStatus: 'LOW_STOCK' }, expectedCount: 2 }), expect.any(Object), { stockQuery: 'scoped' });
  });

  it('is not mistaken for a product id route', async () => {
    expect((await request(app).post('/api/v1/products/bulk/archive').set('Authorization', `Bearer ${admin}`).send({ productIds: [ids[0]] })).status).toBe(200);
    expect(bulk.archive).toHaveBeenCalledTimes(1);
  });
});

describe('what keeps a product from being deleted', () => {
  const none = {
    salesOrderItems: 0, salesReturnItems: 0, salesStockFulfillments: 0, prepaidPurchases: 0,
    stockMovements: 0, transferLines: 0, costAdjustments: 0, stockExceptions: 0, branchStock: 0,
    supplierReceivingItems: 0, supplierPurchaseLines: 0, serviceJobs: 0, pricingCardPrints: 0, printJobItems: 0,
  };
  const clean = { stockQuantity: 0, unassignedQuantity: 0, valuedQuantity: 0, _count: none };

  it('lets a product with no history go', () => {
    expect(deleteBlocker(clean)).toBeNull();
  });

  it('names the history that keeps it', () => {
    expect(deleteBlocker({ ...clean, _count: { ...none, salesOrderItems: 1 } })).toBe('SALES_HISTORY');
    expect(deleteBlocker({ ...clean, _count: { ...none, prepaidPurchases: 1 } })).toBe('SALES_HISTORY');
    expect(deleteBlocker({ ...clean, _count: { ...none, stockMovements: 1 } })).toBe('STOCK_HISTORY');
    expect(deleteBlocker({ ...clean, _count: { ...none, branchStock: 1 } })).toBe('STOCK_HISTORY');
    expect(deleteBlocker({ ...clean, unassignedQuantity: 1 })).toBe('STOCK_HISTORY');
    expect(deleteBlocker({ ...clean, _count: { ...none, supplierPurchaseLines: 1 } })).toBe('PURCHASE_HISTORY');
    expect(deleteBlocker({ ...clean, _count: { ...none, serviceJobs: 1 } })).toBe('REPAIR_HISTORY');
    expect(deleteBlocker({ ...clean, _count: { ...none, printJobItems: 1 } })).toBe('PRINT_HISTORY');
  });

  it('puts sales first when a product has several kinds of history', () => {
    expect(deleteBlocker({ ...clean, _count: { ...none, serviceJobs: 2, stockMovements: 3, salesReturnItems: 1 } })).toBe('SALES_HISTORY');
  });
});
