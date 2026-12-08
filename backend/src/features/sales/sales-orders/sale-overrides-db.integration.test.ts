import { branchFixture } from '../../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../../test/database';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { SalesOrdersService } from './sales-orders.service';
import { addSalesOrderItemSchema, createSalesOrderSchema } from './sales-orders.validator';
import { deleteTreasuryRowsFor } from '../../../test/treasury-cleanup';

const describeDb = process.env.RUN_SALES_FULFILLMENT_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const db = new PrismaClient();
const today = todayInBusinessTimezone();
let adminId: string;
let employeeId: string;
let productId: string;
let customerId: string;
let taxRateId: string;
let taxProfileId: string;
const scope = async () => ({ mode: 'single' as const, branchIds: [await branchFixture(db)] });
const admin = () => ({ userId: adminId, role: 'ADMIN' });
const employee = () => ({ userId: employeeId, role: 'EMPLOYEE' });

/** A fully paid counter sale of one catalog product (cost $370, no label preset: floor = cost). */
const sale = (unitPrice: string, overrides: Record<string, unknown> = {}) => createSalesOrderSchema.parse({
  idempotencyKey: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: today, fulfillmentStatus: 'DELIVERED',
  currency: 'USD', paidAmount: unitPrice, customerId,
  items: [{ productId, quantity: 1, unitPrice }],
  ...overrides,
});

