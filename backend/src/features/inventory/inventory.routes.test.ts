import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StockMovementType } from '@prisma/client';

const { service } = vi.hoisted(() => ({
  service: {
    getInventorySummary: vi.fn(),
    getLowStockProducts: vi.fn(),
    getProductMovements: vi.fn(),
    getProductInventory: vi.fn(),
    getPendingOnboarding: vi.fn(),
    batchVerifyOpeningCount: vi.fn(),
    verifyOpeningCount: vi.fn(),
    addStock: vi.fn(),
    removeStock: vi.fn(),
    correctStockCount: vi.fn(),
    markDamagedLost: vi.fn(),
    returnToStock: vi.fn(),
    getMaintenanceStockIntegrity: vi.fn(),
  },
}));

vi.mock('./inventory.service', () => ({ InventoryService: service }));
vi.mock('../../lib/prisma', () => ({
  prisma: { $queryRaw: vi.fn().mockResolvedValue([{ result: 1 }]) },
  transactionModel: {},
  activityLogModel: {},
}));

vi.mock('../../middleware/branch-scope.middleware', () => ({ branchScopeMiddleware: (req: { branchScope?: unknown }, _res: unknown, next: () => void) => { req.branchScope = { mode: 'single', branchIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] }; next(); } }));

import { app } from '../../app';

const secret = process.env.JWT_SECRET!;
const productId = '11111111-1111-4111-8111-111111111111';
const admin = jwt.sign({ userId: '22222222-2222-4222-8222-222222222222', role: 'ADMIN' }, secret);
const employee = jwt.sign({ userId: '33333333-3333-4333-8333-333333333333', role: 'EMPLOYEE' }, secret);
const as = (token: string) => `Bearer ${token}`;
const result = { changed: true, product: { id: productId, stockQuantity: 3 }, movement: { id: 'movement' } };

