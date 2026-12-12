import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';

const customerSelect = {
  branchId:true, branch:{select:{name:true}},
  id: true,
  name: true,
  phone: true,
} satisfies Prisma.CustomerSelect;

const allocationPaymentSelect = {
  id: true,
  paymentDate: true,
  totalAmount: true,
  baseAmount: true,
  currency: true,
  exchangeRate: true,
  voidedAt: true,
} satisfies Prisma.PaymentSelect;

const debtInclude = {
  customer: { select: customerSelect },
  returnAllocations: { include: { salesReturn: { select: { returnDate: true } } } }, advanceApplications: true,
  paymentAllocations: {
    include: {
      payment: { select: allocationPaymentSelect },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.DebtInclude;

const planInclude = {
  customer: { select: customerSelect },
  installments: {
    include: {
      returnAllocations: { include: { salesReturn: { select: { returnDate: true } } } }, advanceApplications: true,
      paymentAllocations: {
        include: {
          payment: { select: allocationPaymentSelect },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: { installmentNumber: 'asc' },
  },
} satisfies Prisma.InstallmentPlanInclude;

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

export type MonthlyDebtRecord = Prisma.DebtGetPayload<{ include: typeof debtInclude }>;
export type MonthlyInstallmentPlanRecord = Prisma.InstallmentPlanGetPayload<{ include: typeof planInclude }>;
export type MonthlyActivityDebtRecord = Prisma.DebtGetPayload<{ select: typeof activityDebtSelect }>;
export type MonthlyActivityPlanRecord = Prisma.InstallmentPlanGetPayload<{ select: typeof activityPlanSelect }>;
export type MonthlyActivityPaymentRecord = Prisma.PaymentGetPayload<{ select: typeof activityPaymentSelect }>;
export type MonthlyPaymentRecord = Prisma.PaymentGetPayload<{ select: typeof activityPaymentSelect }>;

export interface MonthlyDebtSnapshotRecordSet {
  advances?: MonthlyAdvanceRecord[];
  debts: MonthlyDebtRecord[];
  plans: MonthlyInstallmentPlanRecord[];
  paymentsThroughCutoff: MonthlyPaymentRecord[];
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
  static async loadSnapshotRecords(
    params: LoadMonthlyDebtSnapshotParams, scope: BranchScope
  ): Promise<MonthlyDebtSnapshotRecordSet> {
    const customerWhere = this.customerWhere(params.search);

    const [debts, plans, paymentsThroughCutoff, monthlyPayments, advances] = await Promise.all([
      prisma.debt.findMany({
        where: { ...scopeWhere(scope),
          ...customerWhere,
          createdAt: { lt: params.nextDayAfterCutoff },
        },
        include: { ...debtInclude, branch: {select:{name:true}} },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.installmentPlan.findMany({
        where: { ...scopeWhere(scope),
          ...customerWhere,
          createdAt: { lt: params.nextDayAfterCutoff },
        },
        include: { ...planInclude, branch: {select:{name:true}} },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.payment.findMany({
        where: { ...scopeWhere(scope),
          ...customerWhere,
          paymentDate: { lte: params.cutoffDate },
        },
        select: activityPaymentSelect,
        orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      }),
      prisma.payment.findMany({
        where: { ...scopeWhere(scope),
          ...(params.search ? customerWhere : { OR: [{ customerId: null }, customerWhere] }),
          paymentDate: { gte: params.startDate, lte: params.cutoffDate },
        },
        select: activityPaymentSelect,
        orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.customerAdvance.findMany({ where: { ...scopeWhere(scope), ...customerWhere, businessDate: { lte: params.cutoffDate } }, include: advanceInclude }),
    ]);

    return { debts, plans, paymentsThroughCutoff, monthlyPayments, advances };
  }

  static async loadActivityRecords(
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