describeDb('admin-only price and exchange-rate overrides (finding #8)', () => {
  beforeEach(async () => {
    adminId = randomUUID(); employeeId = randomUUID(); customerId = randomUUID(); productId = randomUUID(); taxRateId = randomUUID(); taxProfileId = randomUUID();
    await db.user.createMany({ data: [
      { id: adminId, username: `override-admin-${adminId}`, fullName: 'Override Admin', password: 'unused', role: 'ADMIN' },
      { id: employeeId, username: `override-employee-${employeeId}`, fullName: 'Override Employee', password: 'unused', role: 'EMPLOYEE' },
    ] });
    // Phase 3A: counter receipts recheck the recording user's current branch grant.
    await db.userBranchAccess.create({ data: { userId: employeeId, branchId: await branchFixture(db), grantedById: adminId } });
    await db.customer.create({ data: { branchId: await branchFixture(db), id: customerId, name: 'Override Customer', phone: `ovr-${customerId}`, createdBy: adminId } });
    await db.taxRate.create({ data: { id: taxRateId, code: `OVR_${taxRateId}`, name: 'Override 0%', nameAr: 'اختبار', ratePercent: '0.000', effectiveFrom: new Date('2020-01-01'), createdById: adminId } });
    await db.taxProfile.create({ data: { id: taxProfileId, code: `OVR_${taxProfileId}`, name: 'Override VAT', nameAr: 'اختبار', taxRateId } });
    await db.product.create({ data: { id: productId, sku: `OVR-${productId}`, name: 'Override TV', model: 'OVR-1', costPrice: '370.00', taxProfileId, createdById: adminId } });
  });
  afterEach(async () => {
    const users = [adminId, employeeId];
    await db.salesAudit.deleteMany({ where: { changedById: { in: users } } });
    await db.paymentAllocation.deleteMany({ where: { payment: { createdById: { in: users } } } });
    await db.payment.deleteMany({ where: { createdById: { in: users } } });
    await db.salesOrderItem.deleteMany({ where: { salesOrder: { createdById: { in: users } } } });
    await db.salesOrder.deleteMany({ where: { createdById: { in: users } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.customer.deleteMany({ where: { id: customerId } });
    await db.taxProfile.deleteMany({ where: { id: taxProfileId } });
    await db.taxRate.deleteMany({ where: { id: taxRateId } });
    await deleteTreasuryRowsFor(db, { userIds: users });
    await db.userBranchAccess.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }, 30_000);
  afterAll(() => db.$disconnect());

  it('refuses an employee sale below the floor and writes nothing', async () => {
    await expect(SalesOrdersService.create(sale('360.00'), employee(), {}, await scope())).rejects.toMatchObject({ statusCode: 403 });
    expect(await db.salesOrder.count({ where: { createdById: employeeId } })).toBe(0);
    expect(await db.payment.count({ where: { createdById: employeeId } })).toBe(0);
  }, 30_000);

  it('lets an employee sell at the floor or above', async () => {
    const order = await SalesOrdersService.create(sale('370.00'), employee(), {}, await scope());
    expect(order.fulfillmentStatus).toBe('DELIVERED');
  }, 30_000);

  it('refuses a line discount that takes an employee below the floor', async () => {
    const input = sale('375.00', { items: [{ productId, quantity: 1, unitPrice: '380.00', discountAmount: '15.00' }], paidAmount: '365.00' });
    await expect(SalesOrdersService.create(input, employee(), {}, await scope())).rejects.toMatchObject({ statusCode: 403 });
  }, 30_000);

  it('compares a VAT-inclusive price without VAT against the ex-VAT cost', async () => {
    const rate11 = randomUUID(); const profile11 = randomUUID(); const inclusive = randomUUID();
    await db.taxRate.create({ data: { id: rate11, code: `OVR11_${rate11}`, name: 'Override 11%', nameAr: 'اختبار', ratePercent: '11.000', effectiveFrom: new Date('2020-01-01'), createdById: adminId } });
    await db.taxProfile.create({ data: { id: profile11, code: `OVR11_${profile11}`, name: 'Override 11%', nameAr: 'اختبار', taxRateId: rate11 } });
    await db.product.create({ data: { id: inclusive, sku: `OVR-I-${inclusive}`, name: 'Inclusive TV', model: 'OVR-2', costPrice: '370.00', priceIncludesVat: true, taxProfileId: profile11, createdById: adminId } });
    try {
      const at = (unitPrice: string) => sale(unitPrice, { items: [{ productId: inclusive, quantity: 1, unitPrice }] });
      // $400 with VAT is $360.36 without: below the $370 cost.
      await expect(SalesOrdersService.create(at('400.00'), employee(), {}, await scope())).rejects.toMatchObject({ statusCode: 403 });
      // $411 with VAT is $370.27 without.
      expect((await SalesOrdersService.create(at('411.00'), employee(), {}, await scope())).fulfillmentStatus).toBe('DELIVERED');
    } finally {
      const users = [adminId, employeeId];
      await db.salesAudit.deleteMany({ where: { changedById: { in: users } } });
      await db.paymentAllocation.deleteMany({ where: { payment: { createdById: { in: users } } } });
      await db.payment.deleteMany({ where: { createdById: { in: users } } });
      await db.salesOrderItem.deleteMany({ where: { productId: inclusive } });
      await db.salesOrder.deleteMany({ where: { createdById: { in: users } } });
      await db.product.deleteMany({ where: { id: inclusive } });
      await db.taxProfile.deleteMany({ where: { id: profile11 } });
      await db.taxRate.deleteMany({ where: { id: rate11 } });
    }
  }, 30_000);

  it('refuses an employee exchange rate', async () => {
    await expect(SalesOrdersService.create(sale('400.00', { exchangeRate: '1.000000' }), employee(), {}, await scope()))
      .rejects.toMatchObject({ statusCode: 403 });
  }, 30_000);

  it('requires an admin reason below the floor and audits the override', async () => {
    await expect(SalesOrdersService.create(sale('360.00'), admin(), {}, await scope())).rejects.toMatchObject({ statusCode: 400 });
    const order = await SalesOrdersService.create(sale('360.00', { overrideReason: 'Display unit with a scratch' }), admin(), {}, await scope());
    const audit = await db.salesAudit.findFirstOrThrow({ where: { salesOrderId: order.id, action: 'CREATE' } });
    expect(audit.afterValues).toMatchObject({
      adminOverrides: {
        reason: 'Display unit with a scratch', exchangeRate: null,
        belowFloorLines: [{ productId, effectiveUnitPrice: '360.00', effectiveUnitPriceExVat: '360.00', floorExVat: '370.00', floorSource: 'COST_PRICE' }],
      },
    });
  }, 30_000);

  it('treats an admin rate equal to the daily rate as no override', async () => {
    const order = await SalesOrdersService.create(sale('400.00', { exchangeRate: '1.000000' }), admin(), {}, await scope());
    expect((await db.salesAudit.findFirstOrThrow({ where: { salesOrderId: order.id, action: 'CREATE' } })).afterValues)
      .toMatchObject({ adminOverrides: null });
  }, 30_000);

  it('requires a reason for an admin LBP rate and audits it', async () => {
    const lbp = (extra: Record<string, unknown> = {}) => createSalesOrderSchema.parse({
      idempotencyKey: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: today, fulfillmentStatus: 'DELIVERED', customerId,
      currency: 'LBP', exchangeRate: '89000.000000', paidAmount: '890000',
      items: [{ manualProductName: 'Cable', quantity: 1, unitPrice: '890000', taxProfileId }], ...extra,
    });
    await expect(SalesOrdersService.create(lbp(), admin(), {}, await scope())).rejects.toMatchObject({ statusCode: 400 });
    const order = await SalesOrdersService.create(lbp({ overrideReason: 'Market rate agreed with the customer' }), admin(), {}, await scope());
    expect(order.exchangeRate).toBe('89000.000000');
    expect((await db.salesAudit.findFirstOrThrow({ where: { salesOrderId: order.id, action: 'CREATE' } })).afterValues).toMatchObject({
      adminOverrides: { reason: 'Market rate agreed with the customer', exchangeRate: { exchangeRate: '89000.000000' }, belowFloorLines: [] },
    });
  }, 30_000);

  it('blocks an employee adding a below-floor line to a draft', async () => {
    const draft = await SalesOrdersService.create(createSalesOrderSchema.parse({
      salesChannel: 'SHOP_DIRECT', orderDate: today, fulfillmentStatus: 'DRAFT', currency: 'USD', customerId,
      items: [{ productId, quantity: 1, unitPrice: '400.00' }],
    }), employee(), {}, await scope());
    await expect(SalesOrdersService.addItem(draft.id, addSalesOrderItemSchema.parse({ productId, quantity: 1, unitPrice: '300.00' }), employee(), {}))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(await db.salesOrderItem.count({ where: { salesOrderId: draft.id } })).toBe(1);
  }, 30_000);
});
