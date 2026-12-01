import { branchFixture } from '../../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../../test/database';
import bcrypt from 'bcrypt';
import { PrismaClient, SalesOrderFulfillmentStatus, StockMovementType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { SalesOrdersService } from './sales-orders.service';

const describeDatabase = process.env.RUN_SALES_FULFILLMENT_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL)
  ? describe
  : describe.skip;
const prisma = new PrismaClient();
const fixtures: Fixture[] = [];
const PASSWORD = 'correct-password';

interface Fixture {
  userId: string;
  employeeId: string;
  customerId: string;
  productId: string;
  orderId: string;
  itemId: string;
  debtId: string | null;
  fulfillmentId: string | null;
}

interface FixtureOptions {
  status?: SalesOrderFulfillmentStatus;
  withDebt?: boolean;
  withFulfillment?: boolean;
}

async function createCancelFixture(options: FixtureOptions = {}): Promise<Fixture> {
  const { status = SalesOrderFulfillmentStatus.CONFIRMED, withDebt = true, withFulfillment = true } = options;
  const userId = randomUUID();
  const employeeId = randomUUID();
  const customerId = randomUUID();
  const productId = randomUUID();
  const orderId = randomUUID();
  const itemId = randomUUID();
  const debtId = withDebt ? randomUUID() : null;
  const saleMovementId = randomUUID();
  const fulfillmentId = withFulfillment ? randomUUID() : null;
  const today = businessDateToPrisma(todayInBusinessTimezone());
  const branchId = await branchFixture(prisma);
  const hash = await bcrypt.hash(PASSWORD, 4);

  await prisma.user.createMany({ data: [
    { id: userId, username: `cancel-admin-${userId}`, password: hash, fullName: 'Cancel Test Admin', role: 'ADMIN' },
    { id: employeeId, username: `cancel-employee-${employeeId}`, password: hash, fullName: 'Cancel Test Employee', role: 'EMPLOYEE' },
  ] });
  await prisma.customer.create({ data: { branchId, id: customerId, name: 'Cancel Test Customer', phone: `cancel-${customerId}`, createdBy: userId } });
  await prisma.product.create({ data: {
    id: productId, sku: `CAN-${productId}`, name: 'Cancel Test Product', model: 'CAN-1', trackStock: true,
    stockQuantity: withFulfillment ? 8 : 10, createdById: userId,
  } });
  await prisma.stockMovement.create({ data: {
    productId, movementType: StockMovementType.OPENING_BALANCE, quantityChange: 10, quantityBefore: 0, quantityAfter: 10,
    reason: 'Cancel fixture opening', createdById: userId, createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
  } });
  if (withFulfillment) {
    await prisma.stockMovement.create({ data: {
      id: saleMovementId, productId, movementType: StockMovementType.SALE_FULFILLMENT, quantityChange: -2, quantityBefore: 10, quantityAfter: 8,
      reason: 'Cancel fixture sale', referenceType: 'SALES_ORDER_ITEM', referenceId: itemId, createdById: userId,
    } });
  }
  if (debtId) {
    await prisma.debt.create({ data: {
      branchId, id: debtId, customerId, description: 'Cancel fixture receivable', originalAmount: '100.00', baseOriginalAmount: '100.00',
      dueDate: today, createdById: userId,
    } });
  }
  await prisma.salesOrder.create({ data: {
    branchId, id: orderId, orderNumber: `SO-CAN-${orderId}`, customerId, salesChannel: 'SHOP_DIRECT', orderDate: today,
    fulfillmentStatus: status, paymentStatus: 'UNPAID', settlement: debtId ? 'DEBT' : 'NONE',
    itemsSubtotal: '100.00', deliveryTaxTreatment: 'STANDARD', deliveryTaxRateSnapshot: '0.000', deliveryVatAmount: '0.00',
    totalAmount: '100.00', paidAmount: '0.00', remainingAmount: '100.00', currency: 'USD', exchangeRate: '1.000000',
    baseSubtotal: '100.00', baseTotalAmount: '100.00', basePaidAmount: '0.00', baseRemainingAmount: '100.00', debtId, createdById: userId,
  } });
  await prisma.salesOrderItem.create({ data: {
    id: itemId, salesOrderId: orderId, productId, productNameSnapshot: 'Cancel Test Product', productModelSnapshot: 'CAN-1', skuSnapshot: `CAN-${productId}`,
    quantity: 2, unitPrice: '50.00', discountAmount: '0.00', lineTotal: '100.00', baseUnitPrice: '50.00', baseDiscountAmount: '0.00', baseLineTotal: '100.00',
    taxRateSnapshot: '0.000', taxCodeSnapshot: 'ZERO', unitPriceExVat: '50.00', vatAmount: '0.00', lineTotalIncVat: '100.00',
  } });
  if (fulfillmentId) {
    await prisma.salesOrderStockFulfillment.create({ data: { id: fulfillmentId, salesOrderId: orderId, salesOrderItemId: itemId, productId, quantity: 2, stockMovementId: saleMovementId, createdById: userId } });
  }
  const fixture = { userId, employeeId, customerId, productId, orderId, itemId, debtId, fulfillmentId };
  fixtures.push(fixture);
  return fixture;
}

