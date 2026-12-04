import { assertPhase2aDatabase, retirePhase2aBranches } from '../../test/phase2a-database';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
vi.unmock('../../lib/user-session-status');
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { BranchStockService } from './branch-stock.service';

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
afterAll(async () => { try { await retirePhase2aBranches(db, [admin]); } finally { await db.$disconnect(); } });
const admin = randomUUID(), staff = randomUUID(), a = randomUUID(), b = randomUUID(), productId = randomUUID();
let app: typeof import('../../app')['app'];
const single = (branchId: string) => ({ mode: 'single' as const, branchIds: [branchId] });

database('branch stock access and disclosure', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.createMany({ data: [
      { id: admin, username: admin, password: 'unused', fullName: 'Stock access admin', role: 'ADMIN' },
      { id: staff, username: staff, password: 'unused', fullName: 'Stock access accountant', role: 'ACCOUNTANT' },
    ] });
    await db.branch.createMany({ data: [a, b].map((id) => ({ id, code: id, name: id, createdById: admin })) });
    await db.userBranchAccess.create({ data: { userId: staff, branchId: a, grantedById: admin } });
    await db.product.create({ data: { id: productId, sku: productId, name: 'Stock disclosure fixture', model: 'P2A', trackStock: true, createdById: admin } });
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: a, quantity: 1, userId: admin, reason: 'A' }));
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: b, quantity: 13, userId: admin, reason: 'B' }));
    await runFinancialTransaction((tx) => BranchStockService.change(tx, { productId, branchId: null, quantityChange: 2, movementType: 'UNASSIGNED_ADD', userId: admin, reason: 'Old undo' }));
    // Compile the application once in setup; individual HTTP assertions retain a 30s limit.
    app = (await import('../../app.js')).app;
  }, 90_000);

  it('gives staff only authorized quantities, even in All, while admins get the on-hand total and unassigned', async () => {
    const { StockReadService } = await import('./stock-read.service.js');
    const staffView = await StockReadService.get(productId, { userId: staff, role: 'ACCOUNTANT' }, { mode: 'all', branchIds: [a] });
    expect(staffView.quantity).toBe(1); expect(staffView.total).toBe(1);
    expect(staffView.branches.map((row) => row.branchId)).toEqual([a]);
    expect(staffView.unassigned).toBeUndefined();
    const adminView = await StockReadService.get(productId, { userId: admin, role: 'ADMIN' }, single(a));
    expect(adminView.quantity).toBe(1); expect(adminView.total).toBe(16); expect(adminView.unassigned).toBe(2);
  });

  it('refuses a guessed branch and immediately honors a revoked grant', async () => {
    const { StockReadService } = await import('./stock-read.service.js');
    await expect(StockReadService.get(productId, { userId: staff, role: 'ACCOUNTANT' }, single(b))).rejects.toThrow(/access|found/i);
    await db.userBranchAccess.delete({ where: { userId_branchId: { userId: staff, branchId: a } } });
    try { await expect(StockReadService.get(productId, { userId: staff, role: 'ADMIN' }, single(a))).rejects.toThrow(); }
    finally { await db.userBranchAccess.create({ data: { userId: staff, branchId: a, grantedById: admin } }); }
  });

  it('refuses all-scope writes even with exactly one authorized branch', async () => {
    const { InventoryService } = await import('./inventory.service.js');
    await expect(InventoryService.addStock(productId, { quantity: 1, reason: 'No All writes' }, { userId: staff, role: 'ACCOUNTANT' }, { branchScope: { mode: 'all', branchIds: [a] } })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('scopes HTTP product, movement and mutation responses and denies guessed branch IDs', async () => {
    const token = jwt.sign({ userId: staff, role: 'ACCOUNTANT' }, process.env.JWT_SECRET!);
    const product = await request(app).get(`/api/v1/products/${productId}`).set('Authorization', `Bearer ${token}`).set('X-Branch-Scope', a);
    expect(product.status).toBe(200); expect(product.body.data.stockQuantity).toBe(1);
    expect(product.body.data.stock.branches.map((row: { branchId: string }) => row.branchId)).toEqual([a]);
    expect(product.body.data.stock.unassigned).toBeUndefined();
    const guessed = await request(app).get(`/api/v1/products/${productId}/inventory`).set('Authorization', `Bearer ${token}`).set('X-Branch-Scope', b);
    expect(guessed.status).toBe(403);
    const history = await request(app).get(`/api/v1/inventory/movements?productId=${productId}&branchId=${b}`).set('Authorization', `Bearer ${token}`).set('X-Branch-Scope', a);
    expect(history.status).toBe(404);
    const write = await request(app).post(`/api/v1/products/${productId}/stock-movements`).set('Authorization', `Bearer ${token}`).set('X-Branch-Scope', 'all').send({ movementType: 'MANUAL_ADD', quantity: 1, reason: 'Forbidden All write' });
    expect(write.status).toBe(409);
  }, 30_000);
  it('warns admins about unassigned archived goods while staff receive no unassigned count', async () => {
    const id = randomUUID();
    await db.product.create({ data: { id, sku: id, name: 'Archived unassigned fixture', model: 'P2A', isActive: false, trackStock: true, stockQuantity: 3, unassignedQuantity: 3, unassignedStartingQuantity: 3, createdById: admin } });
    await db.stockMovement.create({ data: { productId: id, movementType: 'OPENING_BALANCE', quantityChange: 3, quantityBefore: 0, quantityAfter: 3, reason: 'Legacy archived opening', createdById: admin } });
    const { InventoryService } = await import('./inventory.service.js');
    const expected = await db.product.aggregate({ _sum: { unassignedQuantity: true } });
    const summary = await InventoryService.getInventorySummary({ userId: admin, role: 'ADMIN' }, single(a));
    expect(summary).toHaveProperty('unassignedUnits', expected._sum.unassignedQuantity);
    const restricted = await InventoryService.getInventorySummary({ userId: staff, role: 'ACCOUNTANT' }, single(a));
    expect(restricted).not.toHaveProperty('unassignedUnits');
  });

});
