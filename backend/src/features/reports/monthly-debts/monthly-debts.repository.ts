import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { scopeKey, sharedLoad } from '../../dashboard/shared/shared-load';

const customerSelect = {
  branchId:true, branch:{select:{name:true}},
  id: true,
  name: true,
  phone: true,
} satisfies Prisma.CustomerSelect;

// The snapshot reads every debt and plan a branch ever had, so it asks only for what it adds up.
const settlementSelect = {
  returnAllocations: { select: { amount: true, baseAmount: true, fxDifferenceUsd: true, createdAt: true, salesReturn: { select: { returnDate: true } } } },
  advanceApplications: { select: { amount: true, baseUsd: true, fxDifferenceUsd: true, businessDate: true, appliedAt: true, voidedAt: true } },
  paymentAllocations: {
    select: {
      amount: true,
      paymentAmount: true,
      fxDifferenceUsd: true,
      payment: { select: { paymentDate: true, currency: true, exchangeRate: true, voidedAt: true } },
    },
  },
} satisfies Prisma.DebtSelect;

const snapshotDebtSelect = {
  customer: { select: customerSelect },
  kind: true,
  originalAmount: true,
  baseOriginalAmount: true,
  dueDate: true,
  cancelledAt: true,
  ...settlementSelect,
} satisfies Prisma.DebtSelect;

const snapshotPlanSelect = {
  customer: { select: customerSelect },
  totalAmount: true,
  baseTotalAmount: true,
  cancelledAt: true,
  installments: {
    select: { dueDate: true, amountDue: true, baseAmountDue: true, ...settlementSelect },
    orderBy: { installmentNumber: 'asc' },
  },
} satisfies Prisma.InstallmentPlanSelect;

const lastPaymentSelect = {
  customer: { select: customerSelect },
  paymentDate: true,
  voidedAt: true,
} satisfies Prisma.PaymentSelect;

const receivedPaymentSelect = {
  id: true,
  totalAmount: true,
  baseAmount: true,
  voidedAt: true,
} satisfies Prisma.PaymentSelect;

const activityDebtSelect = {
  branchId:true, branch:{select:{name:true}},
  id: true,
  customer: { select: customerSelect },
  description: true,
  kind: true,
  originalAmount: true,
  baseOriginalAmount: true,
  createdAt: true,
} satisfies Prisma.DebtSelect;

const activityPlanSelect = {
  branchId:true, branch:{select:{name:true}},
  id: true,
  customer: { select: customerSelect },
  description: true,
  totalAmount: true,
  baseTotalAmount: true,
  createdAt: true,
} satisfies Prisma.InstallmentPlanSelect;

const activityPaymentSelect = {
  branchId:true, branch:{select:{name:true}},
  salesOrderId: true,
  id: true,
  customer: { select: customerSelect },
  totalAmount: true,
  baseAmount: true,
  paymentDate: true,
  voidedAt: true,
  reference: true,
} satisfies Prisma.PaymentSelect;

const advanceInclude = { applications: true, refunds: true, payment: { select: { voidedAt: true } },
  customer: { select: customerSelect }, branch: { select: { name: true } } } satisfies Prisma.CustomerAdvanceInclude;
export type MonthlyAdvanceRecord = Prisma.CustomerAdvanceGetPayload<{ include: typeof advanceInclude }>;

export type MonthlyDebtRecord = Prisma.DebtGetPayload<{ select: typeof snapshotDebtSelect }>;
export type MonthlyInstallmentPlanRecord = Prisma.InstallmentPlanGetPayload<{ select: typeof snapshotPlanSelect }>;
export type MonthlyActivityDebtRecord = Prisma.DebtGetPayload<{ select: typeof activityDebtSelect }>;
export type MonthlyActivityPlanRecord = Prisma.InstallmentPlanGetPayload<{ select: typeof activityPlanSelect }>;
export type MonthlyActivityPaymentRecord = Prisma.PaymentGetPayload<{ select: typeof activityPaymentSelect }>;
export type MonthlyLastPaymentRecord = Prisma.PaymentGetPayload<{ select: typeof lastPaymentSelect }>;
export type MonthlyPaymentRecord = Prisma.PaymentGetPayload<{ select: typeof receivedPaymentSelect }>;

export interface MonthlyDebtSnapshotRecordSet {
  advances?: MonthlyAdvanceRecord[];
  debts: MonthlyDebtRecord[];
  plans: MonthlyInstallmentPlanRecord[];
  paymentsThroughCutoff: MonthlyLastPaymentRecord[];
  monthlyPayments: MonthlyPaymentRecord[];
}

export interface LoadMonthlyDebtSnapshotParams {
  search?: string;
  startDate: Date;
  cutoffDate: Date;
  nextDayAfterCutoff: Date;
}

const activityReturnSelect = {
  branchId:true, branch:{select:{name:true}},
  id: true, returnNumber: true, returnDate: true,
  baseReceivableReliefAmount: true, baseRefundableAmount: true, refundMethod: true,
  customer: { select: { id: true, name: true, phone: true } },
} satisfies Prisma.SalesReturnSelect;

export interface MonthlyFinancialActivityRecordSet {
  advances?: MonthlyAdvanceRecord[];
  advanceRefundVouchers?: Array<{ baseUsd: Prisma.Decimal }>;
  returns: Prisma.SalesReturnGetPayload<{ select: typeof activityReturnSelect }>[];
  debts: MonthlyActivityDebtRecord[];
  plans: MonthlyActivityPlanRecord[];
  payments: MonthlyActivityPaymentRecord[];
}