describe('inventory routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    service.getInventorySummary.mockResolvedValue({ trackedProducts: 2, lowStockProducts: 1, outOfStockProducts: 1, recentMovements: [] });
    service.getLowStockProducts.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });
    service.getProductMovements.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });
    service.getProductInventory.mockResolvedValue({ product: { id: productId }, onboardingStatus: 'ONBOARDED', recentMovements: [] });
    service.getPendingOnboarding.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 50 });
    service.batchVerifyOpeningCount.mockResolvedValue({
      dryRun: false, batchId: '44444444-4444-4444-8444-444444444444', written: [], skipped: [], counts: { written: 0, skipped: 0 },
    });
    service.verifyOpeningCount.mockResolvedValue(result);
    for (const name of ['addStock', 'removeStock', 'correctStockCount', 'markDamagedLost', 'returnToStock'] as const) {
      service[name].mockResolvedValue(result);
    }
  });

  it('exposes opening-count verification to admins only and accepts zero', async () => {
    const url = `/api/v1/products/${productId}/opening-count`;
    const input = { verifiedCount: 0, reason: 'Verified empty shelf' };
    expect((await request(app).post(url).set('Authorization', as(employee)).send(input)).status).toBe(403);
    expect((await request(app).post(url).set('Authorization', as(admin)).send(input)).status).toBe(201);
    expect(service.verifyOpeningCount).toHaveBeenCalledWith(productId, input, expect.objectContaining({ role: 'ADMIN' }), expect.any(Object));
  });

  it('rejects negative opening counts, over-long reasons, and legacy password fields before the service', async () => {
    const url = `/api/v1/products/${productId}/opening-count`;
    expect((await request(app).post(url).set('Authorization', as(admin)).send({
      verifiedCount: -1, reason: 'Invalid count',
    })).status).toBe(400);
    expect((await request(app).post(url).set('Authorization', as(admin)).send({
      verifiedCount: 1, reason: 'x'.repeat(1001),
    })).status).toBe(400);
    expect((await request(app).post(url).set('Authorization', as(admin)).send({
      verifiedCount: 1, reason: 'Counted shelf', accountPassword: 'legacy-secret',
    })).status).toBe(400);
    expect(service.verifyOpeningCount).not.toHaveBeenCalled();
  });

  it('requires authentication on every inventory surface', async () => {
    for (const [method, path] of [
      ['get', '/api/v1/inventory/summary'],
      ['get', `/api/v1/products/${productId}/inventory`],
      ['post', `/api/v1/products/${productId}/stock-movements`],
    ] as const) expect((await request(app)[method](path)).status).toBe(401);
  });

  it('exposes summary, low stock, history, and product inventory to employees', async () => {
    expect((await request(app).get('/api/v1/inventory/summary').set('Authorization', as(employee))).status).toBe(200);
    expect((await request(app).get('/api/v1/inventory/low-stock?search=HC&page=1').set('Authorization', as(employee))).status).toBe(200);
    expect((await request(app).get('/api/v1/inventory/movements?page=1').set('Authorization', as(employee))).status).toBe(200);
    expect((await request(app).get(`/api/v1/products/${productId}/inventory`).set('Authorization', as(employee))).status).toBe(200);
    const pending = await request(app).get('/api/v1/inventory/onboarding/pending?search=Fan&page=2').set('Authorization', as(employee));
    expect(pending.status).toBe(200);
    expect(service.getPendingOnboarding).toHaveBeenCalledWith(expect.objectContaining({
      search: 'Fan', includeArchived: false, page: 2, pageSize: 50,
    }), expect.objectContaining({ role: 'EMPLOYEE' }), expect.objectContaining({ mode: 'single' }));
  });

  it('protects batch onboarding at the route and service boundary and uses dry-run status 200', async () => {
    const url = '/api/v1/inventory/onboarding/batch';
    const input = { items: [{ productId, openingCount: 0 }] };
    expect((await request(app).post(url).send(input)).status).toBe(401);
    expect((await request(app).post(url).set('Authorization', as(employee)).send(input)).status).toBe(403);

    const written = await request(app).post(url).set('Authorization', as(admin)).send(input);
    expect(written.status).toBe(201);
    expect(service.batchVerifyOpeningCount).toHaveBeenCalledWith(input, expect.objectContaining({ role: 'ADMIN' }), expect.any(Object));

    service.batchVerifyOpeningCount.mockResolvedValueOnce({
      dryRun: true, batchId: null, valid: [{ productId, openingCount: 0 }], skipped: [], counts: { valid: 1, skipped: 0 },
    });
    const dryRun = await request(app).post(url).set('Authorization', as(admin)).send({ ...input, dryRun: true });
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.data).toMatchObject({ dryRun: true, batchId: null, counts: { valid: 1, skipped: 0 } });
  });

  it('rejects malformed batches before the service', async () => {
    const url = '/api/v1/inventory/onboarding/batch';
    const valid = { items: [{ productId, openingCount: 0 }] };
    const invalid = [
      { ...valid, items: [] },
      { ...valid, items: Array.from({ length: 101 }, (_, index) => ({ productId: `${index.toString(16).padStart(8, '0')}-1111-4111-8111-111111111111`, openingCount: 0 })) },
      { ...valid, items: [...valid.items, ...valid.items] },
      { ...valid, items: [{ productId, openingCount: -1 }] },
      { ...valid, items: [{ productId, openingCount: 1.5 }] },
      { ...valid, items: [{ productId, openingCount: 100_001 }] },
      { ...valid, unexpected: true },
      { ...valid, reason: 'Legacy reason' },
      { ...valid, accountPassword: 'secret' },
    ];
    for (const input of invalid) {
      expect((await request(app).post(url).set('Authorization', as(admin)).send(input)).status).toBe(400);
    }
    expect(service.batchVerifyOpeningCount).not.toHaveBeenCalled();
  });

  it.each([
    [StockMovementType.MANUAL_ADD, 'addStock', employee, {}],
    [StockMovementType.RETURN_TO_STOCK, 'returnToStock', employee, {}],
    [StockMovementType.MANUAL_REMOVE, 'removeStock', admin, { accountPassword: 'secret' }],
    [StockMovementType.STOCK_COUNT, 'correctStockCount', admin, { accountPassword: 'secret' }],
    [StockMovementType.DAMAGE_LOSS, 'markDamagedLost', admin, { accountPassword: 'secret' }],
  ])('dispatches %s through the sole quantity-write endpoint', async (movementType, method, token, extra) => {
    const response = await request(app)
      .post(`/api/v1/products/${productId}/stock-movements`)
      .set('Authorization', as(token as string))
      .send({ movementType, quantity: movementType === StockMovementType.STOCK_COUNT ? 0 : 2, expectedBefore: 1, reason: 'Verified stock action', ...extra });
    expect(response.status).toBe(201);
    expect(service[method as keyof typeof service]).toHaveBeenCalledTimes(1);
  });

  it('needs no password from an admin, drops one an older client sends, and rejects reserved or zero-change types', async () => {
    const url = `/api/v1/products/${productId}/stock-movements`;
    for (const extra of [{}, { accountPassword: 'old-client-secret' }, { accountPassword: '' }]) {
      service.removeStock.mockResolvedValueOnce({ changed: true });
      expect((await request(app).post(url).set('Authorization', as(admin)).send({
        movementType: StockMovementType.MANUAL_REMOVE, quantity: 1, reason: 'Correction', ...extra,
      })).status).toBe(201);
      expect(service.removeStock.mock.lastCall![1]).not.toHaveProperty('accountPassword');
    }
    expect((await request(app).post(url).set('Authorization', as(admin)).send({
      movementType: StockMovementType.PURCHASE_RECEIPT, quantity: 1, reason: 'Not wired',
    })).status).toBe(400);
    expect((await request(app).post(url).set('Authorization', as(employee)).send({
      movementType: StockMovementType.MANUAL_ADD, quantity: 0, reason: 'No change',
    })).status).toBe(400);
  });
});