async function cleanupCancelFixture(fixture: Fixture) {
  await prisma.salesAudit.deleteMany({ where: { salesOrderId: fixture.orderId } });
  await prisma.salesOrderStockFulfillment.deleteMany({ where: { salesOrderId: fixture.orderId } });
  await prisma.stockMovement.deleteMany({ where: { productId: fixture.productId } });
  await prisma.paymentAllocation.deleteMany({ where: { payment: { createdById: { in: [fixture.userId, fixture.employeeId] } } } });
  await prisma.payment.deleteMany({ where: { createdById: { in: [fixture.userId, fixture.employeeId] } } });
  await prisma.salesOrderItem.deleteMany({ where: { salesOrderId: fixture.orderId } });
  await prisma.salesOrder.deleteMany({ where: { id: fixture.orderId } });
  await prisma.installment.deleteMany({ where: { installmentPlan: { customerId: fixture.customerId } } });
  await prisma.installmentPlan.deleteMany({ where: { customerId: fixture.customerId } });
  await prisma.debt.deleteMany({ where: { customerId: fixture.customerId } });
  await prisma.product.deleteMany({ where: { id: fixture.productId } });
  await prisma.customer.deleteMany({ where: { id: fixture.customerId } });
  await prisma.adminVerificationLog.deleteMany({ where: { userId: { in: [fixture.userId, fixture.employeeId] } } });
  await prisma.user.deleteMany({ where: { id: { in: [fixture.userId, fixture.employeeId] } } });
}

const admin = (fixture: Fixture) => ({ userId: fixture.userId, role: 'ADMIN' });
const action = { reason: 'Customer changed their mind', accountPassword: PASSWORD };

async function stockOf(productId: string) {
  return (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;
}

describeDatabase('sales-order status route cannot bypass cancel safeguards (finding #2)', () => {
  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) await cleanupCancelFixture(fixture);
  });
  afterAll(() => prisma.$disconnect());

  it('returns 409 for CANCELLED through the status route on a confirmed sale with a debt and a deduction', async () => {
    const fixture = await createCancelFixture();
    await expect(SalesOrdersService.changeStatus(fixture.orderId, { status: 'CANCELLED', ...action }, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
    const order = await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } });
    expect(order.fulfillmentStatus).toBe('CONFIRMED');
    expect(order.cancelledAt).toBeNull();
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: fixture.debtId! } })).status).toBe('UNPAID');
    expect(await stockOf(fixture.productId)).toBe(8);
  }, 30_000);

  it('refuses CONFIRMED to DRAFT while a debt is linked', async () => {
    const fixture = await createCancelFixture({ withFulfillment: false });
    await expect(SalesOrdersService.changeStatus(fixture.orderId, { status: 'DRAFT', ...action }, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } })).fulfillmentStatus).toBe('CONFIRMED');
  }, 30_000);

  it('refuses CONFIRMED to DRAFT while stock is deducted', async () => {
    const fixture = await createCancelFixture({ withDebt: false });
    await expect(SalesOrdersService.changeStatus(fixture.orderId, { status: 'DRAFT', ...action }, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } })).fulfillmentStatus).toBe('CONFIRMED');
  }, 30_000);

  it('refuses CONFIRMED to DRAFT while a counter receipt is active', async () => {
    const fixture = await createCancelFixture({ withDebt: false, withFulfillment: false });
    await prisma.payment.create({ data: {
      branchId: await branchFixture(prisma), salesOrderId: fixture.orderId, customerId: fixture.customerId, sourceSnapshot: { salesOrderId: fixture.orderId }, totalAmount: '10.00', baseAmount: '10.00',
      paymentDate: businessDateToPrisma(todayInBusinessTimezone()), createdById: fixture.userId,
    } });
    await expect(SalesOrdersService.changeStatus(fixture.orderId, { status: 'DRAFT', ...action }, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
  }, 30_000);

  it('still moves an untouched confirmed sale back to draft', async () => {
    const fixture = await createCancelFixture({ withDebt: false, withFulfillment: false });
    const result = await SalesOrdersService.changeStatus(fixture.orderId, { status: 'DRAFT', ...action }, admin(fixture), {});
    expect(result.fulfillmentStatus).toBe('DRAFT');
  }, 30_000);

  it('never lets an employee cancel through the status route', async () => {
    const fixture = await createCancelFixture({ withDebt: false, withFulfillment: false });
    await expect(SalesOrdersService.changeStatus(fixture.orderId, { status: 'CANCELLED', ...action }, { userId: fixture.employeeId, role: 'EMPLOYEE' }, {}))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } })).fulfillmentStatus).toBe('CONFIRMED');
  }, 30_000);
});