export interface LoadMonthlyFinancialActivityParams {
  customerId?: string;
  startDate: Date;
  endDate: Date;
  nextDayAfterEnd: Date;
  // Wall-clock UTC instants of the business-day window, for filtering
  // timestamp columns (createdAt). Falls back to UTC-midnight boundaries
  // when omitted, to keep older callers behaviour-compatible.
  startInstantUtc?: Date;
  endInstantExclusiveUtc?: Date;
}

export class MonthlyDebtsRepository {
  static loadSnapshotRecords(
    params: LoadMonthlyDebtSnapshotParams, scope: BranchScope
  ): Promise<MonthlyDebtSnapshotRecordSet> {
    return sharedLoad('monthly-debt-snapshot', [params, scopeKey(scope)], () => this.readSnapshotRecords(params, scope));
  }

  private static async readSnapshotRecords(
    params: LoadMonthlyDebtSnapshotParams, scope: BranchScope
  ): Promise<MonthlyDebtSnapshotRecordSet> {
    const customerWhere = this.customerWhere(params.search);

    const [debts, plans, paymentsThroughCutoff, monthlyPayments, advances] = await Promise.all([
      prisma.debt.findMany({
        where: { ...scopeWhere(scope),
          ...customerWhere,
          createdAt: { lt: params.nextDayAfterCutoff },
        },
        select: snapshotDebtSelect,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.installmentPlan.findMany({
        where: { ...scopeWhere(scope),
          ...customerWhere,
          createdAt: { lt: params.nextDayAfterCutoff },
        },
        select: snapshotPlanSelect,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.payment.findMany({
        where: { ...scopeWhere(scope),
          ...customerWhere,
          paymentDate: { lte: params.cutoffDate },
        },
        select: lastPaymentSelect,
        orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      }),
      prisma.payment.findMany({
        where: { ...scopeWhere(scope),
          ...(params.search ? customerWhere : { OR: [{ customerId: null }, customerWhere] }),
          paymentDate: { gte: params.startDate, lte: params.cutoffDate },
        },
        select: receivedPaymentSelect,
        orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.customerAdvance.findMany({ where: { ...scopeWhere(scope), ...customerWhere, businessDate: { lte: params.cutoffDate } }, include: advanceInclude }),
    ]);

    return { debts, plans, paymentsThroughCutoff, monthlyPayments, advances };
  }

  static loadActivityRecords(
    params: LoadMonthlyFinancialActivityParams, scope: BranchScope
  ): Promise<MonthlyFinancialActivityRecordSet> {
    return sharedLoad('monthly-financial-activity', [params, scopeKey(scope)], () => this.readActivityRecords(params, scope));
  }

  private static async readActivityRecords(
    params: LoadMonthlyFinancialActivityParams, scope: BranchScope
  ): Promise<MonthlyFinancialActivityRecordSet> {
    const customerIdWhere = params.customerId ? { customerId: params.customerId } : {};
    const createdAtStart = params.startInstantUtc ?? params.startDate;
    const createdAtEndExclusive = params.endInstantExclusiveUtc ?? params.nextDayAfterEnd;

    const [debts, plans, payments, returns, advances, advanceRefundVouchers] = await Promise.all([
      prisma.debt.findMany({
        where: { ...scopeWhere(scope),
          ...customerIdWhere,
          customer: { deletedAt: null },
          createdAt: { gte: createdAtStart, lt: createdAtEndExclusive },
        },
        select: activityDebtSelect,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.installmentPlan.findMany({
        where: { ...scopeWhere(scope),
          ...customerIdWhere,
          customer: { deletedAt: null },
          createdAt: { gte: createdAtStart, lt: createdAtEndExclusive },
        },
        select: activityPlanSelect,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.payment.findMany({
        where: { ...scopeWhere(scope),
          ...customerIdWhere,
          OR: [{ customerId: null }, { customer: { deletedAt: null } }],
          paymentDate: { gte: params.startDate, lte: params.endDate },
        },
        select: activityPaymentSelect,
        orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.salesReturn.findMany({
        where: { ...scopeWhere(scope),  ...customerIdWhere, returnDate: { gte: params.startDate, lt: params.nextDayAfterEnd } },
        select: activityReturnSelect,
        orderBy: [{ returnDate: 'asc' }, { id: 'asc' }],
      }),
      prisma.customerAdvance.findMany({ where: { ...scopeWhere(scope), ...customerIdWhere, businessDate: { lte: params.endDate } }, include: advanceInclude }),
      prisma.$queryRaw<Array<{ baseUsd: Prisma.Decimal }>>(Prisma.sql`
        SELECT v."baseUsd" FROM treasury_vouchers v
        JOIN customer_advance_refunds r ON r.id::text = v."sourceId"
        JOIN customer_advances a ON a.id = r."advanceId"
        WHERE v."sourceType" = 'CUSTOMER_ADVANCE_REFUND' AND v.type = 'PAYMENT' AND v.status = 'POSTED'
          AND v."branchId" = ANY(${scope.branchIds}::uuid[]) AND r."branchId" = v."branchId" AND a."branchId" = v."branchId"
          AND v."businessDate" >= ${params.startDate} AND v."businessDate" <= ${params.endDate}
          ${params.customerId ? Prisma.sql`AND a."customerId" = ${params.customerId}::uuid` : Prisma.empty}`),
    ]);

    return { debts, plans, payments, returns, advances, advanceRefundVouchers };
  }

  private static customerWhere(search?: string) {
    const trimmedSearch = search?.trim();

    return {
      customer: {
        deletedAt: null,
        ...(trimmedSearch
          ? {
              OR: [
                { name: { contains: trimmedSearch, mode: Prisma.QueryMode.insensitive } },
                { phone: { contains: trimmedSearch, mode: Prisma.QueryMode.insensitive } },
              ],
            }
          : {}),
      },
    } satisfies Pick<Prisma.DebtWhereInput, 'customer'>;
  }
}
