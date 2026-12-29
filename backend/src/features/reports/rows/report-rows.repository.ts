import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import {
  Prisma,
  DebtKind,
  SalesOrderFulfillmentStatus,
  SalesOrderPaymentStatus,
  StockMovementType,
  SupplierReceivingItemStatus,
  SupplierTransactionStatus,
} from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { categoryInclude } from '../../categories/category-hierarchy';
import { businessDateToPrisma } from '../../financial';
import { addDays } from '../../dashboard/shared/dashboard-range';
import type { ResolvedReportsPeriod } from '../shared/reports-period';

const excludedSalesStatuses = [
  SalesOrderFulfillmentStatus.DRAFT,
  SalesOrderFulfillmentStatus.CANCELLED,
];

export interface CustomerFinancialIntegrityEvidence {
  branchId: string; branchName: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  obligationTotal: string;
  allocationTotal: string;
  obligationCount: number;
  allocationCount: number;
}

export interface SupplierFinancialIntegrityEvidence {
  branchId: string; branchName: string;
  supplierId: string;
  supplierName: string;
  supplierPhone: string;
  increaseTotal: string;
  decreaseTotal: string;
  transactionCount: number;
}

export interface ProductCostChangeEvidence {
  auditId: string;
  changedAt: Date;
  productId: string;
  productName: string;
  productSku: string;
  oldCost: string | null;
  newCost: string | null;
  oldSellingPrice: string | null;
  newSellingPrice: string | null;
  sellingPriceSource: string | null;
  sellingPriceChanged: boolean | null;
  priceCurrency: string | null;
  costSource: string | null;
  supplierTransactionId: string | null;
  supplierReceivingId: string | null;
  receiptNumber: string | null;
  changedByName: string;
  changedByUsername: string;
  reason: string;
}

/** One page of a long list, cut by the database. */
export interface RowWindow { skip: number; take: number }

function boundaries(period: ResolvedReportsPeriod) {
  return {
    from: businessDateToPrisma(period.from),
    toExclusive: businessDateToPrisma(addDays(period.to, 1)),
  };
}

function newCustomersWhere(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  return { ...scopeWhere(scope),  deletedAt: null, createdAt: { gte: from, lt: toExclusive } };
}

function customerPaymentsWhere(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  return { ...scopeWhere(scope), paymentDate: { gte: from, lt: toExclusive }, OR: [{ voidedAt: null }, { voidedAt: { gte: toExclusive } }], };
}

function supplierTransactionsWhere(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  return { ...scopeWhere(scope),  status: SupplierTransactionStatus.ACTIVE, transactionDate: { gte: from, lt: toExclusive } };
}

function supplierReceivingsWhere(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  return { ...scopeWhere(scope),  receivedOn: { gte: from, lt: toExclusive } };
}

function salesOrdersWhere(period: ResolvedReportsPeriod, scope: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  return { ...scopeWhere(scope), orderDate: { gte: from, lt: toExclusive }, fulfillmentStatus: { notIn: excludedSalesStatuses }, };
}

function stockMovementsWhere(period: ResolvedReportsPeriod, scope?: BranchScope) {
  const { from, toExclusive } = boundaries(period);
  return { ...(scope ? { OR: [{ branchId: { in: scope.branchIds } }, ...(scope.mode === 'all' && scope.includeUnassigned ? [{ branchId: null }] : [])] } : {}), createdAt: { gte: from, lt: toExclusive } };
}

