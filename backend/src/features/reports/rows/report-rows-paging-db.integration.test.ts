import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const counted = vi.hoisted(() => ({ queries: [] as string[] }));
vi.mock('@prisma/client', async (original) => {
  const actual = await original<typeof import('@prisma/client')>();
  class Counting extends actual.PrismaClient {
    constructor() {
      super({ log: [{ emit: 'event', level: 'query' }] });
      (this as unknown as { $on(name: 'query', run: (event: { query: string }) => void): void }).$on('query', (event) => { counted.queries.push(event.query); });
    }
  }
  return { ...actual, PrismaClient: Counting };
});

import { prisma } from '../../../lib/prisma';
import { accountingDbEnabled } from '../../../test/accounting-fixture';
import { ReportRowsService } from './report-rows.service';
import type { ReportSlice } from './report-rows.types';

/** Records far in the past, in a branch of their own, so nothing else is counted. */
const PERIOD = { period: 'custom' as const, from: '2019-03-01', to: '2019-03-31' };
const OPTIONS = { businessDate: '2019-03-31', generatedAt: new Date('2019-03-31T09:00:00Z') };
const DAY = new Date('2019-03-10T00:00:00Z');
const SLICES: ReportSlice[] = ['customers-new', 'customers-payments', 'sales-orders', 'suppliers-debts', 'suppliers-receiving', 'inventory-movements'];

describe.runIf(accountingDbEnabled)('report pages', () => {
  const branchId = randomUUID(), userId = randomUUID(), productId = randomUUID();
  const scope = { mode: 'single' as const, branchIds: [branchId] };
  let made = 0;

  async function add(count: number) {
    for (let step = 0; step < count; step += 1) {
      made += 1;
      const customer = await prisma.customer.create({ data: { branchId, name: `Paging ${made}`, phone: `${branchId}-${made}`, createdBy: userId, createdAt: DAY } });
      await prisma.payment.create({ data: { branchId, customerId: customer.id, totalAmount: '1.10', baseAmount: '1.10', paymentDate: DAY, createdById: userId } });
      await prisma.salesOrder.create({ data: { branchId, orderNumber: `PG-${branchId}-${String(made).padStart(3, '0')}`, customerId: customer.id, salesChannel: 'SHOP_DIRECT', orderDate: DAY, fulfillmentStatus: 'DELIVERED', itemsSubtotal: '2.20', totalAmount: '2.20', remainingAmount: '2.20', baseSubtotal: '2.20', baseTotalAmount: '2.20', basePaidAmount: '0', baseRemainingAmount: '2.20', createdById: userId } });
      const supplier = await prisma.supplier.create({ data: { branchId, name: `Paging supplier ${made}`, phone: `${branchId}-${made}`, createdById: userId } });
      await prisma.supplierTransaction.create({ data: { branchId, supplierId: supplier.id, type: 'SUPPLIER_DEBT', direction: 'INCREASE_OWED', amount: '3.30', baseAmount: '3.30', transactionDate: DAY, description: 'Paging bill', createdById: userId } });
      await prisma.supplierReceiving.create({ data: { branchId, supplierId: supplier.id, receivedOn: DAY, receivedById: userId, ...(made % 2 ? {} : { status: 'VOIDED' as const, voidedAt: DAY, voidedById: userId, voidReason: 'Paging' }) } });
      await prisma.stockMovement.create({ data: { branchId, productId, movementType: 'MANUAL_ADD', quantityChange: 2, quantityBefore: 0, quantityAfter: 2, reason: 'Paging', createdById: userId, createdAt: DAY } });
    }
  }

  const read = (slice: ReportSlice, page?: number, pageSize?: number) =>
    ReportRowsService.get(slice, { ...PERIOD, page, pageSize }, OPTIONS, scope);
  const measure = async () => {
    const result: Record<string, number> = {};
    for (const slice of SLICES) {
      await new Promise((resolve) => setImmediate(resolve));
      counted.queries.length = 0;
      await read(slice, 1, 50);
      await new Promise((resolve) => setImmediate(resolve));
      // Connection health checks and transaction marks are not reads of data.
      result[slice] = counted.queries.filter((query) => !/^\s*(SELECT 1|BEGIN|COMMIT|DEALLOCATE)$/i.test(query)).length;
    }
    return result;
  };
  let one: Record<string, number>;

  beforeAll(async () => {
    await prisma.user.create({ data: { id: userId, username: `paging_${userId}`, fullName: 'Paging admin', password: 'unused synthetic account', role: 'ADMIN' } });
    await prisma.branch.create({ data: { id: branchId, code: `PG_${branchId}`, name: `Paging ${branchId}`, createdById: userId } });
    await prisma.product.create({ data: { id: productId, sku: `PG-${productId}`, name: 'Paging product', model: 'PG', createdById: userId } });
    await add(1);
    one = await measure();
    await add(49);
  }, 120_000);

  afterAll(async () => {
    const mine = { where: { branchId } };
    await prisma.stockMovement.deleteMany(mine);
    await prisma.supplierReceiving.deleteMany(mine);
    await prisma.supplierTransaction.deleteMany(mine);
    await prisma.supplier.deleteMany(mine);
    await prisma.salesOrder.deleteMany(mine);
    await prisma.payment.deleteMany(mine);
    await prisma.customer.deleteMany(mine);
    await prisma.product.delete({ where: { id: productId } });
    await prisma.branch.delete({ where: { id: branchId } });
    await prisma.user.delete({ where: { id: userId } });
  }, 120_000);

  it('takes the same number of queries for 1 record and 50', async () => {
    const fifty = await measure();
    for (const slice of SLICES) expect(fifty[slice], slice).toBe(one[slice]);
  }, 120_000);

  it.each(SLICES)('%s: a page is a part of the full answer, with totals over every row', async (slice) => {
    const full = await read(slice);
    const first = await read(slice, 1, 10);
    const last = await read(slice, 5, 10);
    const past = await read(slice, 99, 10);
    expect(full.data).not.toHaveProperty('pagination');
    expect(full.data.rows).toHaveLength(50);
    expect(first.data.summary).toEqual(full.data.summary);
    expect(first.data.rows).toEqual(full.data.rows.slice(0, 10));
    expect(last.data.rows).toEqual(full.data.rows.slice(40));
    expect(first).toHaveProperty('data.pagination', { page: 1, pageSize: 10, totalRows: 50, totalPages: 5 });
    expect(past).toHaveProperty('data.pagination.page', 5);
    expect(past.data.rows).toEqual(last.data.rows);
  }, 120_000);

  it.each(SLICES)('%s: a page reads only that page from the database', async (slice) => {
    await new Promise((resolve) => setImmediate(resolve));
    counted.queries.length = 0;
    await read(slice, 2, 10);
    await new Promise((resolve) => setImmediate(resolve));
    expect(counted.queries.some((query) => /LIMIT/i.test(query) && /OFFSET/i.test(query))).toBe(true);
  }, 120_000);

  it('slices a calculated report without changing its totals', async () => {
    const full = await read('sales-unpaid');
    const page = await read('sales-unpaid', 2, 10);
    expect(page.data.summary).toEqual(full.data.summary);
    expect(page.data.rows).toEqual(full.data.rows.slice(10, 20));
    expect(page).toHaveProperty('data.pagination.totalRows', 50);
  }, 120_000);
});
