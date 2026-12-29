import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { DebtKind, DebtStatus, InstallmentPlanStatus, PrepaidPurchaseStatus, Prisma } from '@prisma/client';
import { businessDateToPrisma } from '../../financial';
import { prisma } from '../../../lib/prisma';
import { addDays } from '../shared/dashboard-range';
import type { ResolvedDashboardRange } from '../dashboard.types';
import { scopeKey, sharedLoad } from '../shared/shared-load';

const allocationSelect = {
  select: {
    amount: true, paymentAmount: true, fxDifferenceUsd: true,
    payment: { select: { voidedAt: true, currency: true, exchangeRate: true } },
  },
} satisfies Prisma.PaymentAllocationFindManyArgs;

const settlementSelect = {
  returnAllocations: { select: { amount: true, baseAmount: true, fxDifferenceUsd: true } },
  advanceApplications: { select: { amount: true, baseUsd: true, fxDifferenceUsd: true, businessDate: true, appliedAt: true, voidedAt: true } },
  paymentAllocations: allocationSelect,
} satisfies Prisma.DebtSelect;

const debtSelect = {
  id: true, branchId: true, branch: { select: { name: true } },
  customer: { select: { id: true, name: true, phone: true } },
  kind: true, status: true, originalAmount: true, baseOriginalAmount: true,
  dueDate: true, createdAt: true, cancelledAt: true,
  ...settlementSelect,
} satisfies Prisma.DebtSelect;

const planSelect = {
  id: true, branchId: true, branch: { select: { name: true } },
  customer: { select: { id: true, name: true, phone: true } },
  status: true, totalAmount: true, baseTotalAmount: true, createdAt: true, cancelledAt: true,
  installments: {
    select: { dueDate: true, amountDue: true, baseAmountDue: true, status: true, ...settlementSelect },
    orderBy: { installmentNumber: 'asc' as const },
  },
} satisfies Prisma.InstallmentPlanSelect;

export type CustomerAnalyticsDebt = Prisma.DebtGetPayload<{ select: typeof debtSelect }>;
export type CustomerAnalyticsPlan = Prisma.InstallmentPlanGetPayload<{ select: typeof planSelect }>;
/** A deposit held for a customer: a prepaid record not yet delivered. */
export type CustomerAnalyticsDeposit = Prisma.DebtGetPayload<{
  select: { sourceCustomerImportId: true; paymentAllocations: typeof allocationSelect };
}>;
export type CustomerAnalyticsPayment = Prisma.PaymentGetPayload<{
  include: { customer: { select: { id: true; name: true; phone: true } } };
}>;

export interface CustomerAnalyticsRecords {
  returns?: Array<{ returnDate: Date; baseReceivableReliefAmount: Prisma.Decimal; baseRefundableAmount: Prisma.Decimal; refundMethod: string }>;
  totalCustomers: number;
  debts: CustomerAnalyticsDebt[];
  plans: CustomerAnalyticsPlan[];
  payments: CustomerAnalyticsPayment[];
  /** Money held for customers; the old system subtracts it from their balance. */
  deposits?: CustomerAnalyticsDeposit[];
}

export class CustomerAnalyticsRepository {
  static load(
    range: ResolvedDashboardRange,
    historyFrom: string,
    includeArchived: boolean,
    scope: BranchScope
  ): Promise<CustomerAnalyticsRecords> {
    return sharedLoad(
      'customer-analytics',
      [range.from, range.to, historyFrom, includeArchived, scopeKey(scope)],
      () => this.read(range, historyFrom, includeArchived, scope)
    );
  }

  private static async read(
    range: ResolvedDashboardRange,
    historyFrom: string,
    includeArchived: boolean, scope: BranchScope
  ): Promise<CustomerAnalyticsRecords> {
    const customerWhere = includeArchived ? { deletedAt: null } : { deletedAt: null, isActive: true };
    const historyDate = businessDateToPrisma(historyFrom);
    const historyEnd = businessDateToPrisma(addDays(range.to, 1));

    const [totalCustomers, openDebts, rangeDebts, openPlans, rangePlans, payments, returns, deposits] =
      await Promise.all([
        prisma.customer.count({ where: { ...scopeWhere(scope), ...customerWhere } }),
        prisma.debt.findMany({
          where: { ...scopeWhere(scope),
            customer: customerWhere,
            kind: DebtKind.STANDARD,
            status: { notIn: [DebtStatus.PAID, DebtStatus.CANCELLED] },
            cancelledAt: null,
          },
          select: debtSelect,
        }),
        prisma.debt.findMany({
          where: { ...scopeWhere(scope),
            customer: customerWhere,
            kind: DebtKind.STANDARD,
            createdAt: { gte: historyDate, lt: historyEnd },
          },
          select: debtSelect,
        }),
        prisma.installmentPlan.findMany({
          where: { ...scopeWhere(scope),
            customer: customerWhere,
            status: { notIn: [InstallmentPlanStatus.COMPLETED, InstallmentPlanStatus.CANCELLED] },
            cancelledAt: null,
          },
          select: planSelect,
        }),
        prisma.installmentPlan.findMany({
          where: { ...scopeWhere(scope),
            customer: customerWhere,
            createdAt: { gte: historyDate, lt: historyEnd },
          },
          select: planSelect,
        }),
        prisma.payment.findMany({
          where: { ...scopeWhere(scope),
            OR: [{ customerId: null }, { customer: customerWhere }],
            voidedAt: null,
            paymentDate: { gte: historyDate, lt: historyEnd },
          },
          include: { branch: {select:{name:true}},  customer: { select: { id: true, name: true, phone: true } } },
        }),
        prisma.salesReturn.findMany({
          where: { ...scopeWhere(scope),  returnDate: { gte: historyDate, lt: historyEnd }, OR: [{ customerId: null }, { customer: customerWhere }] },
          select: { branchId: true, branch: {select:{name:true}},  returnDate: true, baseReceivableReliefAmount: true, baseRefundableAmount: true, refundMethod: true },
        }),
        prisma.debt.findMany({
          where: { ...scopeWhere(scope),
            customer: customerWhere,
            kind: DebtKind.PREPAID_PURCHASE,
            status: { not: DebtStatus.CANCELLED },
            cancelledAt: null,
            // A prepaid record with no companion row predates delivery and still counts as held.
            OR: [{ prepaidPurchase: { status: PrepaidPurchaseStatus.PENDING } }, { prepaidPurchase: null }],
          },
          select: { sourceCustomerImportId: true, paymentAllocations: allocationSelect },
        }),
      ]);

    return {
      returns,
      totalCustomers,
      debts: dedupeById([...openDebts, ...rangeDebts]),
      plans: dedupeById([...openPlans, ...rangePlans]),
      payments,
      deposits,
    };
  }
}

function dedupeById<T extends { id: string }>(records: T[]): T[] {
  return [...new Map(records.map((record) => [record.id, record])).values()];
}
