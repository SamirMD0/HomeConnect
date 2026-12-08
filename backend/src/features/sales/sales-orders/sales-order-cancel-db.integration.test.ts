import { branchFixture } from '../../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../../test/database';
import bcrypt from 'bcrypt';
import { PrismaClient, SalesOrderFulfillmentStatus, StockMovementType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { SalesOrdersService } from './sales-orders.service';
import { DebtsService } from '../../financial/debts/debts.service';
import { InventoryService } from '../../inventory/inventory.service';
import { deleteTreasuryRowsFor } from '../../../test/treasury-cleanup';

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
  await prisma.productBranchStock.create({ data: { productId, branchId, quantity: withFulfillment ? 8 : 10, openedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), openedById: userId } });
  await prisma.stockMovement.create({ data: {
    productId, branchId, movementType: StockMovementType.OPENING_BALANCE, quantityChange: 10, quantityBefore: 0, quantityAfter: 10,
    reason: 'Cancel fixture opening', createdById: userId, createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
  } });
  if (withFulfillment) {
    await prisma.stockMovement.create({ data: {
      id: saleMovementId, productId, branchId, movementType: StockMovementType.SALE_FULFILLMENT, quantityChange: -2, quantityBefore: 10, quantityAfter: 8,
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
  await prisma.financialCorrectionAudit.deleteMany({ where: { customerId: fixture.customerId } });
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
  await prisma.productBranchStock.deleteMany({ where: { productId: fixture.productId } });
  await prisma.product.deleteMany({ where: { id: fixture.productId } });
  await prisma.customer.deleteMany({ where: { id: fixture.customerId } });
  await prisma.adminVerificationLog.deleteMany({ where: { userId: { in: [fixture.userId, fixture.employeeId] } } });
  await deleteTreasuryRowsFor(prisma, { userIds: [fixture.userId, fixture.employeeId] });
  await prisma.user.deleteMany({ where: { id: { in: [fixture.userId, fixture.employeeId] } } });
}

afterAll(() => prisma.$disconnect());

const admin = (fixture: Fixture) => ({ userId: fixture.userId, role: 'ADMIN' });
const action = { reason: 'Customer changed their mind' };
/** Cancelling asks for neither a password nor a reason. */
const cancelAction = { linkedFinancialAction: 'CANCEL_WITH_ORDER' as const };

async function stockOf(productId: string) {
  return (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;
}

describeDatabase('sales-order status route cannot bypass cancel safeguards (finding #2)', () => {
  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) await cleanupCancelFixture(fixture);
  });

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

describeDatabase('admin cancel restores stock and settles the linked debt (owner decision on #2)', () => {
  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) await cleanupCancelFixture(fixture);
  });
  const scope = async () => ({ mode: 'single' as const, branchIds: [await branchFixture(prisma)] });
  const context = async () => ({ branchScope: await scope() });

  it('previews, then cancels the sale, the unpaid debt and the deduction in one step', async () => {
    const fixture = await createCancelFixture();
    const preview = await SalesOrdersService.cancelPreview(fixture.orderId);
    expect(preview).toMatchObject({
      canCancel: true, suggestReturn: false, decisionRequired: true, blockers: [],
      stockToRestore: [{ fulfillmentId: fixture.fulfillmentId, quantity: 2, productName: 'Cancel Test Product' }],
      linkedFinancial: { type: 'DEBT', id: fixture.debtId, amount: '100.00', moneyReceived: false, alreadyCancelled: false },
    });

    await expect(SalesOrdersService.cancel(fixture.orderId, {}, admin(fixture), await context()))
      .rejects.toMatchObject({ statusCode: 409, code: 'CANCEL_DECISION_REQUIRED' });
    expect(await stockOf(fixture.productId)).toBe(8);

    const cancelled = await SalesOrdersService.cancel(fixture.orderId, cancelAction, admin(fixture), await context());
    expect(cancelled.fulfillmentStatus).toBe('CANCELLED');
    const order = await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } });
    expect(order.cancelledAt).not.toBeNull();
    expect(order.cancelledById).toBe(fixture.userId);
    expect(order.cancelledReason).toBe('Cancelled by admin');
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: fixture.debtId! } })).status).toBe('CANCELLED');
    expect(await stockOf(fixture.productId)).toBe(10);
    const fulfillment = await prisma.salesOrderStockFulfillment.findUniqueOrThrow({ where: { id: fixture.fulfillmentId! } });
    expect(fulfillment.status).toBe('REVERSED');
    expect(await prisma.stockMovement.count({ where: { productId: fixture.productId, movementType: StockMovementType.SALE_CANCEL_RESTORE } })).toBe(1);
    const integrity = await InventoryService.getStockIntegrity();
    expect(integrity.items.find((item) => item.productId === fixture.productId)).toBeUndefined();
    const audits = await prisma.salesAudit.findMany({ where: { salesOrderId: fixture.orderId }, orderBy: { changedAt: 'asc' } });
    expect(audits.map((row) => row.action).sort()).toEqual(['CANCEL', 'RESTORE_STOCK']);
    expect(JSON.stringify(audits.find((row) => row.action === 'CANCEL')!.afterValues)).toContain(fixture.debtId!);
    const debtHistory = await prisma.financialCorrectionAudit.findMany({ where: { recordId: fixture.debtId! } });
    expect(debtHistory).toHaveLength(1);
    expect(debtHistory[0]).toMatchObject({ recordType: 'DEBT', action: 'CANCEL_RECORD', sourceScreen: 'API', customerId: fixture.customerId, correctedById: fixture.userId });
    expect(debtHistory[0].reason).toBe(`Cancelled with sales order ${cancelled.orderNumber}`);
    expect(debtHistory[0].beforeValues).toMatchObject({ status: 'UNPAID', amount: '100.00' });
    expect(debtHistory[0].afterValues).toMatchObject({ status: 'CANCELLED', cancelledWithSalesOrderId: fixture.orderId });
  }, 30_000);

  it('refuses when money was received on the debt and changes nothing', async () => {
    const fixture = await createCancelFixture();
    await DebtsService.recordDebtPayment(fixture.debtId!, { amount: '10.00', paymentDate: todayInBusinessTimezone() }, admin(fixture), await scope());
    const preview = await SalesOrdersService.cancelPreview(fixture.orderId);
    expect(preview.canCancel).toBe(false);
    expect(preview.linkedFinancial?.moneyReceived).toBe(true);
    await expect(SalesOrdersService.cancel(fixture.orderId, cancelAction, admin(fixture), await context()))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } })).fulfillmentStatus).toBe('CONFIRMED');
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: fixture.debtId! } })).status).not.toBe('CANCELLED');
    expect(await stockOf(fixture.productId)).toBe(8);
  }, 30_000);

  it('cancels an unpaid installment plan with the sale', async () => {
    const fixture = await createCancelFixture({ withDebt: false });
    await SalesOrdersService.createInstallmentPlan(fixture.orderId, { startDate: todayInBusinessTimezone(), installmentCount: 2, frequency: 'MONTHLY' }, admin(fixture), {});
    const planId = (await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } })).installmentPlanId!;
    expect((await prisma.installmentPlan.findUniqueOrThrow({ where: { id: planId } })).sourceSalesOrderId).toBe(fixture.orderId);
    await SalesOrdersService.cancel(fixture.orderId, cancelAction, admin(fixture), await context());
    expect((await prisma.installmentPlan.findUniqueOrThrow({ where: { id: planId } })).status).toBe('CANCELLED');
    expect(await prisma.installment.count({ where: { installmentPlanId: planId, status: { not: 'CANCELLED' } } })).toBe(0);
    expect(await prisma.financialCorrectionAudit.findFirst({ where: { recordId: planId } })).toMatchObject({ recordType: 'INSTALLMENT_PLAN', action: 'CANCEL_RECORD' });
    expect(await stockOf(fixture.productId)).toBe(10);
  }, 30_000);

  it('changes nothing when the admin was demoted or deactivated after signing in', async () => {
    const fixture = await createCancelFixture();
    await prisma.user.update({ where: { id: fixture.userId }, data: { role: 'EMPLOYEE' } });
    await expect(SalesOrdersService.cancel(fixture.orderId, cancelAction, admin(fixture), await context())).rejects.toMatchObject({ statusCode: 403 });
    await prisma.user.update({ where: { id: fixture.userId }, data: { role: 'ADMIN', isActive: false } });
    await expect(SalesOrdersService.cancel(fixture.orderId, cancelAction, admin(fixture), await context())).rejects.toMatchObject({ statusCode: 401 });
    expect(await stockOf(fixture.productId)).toBe(8);
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: fixture.debtId! } })).status).toBe('UNPAID');
  }, 30_000);

  it('never lets an employee cancel, and sends delivered sales to a return', async () => {
    const fixture = await createCancelFixture({ status: SalesOrderFulfillmentStatus.DELIVERED });
    await expect(SalesOrdersService.cancel(fixture.orderId, cancelAction, { userId: fixture.employeeId, role: 'EMPLOYEE' }, await context()))
      .rejects.toMatchObject({ statusCode: 403 });
    await expect(SalesOrdersService.cancel(fixture.orderId, cancelAction, admin(fixture), await context()))
      .rejects.toThrow('Post a sales return instead');
    expect(await stockOf(fixture.productId)).toBe(8);
    expect(await SalesOrdersService.cancelPreview(fixture.orderId)).toMatchObject({ canCancel: false, suggestReturn: true });
  }, 30_000);

  it('restores a cancelled sale only as a draft once its debt went with it', async () => {
    const fixture = await createCancelFixture({ withFulfillment: false });
    await SalesOrdersService.cancel(fixture.orderId, cancelAction, admin(fixture), await context());
    await expect(SalesOrdersService.restore(fixture.orderId, { ...action, status: 'CONFIRMED' }, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
    const restored = await SalesOrdersService.restore(fixture.orderId, { ...action, status: 'DRAFT' }, admin(fixture), {});
    expect(restored).toMatchObject({ fulfillmentStatus: 'DRAFT', debtId: null, settlement: 'NONE' });
    await SalesOrdersService.createDebt(fixture.orderId, { dueDate: todayInBusinessTimezone() }, admin(fixture), {});
    expect(await prisma.debt.count({ where: { customerId: fixture.customerId, status: { not: 'CANCELLED' } } })).toBe(1);
  }, 30_000);
});

