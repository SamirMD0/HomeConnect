import { customerBranch } from '../../branches/parent-branch';
import { assertInScope, scopeWhere, writeBranch, type BranchScope } from '../../branches/branch-scope';
import {
  Prisma,
  SalesChannel,
  SalesOrderFulfillmentStatus,
  SalesOrderPaymentStatus,
  SalesOrderStockFulfillmentStatus,
  StockMovementType,
} from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { businessDateToPrisma } from '../../financial/domain/business-date';
import { InventoryRepository } from '../../inventory/inventory.repository';
import { nextSalesOrderNumber } from '../domain/order-number';
import type { SalesOrderListQueryInput } from './sales-orders.validator';

export const salesOrderInclude = {
  counterPayments: { select: { id: true, voidedAt: true } },
  customer: { select: { id: true, name: true, phone: true, address: true, isActive: true } },
  items: {
    include: {
      product: {
        select: {
          id: true,
          name: true,
          model: true,
          sku: true,
          barcode: true,
          isActive: true,
          trackStock: true,
          stockQuantity: true,
          branchStock: { select: { branchId: true, quantity: true, openedAt: true } },
          lowStockThreshold: true,
          costPrice: true,
          stockMovements: {
            where: { movementType: StockMovementType.OPENING_BALANCE },
            select: { createdAt: true },
            take: 1,
          },
        },
      },
      stockFulfillments: {
        select: {
          unitCostUsd: true,
          costUsd: true,
          costBasis: true,
          id: true,
          quantity: true,
          status: true,
          stockMovementId: true,
          reversalStockMovementId: true,
          reversedAt: true,
          reversedById: true,
          reversalReason: true,
          createdById: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      },
      returnItems: { select: { quantity: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
  debt: { select: { id: true, status: true, originalAmount: true, dueDate: true, advanceApplications: { where: { voidedAt: null }, select: { amount: true } } } },
  installmentPlan: { select: { id: true, status: true, totalAmount: true, startDate: true,
    installments: { select: { advanceApplications: { where: { voidedAt: null }, select: { amount: true } } } } } },
  createdBy: { select: { id: true, fullName: true, username: true } },
  updatedBy: { select: { id: true, fullName: true, username: true } },
  cancelledBy: { select: { id: true, fullName: true, username: true } },
  returns: {
    select: { id: true, returnNumber: true, returnDate: true, totalIncVat: true, refundMethod: true, deliveryReturned: true, reversesReturnId: true, reversal: { select: { id: true, returnNumber: true } } },
    orderBy: { sequence: 'asc' },
  },
} satisfies Prisma.SalesOrderInclude;

export type SalesOrderRecord = Prisma.SalesOrderGetPayload<{ include: typeof salesOrderInclude }>;

export class SalesOrdersRepository {
  static findByIdempotencyKey(idempotencyKey: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).salesOrder.findUnique({ where: { idempotencyKey }, include: salesOrderInclude });
  }
  static findById(id: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).salesOrder.findUnique({ where: { id }, include: salesOrderInclude });
  }

  static findItemById(id: string, tx: Prisma.TransactionClient) {
    return tx.salesOrderItem.findUnique({ where: { id }, include: { product: true } });
  }

  static hasActiveStockFulfillmentForItem(id: string, tx: Prisma.TransactionClient) {
    return tx.salesOrderStockFulfillment.findFirst({
      where: { salesOrderItemId: id, status: SalesOrderStockFulfillmentStatus.ACTIVE },
      select: { id: true },
    });
  }

  static hasActiveStockFulfillmentForOrder(id: string, tx: Prisma.TransactionClient) {
    return tx.salesOrderStockFulfillment.findFirst({
      where: { salesOrderId: id, status: SalesOrderStockFulfillmentStatus.ACTIVE },
      select: { id: true },
    });
  }

  static findActiveStockFulfillments(id: string, tx: Prisma.TransactionClient) {
    return tx.salesOrderStockFulfillment.findMany({
      where: { salesOrderId: id, status: SalesOrderStockFulfillmentStatus.ACTIVE },
      select: { id: true, salesOrderItemId: true, productId: true, quantity: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Counts that tell whether any money touched a debt. Voided allocations do not count. */
  static findDebtMoneyState(id: string, tx: Prisma.TransactionClient) {
    return tx.debt.findUnique({
      where: { id },
      select: {
        id: true, status: true, originalAmount: true, currency: true,
        _count: { select: { paymentAllocations: { where: { voidedAt: null } }, returnAllocations: true, creditApplications: true } },
      },
    });
  }

  static findPlanMoneyState(id: string, tx: Prisma.TransactionClient) {
    return tx.installmentPlan.findUnique({
      where: { id },
      select: {
        id: true, status: true, totalAmount: true, currency: true,
        installments: { select: { _count: { select: { paymentAllocations: { where: { voidedAt: null } }, returnAllocations: true, creditApplications: true } } } },
      },
    });
  }

  static hasPostedReturn(id: string, tx: Prisma.TransactionClient) {
    return tx.salesReturn.findFirst({ where: { salesOrderId: id }, select: { id: true } });
  }

  static findActiveCustomer(id: string, tx: Prisma.TransactionClient) {
    return tx.customer.findFirst({ where: { id, isActive: true, deletedAt: null } });
  }

  static findActiveProduct(id: string, tx: Prisma.TransactionClient) {
    return tx.product.findFirst({ where: { id, isActive: true } });
  }

  static findActor(id: string, tx: Prisma.TransactionClient) {
    return tx.user.findUnique({ where: { id }, select: { fullName: true, username: true } });
  }

  static async nextOrderNumber(year: number, tx: Prisma.TransactionClient) {
    const latest = await tx.salesOrder.findFirst({
      where: { orderNumber: { startsWith: `SO-${year}-` } },
      orderBy: { orderNumber: 'desc' },
      select: { orderNumber: true },
    });
    return nextSalesOrderNumber(year, latest?.orderNumber);
  }

  static async create(data: Omit<Prisma.SalesOrderUncheckedCreateInput, 'branchId'>, tx: Prisma.TransactionClient, scope: BranchScope) {
    const selected = writeBranch(scope);
    const branchId = data.customerId ? await customerBranch(data.customerId, tx) : selected;
    assertInScope(branchId, scope, 'Customer not found');
    return tx.salesOrder.create({ data: { ...data, branchId }, include: salesOrderInclude });
  }

  static update(id: string, data: Prisma.SalesOrderUncheckedUpdateInput, tx: Prisma.TransactionClient) {
    return tx.salesOrder.update({ where: { id }, data, include: salesOrderInclude });
  }

  static addItem(data: Prisma.SalesOrderItemUncheckedCreateInput, tx: Prisma.TransactionClient) {
    return tx.salesOrderItem.create({ data, include: { product: true } });
  }

  static updateItem(id: string, data: Prisma.SalesOrderItemUncheckedUpdateInput, tx: Prisma.TransactionClient) {
    return tx.salesOrderItem.update({ where: { id }, data, include: { product: true } });
  }

  static removeItem(id: string, tx: Prisma.TransactionClient) {
    return tx.salesOrderItem.delete({ where: { id } });
  }

  static async list(query: SalesOrderListQueryInput, scope: BranchScope) {
    const awaitingOrderIds = query.awaitingStockDeduction
      ? await InventoryRepository.salesOrderIdsAwaitingStockDeduction()
      : undefined;
    const where = { ...buildWhere(query, awaitingOrderIds), ...scopeWhere(scope) };
    const [items, total] = await Promise.all([
      prisma.salesOrder.findMany({
        where,
        include: salesOrderInclude,
        orderBy: buildOrder(query.sort),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.salesOrder.count({ where }),
    ]);
    return { items, total };
  }

  static async summary(today: Date, tomorrow: Date, scope: BranchScope) {
    const counted = {
      notIn: [
        SalesOrderFulfillmentStatus.DRAFT,
        SalesOrderFulfillmentStatus.CANCELLED,
      ],
    };
    const [todayAggregate, returnsAggregate, pendingDelivery, unpaidOrders, partialPayments] = await Promise.all([
      prisma.salesOrder.aggregate({
        where: { ...scopeWhere(scope), orderDate: { gte: today, lt: tomorrow }, fulfillmentStatus: counted },
        _sum: { baseTotalAmount: true },
        _count: { _all: true },
      }),
      prisma.salesReturn.aggregate({
        where: { ...scopeWhere(scope), returnDate: { gte: today, lt: tomorrow } },
        _sum: { baseTotalIncVat: true },
      }),
      prisma.salesOrder.count({
        where: { ...scopeWhere(scope),
          salesChannel: { in: [SalesChannel.SHOP_DELIVERY, SalesChannel.PHONE_ORDER] },
          fulfillmentStatus: {
            in: [
              SalesOrderFulfillmentStatus.CONFIRMED,
              SalesOrderFulfillmentStatus.PREPARING,
              SalesOrderFulfillmentStatus.READY_FOR_DELIVERY,
              SalesOrderFulfillmentStatus.OUT_FOR_DELIVERY,
            ],
          },
        },
      }),
      prisma.salesOrder.count({
        where: { ...scopeWhere(scope), paymentStatus: SalesOrderPaymentStatus.UNPAID, fulfillmentStatus: counted },
      }),
      prisma.salesOrder.count({
        where: { ...scopeWhere(scope), paymentStatus: SalesOrderPaymentStatus.PARTIALLY_PAID, fulfillmentStatus: counted },
      }),
    ]);
    return { todayAggregate, returnsAggregate, pendingDelivery, unpaidOrders, partialPayments };
  }
}

function buildWhere(query: SalesOrderListQueryInput, awaitingOrderIds?: string[]): Prisma.SalesOrderWhereInput {
  return {
    ...(awaitingOrderIds ? { id: { in: awaitingOrderIds } } : {}),
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.salesChannel ? { salesChannel: { in: query.salesChannel } } : {}),
    ...(query.fulfillmentStatus ? { fulfillmentStatus: { in: query.fulfillmentStatus } } : {}),
    ...(query.paymentStatus ? { paymentStatus: { in: query.paymentStatus } } : {}),
    ...(query.settlement ? { settlement: { in: query.settlement } } : {}),
    ...(query.dateFrom || query.dateTo ? {
      orderDate: {
        ...(query.dateFrom ? { gte: businessDateToPrisma(query.dateFrom) } : {}),
        ...(query.dateTo ? { lte: businessDateToPrisma(query.dateTo) } : {}),
      },
    } : {}),
    ...(query.search ? {
      OR: [
        { orderNumber: { contains: query.search, mode: 'insensitive' } },
        { customer: { name: { contains: query.search, mode: 'insensitive' } } },
        { customer: { phone: { contains: query.search, mode: 'insensitive' } } },
        { items: { some: { productNameSnapshot: { contains: query.search, mode: 'insensitive' } } } },
        { items: { some: { skuSnapshot: { contains: query.search, mode: 'insensitive' } } } },
      ],
    } : {}),
  };
}

function buildOrder(sort: SalesOrderListQueryInput['sort']): Prisma.SalesOrderOrderByWithRelationInput[] {
  if (sort === 'createdAsc') return [{ orderDate: 'asc' }, { createdAt: 'asc' }];
  if (sort === 'customerAsc') return [{ customer: { name: 'asc' } }, { orderDate: 'desc' }];
  if (sort === 'totalDesc') return [{ totalAmount: 'desc' }, { orderDate: 'desc' }];
  return [{ orderDate: 'desc' }, { createdAt: 'desc' }];
}
