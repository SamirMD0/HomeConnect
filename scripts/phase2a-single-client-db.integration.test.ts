import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setBranchScopeHeader, scopeHeaderForRequest } from '../frontend/src/features/branches/scope/branch-scope-store';
import { authedHeaders } from '../Mobile Scanner/src/api/hc-client';
import { setSelectedBranch } from '../Mobile Scanner/src/branches/branch-selection';
import { createMobileApiGateway } from '../backend/src/features/scanner/mobile-api-gateway';
import { BranchStockService } from '../backend/src/features/inventory/branch-stock.service';
import { runFinancialTransaction } from '../backend/src/features/financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../backend/src/features/financial/domain/business-date';
vi.unmock('../backend/src/lib/user-session-status');
const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
const admin = randomUUID(), branchId = randomUUID();
let oldActive: string[] = [], desktop: typeof import('../backend/src/app')['app'], phone: express.Express, server: http.Server;
afterAll(async () => {
  if (oldActive.length) await db.branch.updateMany({ where: { id: { in: oldActive } }, data: { isActive: true } });
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  setBranchScopeHeader(null); setSelectedBranch(null); await db.$disconnect();
});
database('one active branch with real client headers', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!); expect(url.pathname).toBe('/homeconnect_test_phase2a'); expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    await db.user.create({ data: { id: admin, username: admin, password: 'unused', fullName: 'Single branch client fixture', role: 'ADMIN' } });
    oldActive = (await db.branch.findMany({ where: { isActive: true }, select: { id: true } })).map(row => row.id);
    await db.branch.updateMany({ where: { id: { in: oldActive } }, data: { isActive: false } });
    await db.branch.create({ data: { id: branchId, code: branchId, name: `Only active fixture branch ${branchId}`, createdById: admin } });
    desktop = (await import('../backend/src/app.js')).app;
    server = http.createServer(desktop); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    phone = express(); phone.use(createMobileApiGateway((server.address() as import('node:net').AddressInfo).port));
  }, 90000);
  for (const client of ['desktop', 'phone'] as const) for (const selection of ['selected', 'missing', 'all'] as const) {
    it(`${client} ${selection} headers sell, receive and count only in the sole branch`, async () => {
      const token = jwt.sign({ userId: admin, role: 'ADMIN' }, process.env.JWT_SECRET!);
      const selected = selection === 'missing' ? null : selection === 'all' ? 'all' : branchId;
      setBranchScopeHeader(selected); setSelectedBranch(selected);
      const value = scopeHeaderForRequest('post', undefined);
      const headers = client === 'phone' ? authedHeaders({ baseUrl: 'http://unused', token }) : { Authorization: `Bearer ${token}`, ...(value ? { 'X-Branch-Scope': value } : {}) };
      if (selection === 'missing') expect(headers).not.toHaveProperty('X-Branch-Scope');
      const app = client === 'phone' ? phone : desktop;
      const id = randomUUID();
      await db.product.create({ data: { id, sku: id, name: 'Single client stock fixture', model: 'P2A', trackStock: true, createdById: admin } });
      await runFinancialTransaction(tx => BranchStockService.open(tx, { productId: id, branchId, quantity: 5, userId: admin, reason: 'Client opening' }));
      const customer = await db.customer.create({ data: { branchId, name: 'Single branch customer', phone: randomUUID(), createdBy: admin } });
      const orderId = randomUUID(), itemId = randomUUID(), date = new Date(todayInBusinessTimezone() + 'T00:00:00Z');
      await db.salesOrder.create({ data: { id: orderId, branchId, customerId: customer.id, orderNumber: orderId, salesChannel: 'SHOP_DIRECT', orderDate: date, deliveredAt: date, fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', itemsSubtotal: '100', totalAmount: '100', paidAmount: '100', remainingAmount: '0', baseSubtotal: '100', baseTotalAmount: '100', basePaidAmount: '100', baseRemainingAmount: '0', createdById: admin } });
      await db.salesOrderItem.create({ data: { id: itemId, salesOrderId: orderId, productId: id, productNameSnapshot: 'Client fixture', quantity: 1, unitPrice: '100', lineTotal: '100', baseUnitPrice: '100', baseLineTotal: '100', taxRateSnapshot: '0', taxCodeSnapshot: 'ZERO', unitPriceExVat: '100', vatAmount: '0', lineTotalIncVat: '100' } });
      const sale = await request(app).post(`/api/v1/sales-orders/${orderId}/deduct-stock`).set(headers).send({ itemIds: [itemId] });
      const receiving = await request(app).post('/api/v1/inventory/receivings').set(headers).send({ idempotencyKey: randomUUID(), receivedOn: todayInBusinessTimezone(), items: [{ productId: id, quantity: 2 }] });
      const count = await request(app).post(`/api/v1/products/${id}/stock-movements`).set(headers).send({ stockScope: 'BRANCH', movementType: 'STOCK_COUNT', quantity: 3, reason: 'Real client count' });
      if (selection === 'all') {
        expect(sale.status).toBe(409); expect(receiving.status).toBe(409); expect(count.status).toBe(409);
        expect((await db.product.findUniqueOrThrow({ where: { id } })).stockQuantity).toBe(5);
      } else {
        expect(sale.status, sale.body.error?.message).toBe(201); expect(receiving.status, receiving.body.error?.message).toBe(201); expect(count.status, count.body.error?.message).toBe(201);
        const movements = await db.stockMovement.findMany({ where: { productId: id }, orderBy: { createdAt: 'asc' } });
        expect(movements.map(row => row.quantityChange)).toEqual([5, -1, 2, -3]);
        expect(movements.every(row => row.branchId === branchId)).toBe(true);
        expect((await db.product.findUniqueOrThrow({ where: { id } })).stockQuantity).toBe(3);
      }
    }, 30000);
  }
});