describeDatabase('unlink then re-link never bills an order twice (finding #3)', () => {
  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) await cleanupCancelFixture(fixture);
  });
  const activeDebts = (customerId: string) => prisma.debt.count({ where: { customerId, status: { not: 'CANCELLED' } } });

  it('refuses to unlink a live debt, then unlink + create-debt leaves exactly one active receivable', async () => {
    const fixture = await createCancelFixture({ withFulfillment: false });
    await expect(SalesOrdersService.unlinkFinancial(fixture.orderId, action, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(SalesOrdersService.createDebt(fixture.orderId, { dueDate: todayInBusinessTimezone() }, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(await activeDebts(fixture.customerId)).toBe(1);

    await DebtsService.cancelDebt(fixture.debtId!, action, admin(fixture));
    await SalesOrdersService.unlinkFinancial(fixture.orderId, action, admin(fixture), {});
    await SalesOrdersService.createDebt(fixture.orderId, { dueDate: todayInBusinessTimezone() }, admin(fixture), {});
    expect(await activeDebts(fixture.customerId)).toBe(1);
    const order = await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } });
    expect(order.debtId).not.toBe(fixture.debtId);
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: order.debtId! } })).sourceSalesOrderId).toBe(fixture.orderId);
    expect((await prisma.debt.findUniqueOrThrow({ where: { id: order.debtId! } })).status).not.toBe('CANCELLED');
  }, 30_000);

  it('refuses to unlink a live installment plan', async () => {
    const fixture = await createCancelFixture({ withDebt: false, withFulfillment: false });
    await SalesOrdersService.createInstallmentPlan(fixture.orderId, { startDate: todayInBusinessTimezone(), installmentCount: 2, frequency: 'MONTHLY' }, admin(fixture), {});
    await expect(SalesOrdersService.unlinkFinancial(fixture.orderId, action, admin(fixture), {}))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: fixture.orderId } })).installmentPlanId).not.toBeNull();
  }, 30_000);
});