export class ReportRowsRepository {
  /** Payments of the period that were deposits handed back in full, so nothing was paid. */
  static async depositsHandedBack(period: Pick<ResolvedReportsPeriod, 'from' | 'to'>, scope: BranchScope): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT p.id FROM payments p
      WHERE p."paymentDate" >= ${businessDateToPrisma(period.from)}::date AND p."paymentDate" <= ${businessDateToPrisma(period.to)}::date
        AND p."branchId" = ANY(${scope.branchIds}::uuid[])
        AND p."totalAmount" <= (SELECT SUM(r.amount) FROM customer_advance_refunds r
          JOIN customer_advances a ON a.id = r."advanceId" WHERE a."paymentId" = p.id)
    `);
    return rows.map((row) => row.id);
  }

  /**
   * Customers who gave any money from this day until now (a deposit is a payment
   * too), or used an earlier deposit on what they owe. Voided payments and
   * deposits handed back in full do not count.
   */
  static async customersPaidSince(from: string, scope: BranchScope): Promise<string[]> {
    const since = businessDateToPrisma(from as ResolvedReportsPeriod['from']);
    const rows = await prisma.$queryRaw<Array<{ customerId: string }>>(Prisma.sql`
      SELECT p."customerId" FROM payments p
      WHERE p."customerId" IS NOT NULL AND p."voidedAt" IS NULL
        AND p."paymentDate" >= ${since}::date AND p."branchId" = ANY(${scope.branchIds}::uuid[])
        AND p."totalAmount" > COALESCE((SELECT SUM(r.amount) FROM customer_advance_refunds r
          JOIN customer_advances a ON a.id = r."advanceId" WHERE a."paymentId" = p.id), 0)
      UNION
      SELECT u."customerId" FROM customer_advance_applications u
      WHERE u."voidedAt" IS NULL AND u."businessDate" >= ${since}::date AND u."branchId" = ANY(${scope.branchIds}::uuid[])
    `);
    return rows.map((row) => row.customerId);
  }

  static productCategories(ids: string[]) {
    return prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, categoryId: true, category: { include: categoryInclude } } });
  }
  // Totals over every row of a paged list, without reading the rows.
  static newCustomersCount(period: ResolvedReportsPeriod, scope: BranchScope) {
    return prisma.customer.count({ where: newCustomersWhere(period, scope) });
  }

  static customerPaymentsTotals(period: ResolvedReportsPeriod, scope: BranchScope) {
    return prisma.payment.aggregate({ where: customerPaymentsWhere(period, scope), _count: { _all: true }, _sum: { baseAmount: true } });
  }

  static supplierTransactionsTotals(period: ResolvedReportsPeriod, scope: BranchScope) {
    return prisma.supplierTransaction.groupBy({ by: ['direction'], where: supplierTransactionsWhere(period, scope), _count: { _all: true }, _sum: { baseAmount: true }, orderBy: { direction: 'asc' } });
  }

  static supplierReceivingsTotals(period: ResolvedReportsPeriod, scope: BranchScope) {
    return prisma.supplierReceiving.groupBy({ by: ['status'], where: supplierReceivingsWhere(period, scope), _count: { _all: true }, orderBy: { status: 'asc' } });
  }

  static stockMovementsTotals(period: ResolvedReportsPeriod, scope: BranchScope) {
    return prisma.stockMovement.groupBy({ by: ['movementType'], where: stockMovementsWhere(period, scope), _count: { _all: true }, _sum: { quantityChange: true }, orderBy: { movementType: 'asc' } });
  }

  static newCustomers(period: ResolvedReportsPeriod, scope: BranchScope, window?: RowWindow) {
    return prisma.customer.findMany({
      where: newCustomersWhere(period, scope),
      select: { branchId: true, branch: {select:{name:true}},  id: true, name: true, phone: true, isActive: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      ...window,
    });
  }

  static customerPayments(period: ResolvedReportsPeriod, scope: BranchScope, window?: RowWindow) {
    return prisma.payment.findMany({
      where: customerPaymentsWhere(period, scope),
      select: { branchId: true, branch: {select:{name:true}},
        id: true, totalAmount: true, paymentDate: true, paymentMethod: true,
        reference: true, notes: true,
        currency: true, exchangeRate: true, baseAmount: true,
        salesOrder: { select: { id: true, orderNumber: true } },
        customer: { select: { id: true, name: true, phone: true } },
        createdBy: { select: { fullName: true, username: true } },
      },
      orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }],
      ...window,
    });
  }

  static supplierTransactions(period: ResolvedReportsPeriod, scope: BranchScope, window?: RowWindow) {
    return prisma.supplierTransaction.findMany({
      where: supplierTransactionsWhere(period, scope),
      select: { branchId: true, branch: {select:{name:true}},
        id: true, type: true, direction: true, amount: true, baseAmount:true, transactionDate: true,
        description: true, reference: true, receiptNumber: true, supplierReceivingId: true,
        supplier: { select: { id: true, name: true, companyName: true } },
      },
      orderBy: [{ transactionDate: 'asc' }, { id: 'asc' }],
      ...window,
    });
  }

  static supplierReceivings(period: ResolvedReportsPeriod, scope: BranchScope, window?: RowWindow) {
    return prisma.supplierReceiving.findMany({
      where: supplierReceivingsWhere(period, scope),
      select: { branchId: true, branch: {select:{name:true}},
        id: true, referenceNumber: true, receivedOn: true, status: true,
        supplier: { select: { id: true, name: true } },
        receivedBy: { select: { fullName: true, username: true } },
        items: { select: { quantity: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        transactions: {
          where: { status: SupplierTransactionStatus.ACTIVE },
          select: { id: true, amount: true }, take: 1,
        },
      },
      orderBy: [{ receivedOn: 'asc' }, { id: 'asc' }],
      ...window,
    });
  }

  static salesOrders(period: ResolvedReportsPeriod, scope: BranchScope, window?: RowWindow) {
    return prisma.salesOrder.findMany({
      where: salesOrdersWhere(period, scope),
      select: { branchId: true, branch: {select:{name:true}},
        id: true, orderNumber: true, orderDate: true, salesChannel: true,
        fulfillmentStatus: true, paymentStatus: true, settlement: true,
        totalAmount: true, paidAmount: true, remainingAmount: true,
        baseTotalAmount: true, basePaidAmount: true, baseRemainingAmount: true,
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: [{ orderDate: 'asc' }, { orderNumber: 'asc' }],
      ...window,
    });
  }

  static unpaidSalesOrders(scope: BranchScope) {
    return prisma.salesOrder.findMany({
      where: { ...scopeWhere(scope),
        paymentStatus: { in: [SalesOrderPaymentStatus.UNPAID, SalesOrderPaymentStatus.PARTIALLY_PAID] },
        fulfillmentStatus: { notIn: excludedSalesStatuses },
      },
      select: { branchId: true, branch: {select:{name:true}},
        id: true, orderNumber: true, orderDate: true, paymentStatus: true,
        fulfillmentStatus: true, totalAmount: true, paidAmount: true, remainingAmount: true,
        baseTotalAmount: true, basePaidAmount: true, baseRemainingAmount: true,
        debt: { include: { paymentAllocations: { include: { payment: true } }, returnAllocations: true, advanceApplications: true } },
        installmentPlan: { include: { installments: { include: { paymentAllocations: { include: { payment: true } }, returnAllocations: true, advanceApplications: true } } } },
        returns: { select: { baseReceivableReliefAmount: true } },
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: [{ orderDate: 'asc' }, { orderNumber: 'asc' }],
    });
  }

  static stockMovements(period: ResolvedReportsPeriod, scope?: BranchScope, window?: RowWindow) {
    return prisma.stockMovement.findMany({
      where: stockMovementsWhere(period, scope),
      select: {
        branchId: true, branch: { select: { name: true } },
        id: true, movementType: true, quantityChange: true, quantityBefore: true,
        quantityAfter: true, reason: true, note: true, referenceType: true,
        referenceId: true, createdAt: true,
        product: { select: { id: true, name: true, sku: true } },
        createdBy: { select: { fullName: true, username: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...window,
    });
  }

  /**
   * Every standard debt raised on or before the cutoff, with the allocations
   * needed to work out what is still owed.
   *
   * PREPAID_PURCHASE is excluded to match the existing debt reports — a prepaid
   * purchase is money already taken, not a receivable. Cancelled debts are
   * dropped by the service once it knows whether the cancellation happened
   * before the cutoff.
   */
  static openDebtsAsOf(cutoffExclusive: Date, scope: BranchScope) {
    return prisma.debt.findMany({
      where: { ...scopeWhere(scope),
        kind: { not: DebtKind.PREPAID_PURCHASE },
        customer: { deletedAt: null },
        createdAt: { lt: cutoffExclusive },
      },
      select: { branchId: true, branch: {select:{name:true}},
        id: true, description: true, originalAmount: true, baseOriginalAmount: true, dueDate: true,
        status: true, createdAt: true, cancelledAt: true,
        customer: { select: { id: true, name: true, phone: true } },
        salesOrder: { select: { id: true, orderNumber: true } },
        returnAllocations: { select: { amount: true, baseAmount: true, salesReturn: { select: { returnDate: true } } } }, advanceApplications: true,
        paymentAllocations: {
          select: {
            amount: true,
            paymentAmount: true, fxDifferenceUsd: true, voidedAt: true,
            payment: { select: { paymentDate: true, voidedAt: true, currency: true, exchangeRate: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** Every non-voided payment on or before the cutoff, for last-payment dates. */
  static paymentsThrough(cutoffExclusive: Date, scope: BranchScope) {
    return prisma.payment.findMany({
      where: { ...scopeWhere(scope),
        customer: { deletedAt: null },
        paymentDate: { lt: cutoffExclusive },
        OR: [{ voidedAt: null }, { voidedAt: { gte: cutoffExclusive } }],
      },
      select: { branchId: true, branch: {select:{name:true}},
        id: true, totalAmount: true, paymentDate: true,
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * Received product lines in the period.
   *
   * Reversed lines and voided documents are kept and flagged rather than
   * filtered out, so a reader can see that a receipt was undone instead of
   * finding it silently missing. The service excludes them from the totals.
   */
  static receivedProducts(period: ResolvedReportsPeriod) {
    const { from, toExclusive } = boundaries(period);
    return prisma.supplierReceivingItem.findMany({
      where: { receiving: { receivedOn: { gte: from, lt: toExclusive } } },
      select: {
        id: true, quantity: true, status: true,
        product: { select: { id: true, name: true, sku: true, barcode: true, stockQuantity: true } },
        stockMovement: { select: { id: true, movementType: true, quantityChange: true } },
        reversalStockMovement: { select: { id: true } },
        receiving: {
          select: {
            id: true, referenceNumber: true, receivedOn: true, status: true,
            supplier: { select: { id: true, name: true } },
            receivedBy: { select: { fullName: true, username: true } },
            transactions: {
              where: { status: SupplierTransactionStatus.ACTIVE },
              select: { id: true, amount: true }, take: 1,
            },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** Quantity sold per product in the period, for "received but never sold". */
  static async soldQuantityByProduct(period: ResolvedReportsPeriod) {
    const { from, toExclusive } = boundaries(period);
    const rows = await prisma.stockMovement.groupBy({
      by: ['productId'],
      where: {
        movementType: StockMovementType.SALE_FULFILLMENT,
        createdAt: { gte: from, lt: toExclusive },
      },
      _sum: { quantityChange: true },
    });
    return new Map(rows.map((row) => [row.productId, Math.abs(row._sum.quantityChange ?? 0)]));
  }

  /** Active received units per product in the period, for the analysis portal. */
  static async receivedQuantityTotal(period: ResolvedReportsPeriod) {
    const { from, toExclusive } = boundaries(period);
    const result = await prisma.supplierReceivingItem.aggregate({
      where: {
        status: SupplierReceivingItemStatus.ACTIVE,
        receiving: { receivedOn: { gte: from, lt: toExclusive } },
      },
      _sum: { quantity: true },
      _count: { _all: true },
    });
    return { units: result._sum.quantity ?? 0, lines: result._count._all };
  }

  static receivingReconciliation(period: ResolvedReportsPeriod, scope?: BranchScope) {
    const { from, toExclusive } = boundaries(period);
    return prisma.supplierReceiving.findMany({
      where: { ...(scope ? scopeWhere(scope) : {}), receivedOn: { gte: from, lt: toExclusive } },
      select: {
        id: true, referenceNumber: true, receivedOn: true, status: true,
        supplier: { select: { id: true, name: true } },
        items: {
          select: {
            id: true, quantity: true, status: true, productId: true,
            product: { select: { name: true, sku: true } },
            stockMovement: {
              select: { id: true, productId: true, movementType: true, quantityChange: true, referenceType: true, referenceId: true },
            },
            reversalStockMovement: {
              select: { id: true, productId: true, movementType: true, quantityChange: true, referenceType: true, referenceId: true },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ receivedOn: 'asc' }, { id: 'asc' }],
    });
  }

  static productCostChanges(period: ResolvedReportsPeriod) {
    const { from, toExclusive } = boundaries(period);
    return prisma.$queryRaw<ProductCostChangeEvidence[]>(Prisma.sql`
      SELECT
        audit."id" AS "auditId",
        audit."changedAt",
        audit."recordId" AS "productId",
        COALESCE(product."name", 'Unknown product') AS "productName",
        COALESCE(product."sku", '—') AS "productSku",
        audit."beforeValues" ->> 'costPrice' AS "oldCost",
        audit."afterValues" ->> 'costPrice' AS "newCost",
        audit."beforeValues" ->> 'sellingPrice' AS "oldSellingPrice",
        audit."afterValues" ->> 'sellingPrice' AS "newSellingPrice",
        audit."afterValues" ->> 'sellingPriceSource' AS "sellingPriceSource",
        (audit."afterValues" ->> 'sellingPriceChanged')::boolean AS "sellingPriceChanged",
        audit."afterValues" ->> 'priceCurrency' AS "priceCurrency",
        audit."afterValues" ->> 'costSource' AS "costSource",
        audit."afterValues" ->> 'supplierTransactionId' AS "supplierTransactionId",
        audit."afterValues" ->> 'supplierReceivingId' AS "supplierReceivingId",
        audit."afterValues" ->> 'receiptNumber' AS "receiptNumber",
        audit."changedByName",
        audit."changedByUsername",
        audit."reason"
      FROM "service_audits" audit
      LEFT JOIN "products" product ON product."id" = audit."recordId"
      WHERE audit."recordType" = 'PRODUCT'
        AND audit."action" = 'CHANGE_PRICE'
        AND (audit."beforeValues" ? 'costPrice' OR audit."afterValues" ? 'costPrice')
        AND audit."changedAt" >= ${from}
        AND audit."changedAt" < ${toExclusive}
      ORDER BY audit."changedAt" ASC, audit."id" ASC
    `);
  }

  /**
   * Independent customer-balance evidence.
   *
   * This deliberately does not call any financial-domain balance helper used by
   * customer screens. It treats each standard debt and each live installment as
   * an obligation, then subtracts only allocations whose allocation row and
   * parent payment are both live. Keeping this SQL separate is what lets the
   * report catch a regression in the normal application projection.
   */
  static customerFinancialIntegrity(scope: BranchScope) {
    return prisma.$queryRaw<CustomerFinancialIntegrityEvidence[]>(Prisma.sql`
      WITH obligation_rows AS (
        SELECT d."customerId", d."baseOriginalAmount" AS amount
        FROM "debts" d
        WHERE d."kind" <> 'PREPAID_PURCHASE'
          AND d."status" <> 'CANCELLED'
          AND d."cancelledAt" IS NULL AND d."branchId" = ANY(${scope.branchIds}::uuid[])
        UNION ALL
        SELECT p."customerId", i."baseAmountDue" AS amount
        FROM "installments" i
        JOIN "installment_plans" p ON p."id" = i."installmentPlanId"
        WHERE p."status" <> 'CANCELLED'
          AND p."cancelledAt" IS NULL AND p."branchId" = ANY(${scope.branchIds}::uuid[])
          AND i."status" <> 'CANCELLED'
      ),
      obligation_totals AS (
        SELECT "customerId", SUM(amount) AS amount, COUNT(*)::integer AS count
        FROM obligation_rows
        GROUP BY "customerId"
      ),
      allocation_rows AS (
        SELECT d."customerId",
          CASE WHEN payment."currency" = 'USD'
            THEN a."paymentAmount"
            ELSE a."paymentAmount" / payment."exchangeRate"
          END - COALESCE(a."fxDifferenceUsd", 0) AS amount
        FROM "payment_allocations" a
        JOIN "payments" payment ON payment."id" = a."paymentId"
        JOIN "debts" d ON d."id" = a."debtId"
        WHERE a."voidedAt" IS NULL
          AND payment."voidedAt" IS NULL AND payment."branchId" = ANY(${scope.branchIds}::uuid[])
          AND d."kind" <> 'PREPAID_PURCHASE'
          AND d."status" <> 'CANCELLED'
          AND d."cancelledAt" IS NULL AND d."branchId" = ANY(${scope.branchIds}::uuid[])
        UNION ALL
        SELECT p."customerId",
          CASE WHEN payment."currency" = 'USD'
            THEN a."paymentAmount"
            ELSE a."paymentAmount" / payment."exchangeRate"
          END - COALESCE(a."fxDifferenceUsd", 0) AS amount
        FROM "payment_allocations" a
        JOIN "payments" payment ON payment."id" = a."paymentId"
        JOIN "installments" i ON i."id" = a."installmentId"
        JOIN "installment_plans" p ON p."id" = i."installmentPlanId"
        WHERE a."voidedAt" IS NULL
          AND payment."voidedAt" IS NULL AND payment."branchId" = ANY(${scope.branchIds}::uuid[])
          AND p."status" <> 'CANCELLED'
          AND p."cancelledAt" IS NULL AND p."branchId" = ANY(${scope.branchIds}::uuid[])
          AND i."status" <> 'CANCELLED'
        UNION ALL
        SELECT d."customerId", a."baseAmount" - COALESCE(a."fxDifferenceUsd", 0) AS amount
        FROM "sales_return_receivable_allocations" a
        JOIN "debts" d ON d."id" = a."debtId"
        WHERE d."kind" <> 'PREPAID_PURCHASE'
          AND d."status" <> 'CANCELLED'
          AND d."cancelledAt" IS NULL AND d."branchId" = ANY(${scope.branchIds}::uuid[])
        UNION ALL
        SELECT p."customerId", a."baseAmount" - COALESCE(a."fxDifferenceUsd", 0) AS amount
        FROM "sales_return_receivable_allocations" a
        JOIN "installments" i ON i."id" = a."installmentId"
        JOIN "installment_plans" p ON p."id" = i."installmentPlanId"
        WHERE p."status" <> 'CANCELLED'
          AND p."cancelledAt" IS NULL AND p."branchId" = ANY(${scope.branchIds}::uuid[])
          AND i."status" <> 'CANCELLED'
      ),
      advance_allocation_rows AS (
        SELECT a."customerId", a."baseUsd" - COALESCE(a."fxDifferenceUsd", 0) AS amount
        FROM customer_advance_applications a JOIN customer_advances ca ON ca.id = a."advanceId"
        LEFT JOIN payments source ON source.id = ca."paymentId"
        JOIN debts d ON d.id = a."debtId"
        WHERE a."voidedAt" IS NULL AND source."voidedAt" IS NULL AND d.kind = 'STANDARD' AND d.status <> 'CANCELLED' AND d."cancelledAt" IS NULL
          AND a."branchId" = ANY(${scope.branchIds}::uuid[]) AND d."branchId" = a."branchId" AND d."customerId" = a."customerId"
        UNION ALL
        SELECT a."customerId", a."baseUsd" - COALESCE(a."fxDifferenceUsd", 0)
        FROM customer_advance_applications a JOIN customer_advances ca ON ca.id = a."advanceId"
        LEFT JOIN payments source ON source.id = ca."paymentId"
        JOIN installments i ON i.id = a."installmentId" JOIN installment_plans p ON p.id = i."installmentPlanId"
        WHERE a."voidedAt" IS NULL AND source."voidedAt" IS NULL AND p.status <> 'CANCELLED' AND p."cancelledAt" IS NULL AND i.status <> 'CANCELLED'
          AND a."branchId" = ANY(${scope.branchIds}::uuid[]) AND p."branchId" = a."branchId" AND p."customerId" = a."customerId"
      ),
      allocation_totals AS (
        SELECT "customerId", SUM(amount) AS amount, COUNT(*)::integer AS count
        FROM (SELECT * FROM allocation_rows UNION ALL SELECT * FROM advance_allocation_rows) all_allocations
        GROUP BY "customerId"
      )
      SELECT
        customer."id" AS "customerId", customer."branchId" AS "branchId", branch."name" AS "branchName",
        customer."name" AS "customerName",
        customer."phone" AS "customerPhone",
        COALESCE(obligations.amount, 0)::text AS "obligationTotal",
        COALESCE(allocations.amount, 0)::text AS "allocationTotal",
        COALESCE(obligations.count, 0)::integer AS "obligationCount",
        COALESCE(allocations.count, 0)::integer AS "allocationCount"
      FROM "customers" customer JOIN "branches" branch ON branch.id = customer."branchId"
      LEFT JOIN obligation_totals obligations ON obligations."customerId" = customer."id"
      LEFT JOIN allocation_totals allocations ON allocations."customerId" = customer."id"
      WHERE customer."deletedAt" IS NULL AND customer."branchId" = ANY(${scope.branchIds}::uuid[])
      ORDER BY customer."name" ASC, customer."id" ASC
    `);
  }

  /** Independent direction-and-status aggregation for every supplier. */
  static supplierFinancialIntegrity(scope: BranchScope) {
    return prisma.$queryRaw<SupplierFinancialIntegrityEvidence[]>(Prisma.sql`
      WITH RECURSIVE ordered AS (
        SELECT st.*, ROW_NUMBER() OVER (PARTITION BY st."supplierId", st.currency ORDER BY st."transactionDate", st."createdAt", st.id) AS n,
          CASE WHEN st.direction = 'INCREASE_OWED' THEN st.amount ELSE -st.amount END AS signed
        FROM supplier_transactions st WHERE st.status = 'ACTIVE' AND st."branchId" = ANY(${scope.branchIds}::uuid[])
      ), ledger AS (
        SELECT o."supplierId", o.currency, o.n, o.signed AS native, CASE WHEN o.signed > 0 THEN o."baseAmount" ELSE -o."baseAmount" END AS book,
          CASE WHEN o.signed > 0 THEN o."baseAmount" ELSE 0 END AS increases,
          CASE WHEN o.signed < 0 THEN o."baseAmount" ELSE 0 END AS decreases
        FROM ordered o WHERE o.n = 1
        UNION ALL
        SELECT o."supplierId", o.currency, o.n, l.native + o.signed,
          v.book, l.increases + GREATEST(v.book - l.book, 0), l.decreases + GREATEST(l.book - v.book, 0)
        FROM ledger l JOIN ordered o ON o."supplierId" = l."supplierId" AND o.currency = l.currency AND o.n = l.n + 1
        CROSS JOIN LATERAL (SELECT CASE
          WHEN l.native + o.signed = 0 THEN 0
          WHEN l.native = 0 OR SIGN(l.native) = SIGN(o.signed) THEN l.book + SIGN(o.signed) * o."baseAmount"
          WHEN ABS(o.signed) < ABS(l.native) THEN l.book - ROUND(l.book * ABS(o.signed) / ABS(l.native), 2)
          ELSE ROUND(SIGN(o.signed) * o."baseAmount" * (ABS(o.signed) - ABS(l.native)) / o.amount, 2)
          END AS book) v
      ), last_rows AS (
        SELECT DISTINCT ON ("supplierId", currency) * FROM ledger ORDER BY "supplierId", currency, n DESC
      ), transaction_totals AS (
        SELECT "supplierId", SUM(increases) AS increases, SUM(decreases) AS decreases, SUM(n)::integer AS count
        FROM last_rows GROUP BY "supplierId"
      )
      SELECT
        supplier."id" AS "supplierId", supplier."branchId" AS "branchId", branch."name" AS "branchName",
        supplier."name" AS "supplierName",
        supplier."phone" AS "supplierPhone",
        COALESCE(totals.increases, 0)::text AS "increaseTotal",
        COALESCE(totals.decreases, 0)::text AS "decreaseTotal",
        COALESCE(totals.count, 0)::integer AS "transactionCount"
      FROM "suppliers" supplier JOIN "branches" branch ON branch.id = supplier."branchId"
      LEFT JOIN transaction_totals totals ON totals."supplierId" = supplier."id"
      WHERE supplier."branchId" = ANY(${scope.branchIds}::uuid[])
      ORDER BY supplier."name" ASC, supplier."id" ASC
    `);
  }
}
