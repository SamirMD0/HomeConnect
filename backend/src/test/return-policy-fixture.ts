import bcrypt from 'bcrypt';
import { Currency, type PrismaClient, SalesReturnRefundMethod, SalesReturnStockDisposition, StockMovementType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { businessDateToPrisma, todayInBusinessTimezone } from '../features/financial/domain/business-date';
import type { ReturnSalesOrderInput } from '../features/sales/sales-orders/sales-orders.validator';
import { branchFixture } from './branch-fixture';
import { deleteTreasuryRowsFor, fundTestCustody } from './treasury-cleanup';

export const FIXTURE_PASSWORD = 'correct-password';

export function daysAgo(days: number): Date {
  const date = businessDateToPrisma(todayInBusinessTimezone());
  date.setUTCDate(date.getUTCDate() - days);
  return date;
}

/** Test-only users and delivered sales for the returns policy DB tests. */
export class ReturnPolicyFixture {
  admin = { userId: randomUUID(), role: 'ADMIN' };
  accountant = { userId: randomUUID(), role: 'ACCOUNTANT' };
  employee = { userId: randomUUID(), role: 'EMPLOYEE' };
  customerId = randomUUID();
  private orders: string[] = [];
  private products: string[] = [];

  constructor(private readonly db: PrismaClient) {}

  async scope() {
    return { mode: 'single' as const, branchIds: [await branchFixture(this.db)] };
  }

  async setup(limits: { perReturn?: string; daily?: string } = {}) {
    const password = await bcrypt.hash(FIXTURE_PASSWORD, 4);
    await this.db.user.createMany({ data: [this.admin, this.accountant, this.employee].map(({ userId, role }) => ({
      id: userId, username: `rp-${role}-${userId}`, fullName: `Policy ${role}`, password, role: role as 'ADMIN',
    })) });
    const branchId = await branchFixture(this.db);
    await this.db.userBranchAccess.createMany({ data: [this.accountant, this.employee].map(actor => ({ userId: actor.userId, branchId, grantedById: this.admin.userId })) });
    // Phase 3A: cash refunds leave the processing user's custody, so each fixture user starts with synthetic cash.
    for (const actor of [this.admin, this.accountant, this.employee]) {
      await fundTestCustody({ branchId, userId: actor.userId, amount: '100000' });
      await fundTestCustody({ branchId, userId: actor.userId, amount: '10000000000', currency: 'LBP' });
    }
    await this.db.customer.create({ data: { branchId, id: this.customerId, name: 'Policy Customer', phone: `rp-${this.customerId}`, createdBy: this.admin.userId } });
    const settings = { returnWindowDays: 14, accountantReturnMaxUsd: limits.perReturn ?? '200', accountantDailyReturnMaxUsd: limits.daily ?? '500' };
    await this.db.businessSettings.upsert({ where: { id: 'primary' }, create: { id: 'primary', ...settings }, update: settings });
  }

  /** A delivered sale of `quantity` units; debt > 0 leaves that part unpaid. */
  async sale(options: {
    quantity?: number; unitPrice?: number; debt?: number; deliveredDaysAgo?: number | null; orderedDaysAgo?: number;
    stockAfterSale?: number; currency?: Currency; rate?: number;
  } = {}) {
    const { quantity = 1, unitPrice = 100, debt = 0, deliveredDaysAgo = 0, stockAfterSale = 0, currency = Currency.USD, rate = 1 } = options;
    const orderedDaysAgo = options.orderedDaysAgo ?? deliveredDaysAgo ?? 0;
    const branchId = await branchFixture(this.db);
    const orderId = randomUUID(); const itemId = randomUUID(); const productId = randomUUID(); const movementId = randomUUID();
    const debtId = debt ? randomUUID() : null;
    const createdById = this.admin.userId;
    const total = quantity * unitPrice;
    const usd = (value: number) => (value / rate).toFixed(2);
    this.orders.push(orderId); this.products.push(productId);
    // Seed the migrated, unpriced stock state as well as its physical balance.
    await this.db.product.create({ data: { id: productId, sku: `RP-${productId}`, name: 'Policy Product', model: 'RP', trackStock: true, stockQuantity: stockAfterSale, valuedQuantity: stockAfterSale, averageCostUsd: stockAfterSale ? 0 : null, createdById } });
    const opening = stockAfterSale + quantity;
    await this.db.productBranchStock.create({ data: { productId, branchId, quantity: stockAfterSale, openedAt: daysAgo(40), openedById: createdById } });
    await this.db.stockMovement.create({ data: { productId, branchId, movementType: StockMovementType.OPENING_BALANCE, quantityChange: opening, quantityBefore: 0, quantityAfter: opening, reason: 'Opening', createdById, createdAt: daysAgo(40) } });
    await this.db.stockMovement.create({ data: { id: movementId, productId, branchId, movementType: StockMovementType.SALE_FULFILLMENT, quantityChange: -quantity, quantityBefore: opening, quantityAfter: stockAfterSale, reason: 'Sale', createdById, createdAt: new Date(Date.now() - 60_000) } });
    if (debtId) {
      await this.db.debt.create({ data: {
        branchId, id: debtId, customerId: this.customerId, description: 'Policy debt', currency, exchangeRate: String(rate),
        originalAmount: String(debt), baseOriginalAmount: usd(debt), dueDate: businessDateToPrisma(todayInBusinessTimezone()), createdById,
      } });
    }
    await this.db.salesOrder.create({ data: {
      branchId, id: orderId, orderNumber: `SO-RP-${orderId}`, customerId: this.customerId, salesChannel: 'SHOP_DIRECT',
      orderDate: daysAgo(orderedDaysAgo), deliveredAt: deliveredDaysAgo === null ? null : daysAgo(deliveredDaysAgo), fulfillmentStatus: 'DELIVERED',
      paymentStatus: debt === 0 ? 'PAID' : debt === total ? 'UNPAID' : 'PARTIALLY_PAID', settlement: debtId ? 'DEBT' : 'NONE', debtId,
      itemsSubtotal: String(total), deliveryTaxTreatment: 'STANDARD', deliveryTaxRateSnapshot: '0.000', deliveryVatAmount: '0.00',
      totalAmount: String(total), paidAmount: String(total - debt), remainingAmount: String(debt), currency, exchangeRate: String(rate),
      baseSubtotal: usd(total), baseTotalAmount: usd(total), basePaidAmount: usd(total - debt), baseRemainingAmount: usd(debt), createdById,
    } });
    await this.db.salesOrderItem.create({ data: {
      id: itemId, salesOrderId: orderId, productId, productNameSnapshot: 'Policy Product', skuSnapshot: `RP-${productId}`, quantity,
      unitPrice: String(unitPrice), discountAmount: '0', lineTotal: String(total), baseUnitPrice: usd(unitPrice), baseDiscountAmount: '0.00', baseLineTotal: usd(total),
      taxRateSnapshot: '0.000', taxCodeSnapshot: 'ZERO', unitPriceExVat: String(unitPrice), vatAmount: '0', lineTotalIncVat: String(total),
    } });
    // This fixture deliberately represents old history with no saved cost.
    await this.db.salesOrderStockFulfillment.create({ data: { salesOrderId: orderId, salesOrderItemId: itemId, productId, quantity, stockMovementId: movementId, createdById, createdAt: new Date('2000-01-01') } });
    return { orderId, itemId, productId, debtId };
  }

  input(itemId: string, overrides: Partial<ReturnSalesOrderInput> & { quantity?: number; stockDisposition?: SalesReturnStockDisposition } = {}): ReturnSalesOrderInput {
    const { quantity = 1, stockDisposition = SalesReturnStockDisposition.SELLABLE, ...rest } = overrides;
    return {
      idempotencyKey: `rp-${randomUUID()}`, items: [{ salesOrderItemId: itemId, quantity, stockDisposition, conditionNote: 'Unopened' }],
      returnDeliveryFee: false, refundMethod: SalesReturnRefundMethod.CASH_OUT, reason: 'Customer changed their mind',
      overrideReturnWindow: false, windowOverrideReason: null, accountPassword: FIXTURE_PASSWORD, ...rest,
    };
  }

  async cleanup() {
    const users = [this.admin.userId, this.accountant.userId, this.employee.userId];
    const inOrders = { salesOrderId: { in: this.orders } };
    const inReturns = { salesReturn: inOrders };
    await this.db.salesAudit.deleteMany({ where: inOrders });
    await this.db.salesReturnRequest.deleteMany({ where: inOrders });
    await this.db.cashRefund.deleteMany({ where: inReturns });
    await this.db.customerCreditApplication.deleteMany({ where: { customerId: this.customerId } });
    await this.db.customerCredit.deleteMany({ where: inReturns });
    await this.db.salesReturnReceivableAllocation.deleteMany({ where: inReturns });
    await this.db.salesReturnItem.deleteMany({ where: inReturns });
    // Reversals point at the return they reverse, so they go first.
    await this.db.salesReturn.deleteMany({ where: { ...inOrders, returnNumber: { endsWith: '-REV' } } });
    await this.db.salesReturn.deleteMany({ where: inOrders });
    await this.db.salesOrderStockFulfillment.deleteMany({ where: inOrders });
    await this.db.stockMovement.deleteMany({ where: { productId: { in: this.products } } });
    await this.db.salesOrderItem.deleteMany({ where: inOrders });
    await this.db.salesOrder.deleteMany({ where: { id: { in: this.orders } } });
    await this.db.paymentAllocation.deleteMany({ where: { payment: { customerId: this.customerId } } });
    await this.db.payment.deleteMany({ where: { customerId: this.customerId } });
    await this.db.installment.deleteMany({ where: { installmentPlan: { customerId: this.customerId } } });
    await this.db.installmentPlan.deleteMany({ where: { customerId: this.customerId } });
    await this.db.debt.deleteMany({ where: { customerId: this.customerId } });
    await this.db.warehouseStock.deleteMany({ where: { productId: { in: this.products } } });
    await this.db.warehouse.deleteMany({ where: { createdById: { in: users } } });
    await this.db.productBranchStock.deleteMany({ where: { productId: { in: this.products } } });
    await this.db.product.deleteMany({ where: { id: { in: this.products } } });
    await this.db.customer.deleteMany({ where: { id: this.customerId } });
    await this.db.adminVerificationLog.deleteMany({ where: { userId: { in: users } } });
    await this.db.userBranchAccess.deleteMany({ where: { userId: { in: users } } });
    await deleteTreasuryRowsFor(this.db, { userIds: users });
    await this.db.user.deleteMany({ where: { id: { in: users } } });
  }
}
