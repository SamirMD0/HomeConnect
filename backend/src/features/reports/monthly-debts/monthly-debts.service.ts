import { branchFields } from '../../branches/branch-breakdown';
import { settlementCredits, summarizeAdvances } from '../../financial/domain/settlement-credits';
import { withBranchBreakdown, } from '../../branches/branch-breakdown';
import { type BranchScope } from '../../branches/branch-scope';
import { Decimal } from '@prisma/client/runtime/library';
import { Currency, DebtKind } from '@prisma/client';
import {
  businessDateStartInstant,
  businessDateToPrisma,
  compareBusinessDates,
  moneyToApiString,
  parseBusinessDate,
  prismaDateToBusinessDate,
  splitBusinessDate,
  subtractMoney,
  sumMoney,
  toBaseAmount,
  ZERO_MONEY,
  getBusinessTimezone, timestampToBusinessDate,
} from '../../financial';
import {
  MonthlyActivityDebtRecord,
  MonthlyActivityPaymentRecord,
  MonthlyActivityPlanRecord,
  MonthlyDebtRecord,
  MonthlyDebtsRepository,
  MonthlyInstallmentPlanRecord,
  MonthlyPaymentRecord,
} from './monthly-debts.repository';
import {
  MonthlyDebtReport,
  MonthlyDebtReportRow,
  MonthlyFinancialActivityItem,
  MonthlyFinancialActivityReport,
} from './monthly-debts.types';
import {
  monthToBusinessRange,
  MonthlyDebtCsvQueryInput,
  MonthlyDebtReportQueryInput,
  MonthlyFinancialActivityQueryInput,
  MonthlyFinancialActivityCsvQueryInput,
} from './monthly-debts.validator';
import { buildCsv } from '../shared/csv';

interface MonthBoundaries {
  month: string;
  startDate: string;
  endDate: string;
  startDatePrisma: Date;
  endDatePrisma: Date;
  nextDayAfterEnd: Date;
  // Wall-clock instants of the business-day window, used to filter timestamp
  // columns (createdAt) so records created in the early morning local hours
  // are attributed to the correct business day. Date-only columns keep
  // using the UTC-midnight fields above.
  startInstantUtc: Date;
  endInstantExclusiveUtc: Date;
}

interface CustomerBucket {
  customer: MonthlyDebtReportRow['customer'];
  singleDebtOutstanding: Decimal;
  installmentPlanOutstanding: Decimal;
  amountDueByCutoff: Decimal;
  overdueAmountAtCutoff: Decimal;
  activeDebtCount: number;
  activePlanCount: number;
  overdueDebtCount: number;
  overdueInstallmentCount: number;
  lastPaymentDate: string | null;
  nextDueDateAfterCutoff: string | null;
}

export class MonthlyDebtsService {
  static async getMonthlyDebtReport(query: MonthlyDebtReportQueryInput, scope: BranchScope) {
    return withBranchBreakdown(scope, scope => this.calculateGetMonthlyDebtReport(query, scope));
  }

  static async calculateGetMonthlyDebtReport(query: MonthlyDebtReportQueryInput, scope: BranchScope): Promise<MonthlyDebtReport> {
    const report = await this.buildMonthlyDebtReport(query, false, this.monthBoundaries(query.month), scope);
    return report;
  }

  static getDebtReportForRange(
    query: MonthlyDebtReportQueryInput,
    from: string,
    to: string, scope: BranchScope
  ): Promise<MonthlyDebtReport> {
    return this.buildMonthlyDebtReport(query, false, this.rangeBoundaries(query.month, from, to), scope);
  }

  static async getMonthlyDebtCsv(query: MonthlyDebtCsvQueryInput, scope: BranchScope) {
    const report = await this.buildMonthlyDebtReport(
      { ...query, page: 1, limit: 10000 },
      true,
      this.monthBoundaries(query.month), scope
    );
    const csv = this.toCsv(report.rows);

    return {
      filename: `monthly-debts-${query.month}.csv`,
      csv,
    };
  }

  static async getMonthlyFinancialActivity(
    query: MonthlyFinancialActivityQueryInput, scope: BranchScope
  ) {
    return withBranchBreakdown(scope, scope => this.calculateGetMonthlyFinancialActivity(query, scope));
  }

  static async calculateGetMonthlyFinancialActivity(
    query: MonthlyFinancialActivityQueryInput, scope: BranchScope
  ): Promise<MonthlyFinancialActivityReport> {
    return this.buildFinancialActivity(query, this.monthBoundaries(query.month), scope);
  }

  static async getMonthlyFinancialActivityCsv(query: MonthlyFinancialActivityCsvQueryInput, scope: BranchScope) {
    const report = await this.buildFinancialActivity(
      { ...query, page: 1, limit: 10000 },
      this.monthBoundaries(query.month), scope
    );
    return {
      filename: `monthly-financial-activity-${query.month}.csv`,
      csv: buildCsv(
        ['Branch', 'Date', 'Customer', 'Phone', 'Type', 'Description', 'Amount'],
        report.items.map((item) => [item.branchName,item.date, item.customer?.name ?? 'Walk-in / زبون عابر', item.customer?.phone ?? '', item.type, item.description, item.amount])
      ),
    };
  }

  static getFinancialActivityForRange(
    query: MonthlyFinancialActivityQueryInput,
    from: string,
    to: string, scope: BranchScope
  ): Promise<MonthlyFinancialActivityReport> {
    return this.buildFinancialActivity(query, this.rangeBoundaries(query.month, from, to), scope);
  }

  private static async buildFinancialActivity(
    query: MonthlyFinancialActivityQueryInput,
    boundaries: MonthBoundaries, scope: BranchScope
  ): Promise<MonthlyFinancialActivityReport> {
    const records = await MonthlyDebtsRepository.loadActivityRecords({
      customerId: query.customerId,
      startDate: boundaries.startDatePrisma,
      endDate: boundaries.endDatePrisma,
      nextDayAfterEnd: boundaries.nextDayAfterEnd,
      startInstantUtc: boundaries.startInstantUtc,
      endInstantExclusiveUtc: boundaries.endInstantExclusiveUtc,
    }, scope);

    const standardDebts = records.debts.filter((debt) => debt.kind !== DebtKind.PREPAID_PURCHASE);
    const validPayments = records.payments.filter((payment) =>
      this.paymentValidAtCutoff(payment, boundaries.nextDayAfterEnd)
    );
    const returns = records.returns ?? [];
    const returnCredits = sumMoney(returns.map((record) => record.baseReceivableReliefAmount));
    const cashRefunds = sumMoney(returns.filter((record) => record.refundMethod === 'CASH_OUT').map((record) => record.baseRefundableAmount));
    const storeCreditIssued = sumMoney(returns.filter((record) => record.refundMethod === 'STORE_CREDIT').map((record) => record.baseRefundableAmount));
    const advanceItems: MonthlyFinancialActivityItem[] = [];
    const inPeriod = (date: string) => date >= boundaries.startDate && date <= boundaries.endDate;
    for (const advance of records.advances ?? []) {
      const receiptDate = prismaDateToBusinessDate(advance.businessDate);
      if (inPeriod(receiptDate) && (!advance.payment?.voidedAt || advance.payment.voidedAt >= boundaries.nextDayAfterEnd)) {
        advanceItems.push({ ...branchFields(advance), id: `${advance.id}:received`, customer: advance.customer, type: 'ADVANCE_RECEIVED',
          date: receiptDate, description: 'Customer advance received', amount: moneyToApiString(advance.baseUsd) });
      }
      for (const application of advance.applications) {
        const date = prismaDateToBusinessDate(application.businessDate), book = application.baseUsd.minus(application.fxDifferenceUsd ?? 0);
        if (inPeriod(date)) advanceItems.push({ ...branchFields(advance), id: application.id, customer: advance.customer, type: 'ADVANCE_APPLIED', date,
          description: 'Customer advance applied', amount: moneyToApiString(book) });
        if (application.voidedAt) {
          const voidDate = timestampToBusinessDate(getBusinessTimezone(), application.voidedAt);
          if (inPeriod(voidDate)) advanceItems.push({ ...branchFields(advance), id: `${application.id}:void`, customer: advance.customer,
            type: 'ADVANCE_APPLIED', date: voidDate, description: 'Advance application reversed', amount: moneyToApiString(book.negated()) });
        }
      }
    }
    const advanceReceived = sumMoney(advanceItems.filter(item => item.type === 'ADVANCE_RECEIVED').map(item => item.amount));
    const advancesApplied = sumMoney(advanceItems.filter(item => item.type === 'ADVANCE_APPLIED').map(item => item.amount));
    const advanceRefunds = sumMoney((records.advanceRefundVouchers ?? []).map(row => row.baseUsd));
    const advanceHeld = summarizeAdvances(records.advances ?? [], boundaries.nextDayAfterEnd).held;
    const items = [
      ...advanceItems,
      ...returns.map((record): MonthlyFinancialActivityItem => ({
        ...branchFields(record), id: record.id, customer: record.customer, type: 'SALES_RETURN',
        date: prismaDateToBusinessDate(record.returnDate), description: record.returnNumber,
        amount: moneyToApiString(subtractMoney(ZERO_MONEY, record.baseReceivableReliefAmount)),
        cashRefundAmount: moneyToApiString(record.refundMethod === 'CASH_OUT' ? record.baseRefundableAmount : ZERO_MONEY),
        storeCreditAmount: moneyToApiString(record.refundMethod === 'STORE_CREDIT' ? record.baseRefundableAmount : ZERO_MONEY),
      })),
      ...standardDebts.map((debt) => this.activityDebtItem(debt)),
      ...records.plans.map((plan) => this.activityPlanItem(plan)),
      ...validPayments.map((payment) => this.activityPaymentItem(payment)),
    ].sort((left, right) => {
      const dateComparison = left.date.localeCompare(right.date);
      if (dateComparison !== 0) return dateComparison;
      return left.id.localeCompare(right.id);
    });

    const newSingleDebtAmount = sumMoney(standardDebts.map((debt) => debt.baseOriginalAmount ?? debt.originalAmount));
    const newInstallmentPlanAmount = sumMoney(records.plans.map((plan) => plan.baseTotalAmount ?? plan.totalAmount));
    const paymentsReceived = sumMoney(validPayments.map((payment) => payment.baseAmount ?? payment.totalAmount));
    const counterReceipts = sumMoney(validPayments.filter((payment) => payment.salesOrderId).map((payment) => payment.baseAmount ?? payment.totalAmount));
    const netFinancialChange = sumMoney([subtractMoney(
      sumMoney([newSingleDebtAmount, newInstallmentPlanAmount]),
      sumMoney([subtractMoney(paymentsReceived, counterReceipts), returnCredits])
    ), advanceReceived, advancesApplied.negated()]);
    const affectedCustomerIds = new Set<string>([
      ...returns.flatMap((record) => record.customer ? [record.customer.id] : []),
      ...standardDebts.map((debt) => debt.customer.id),
      ...records.plans.map((plan) => plan.customer.id),
      ...validPayments.flatMap((payment) => payment.customer ? [payment.customer.id] : []),
      ...advanceItems.flatMap(item => item.customer ? [item.customer.id] : []),
    ]);

    const page = query.page;
    const limit = query.limit;
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const pagedItems = items.slice((page - 1) * limit, page * limit);

    return {
      summary: {
        month: boundaries.month,
        startDate: boundaries.startDate,
        endDate: boundaries.endDate,
        newSingleDebtAmount: moneyToApiString(newSingleDebtAmount),
        newInstallmentPlanAmount: moneyToApiString(newInstallmentPlanAmount),
        paymentsReceived: moneyToApiString(paymentsReceived),
        counterReceipts: moneyToApiString(counterReceipts),
        returnCredits: moneyToApiString(returnCredits),
        cashRefunds: moneyToApiString(cashRefunds),
        storeCreditIssued: moneyToApiString(storeCreditIssued),
        advanceReceived: moneyToApiString(advanceReceived), advancesApplied: moneyToApiString(advancesApplied), advanceHeld,
        advanceRefunds: moneyToApiString(advanceRefunds),
        netCashCollected: moneyToApiString(paymentsReceived.minus(cashRefunds).minus(advanceRefunds)),
        netFinancialChange: moneyToApiString(netFinancialChange),
        debtsCreated: standardDebts.length,
        plansCreated: records.plans.length,
        payments: validPayments.length,
        customerCountAffected: affectedCustomerIds.size,
      },
      items: pagedItems,
      pagination: { page, limit, total, totalPages },
    };
  }

  private static async buildMonthlyDebtReport(
    query: MonthlyDebtReportQueryInput,
    includeCompleteDataset: boolean,
    boundaries: MonthBoundaries, scope: BranchScope
  ): Promise<MonthlyDebtReport> {
    const records = await MonthlyDebtsRepository.loadSnapshotRecords({
      search: query.search,
      startDate: boundaries.startDatePrisma,
      cutoffDate: boundaries.endDatePrisma,
      nextDayAfterCutoff: boundaries.nextDayAfterEnd,
    }, scope);
    const buckets = new Map<string, CustomerBucket>();

    for (const payment of records.paymentsThroughCutoff) {
      if (!payment.customer) continue;
      if (!this.paymentValidAtCutoff(payment, boundaries.nextDayAfterEnd)) continue;
      const bucket = this.getBucket(buckets, payment.customer);
      const paymentDate = prismaDateToBusinessDate(payment.paymentDate);
      if (!bucket.lastPaymentDate || compareBusinessDates(paymentDate, bucket.lastPaymentDate) > 0) {
        bucket.lastPaymentDate = paymentDate;
      }
    }

    for (const debt of records.debts) {
      this.applyDebtToBuckets(buckets, debt, boundaries, query.includeCancelled);
    }

    for (const plan of records.plans) {
      this.applyPlanToBuckets(buckets, plan, boundaries, query.includeCancelled);
    }

    const advances = records.advances ?? [], advanceByCustomer = new Map<string, typeof advances>();
    for (const advance of advances) {
      this.getBucket(buckets, advance.customer);
      advanceByCustomer.set(advance.customerId, [...advanceByCustomer.get(advance.customerId) ?? [], advance]);
    }
    const advanceTotals = summarizeAdvances(advances, boundaries.nextDayAfterEnd);
    const rows = Array.from(buckets.values())
      .map((bucket) => { const held = summarizeAdvances(advanceByCustomer.get(bucket.customer.id) ?? [], boundaries.nextDayAfterEnd);
        return { ...this.bucketToRow(bucket), advanceHeld: held.held, advanceHeldUsd: held.heldUsd }; })
      .filter((row) => query.includeZero || new Decimal(row.totalOutstanding).greaterThan(ZERO_MONEY))
      .filter(
        (row) => !query.overdueOnly || new Decimal(row.overdueAmountAtCutoff).greaterThan(ZERO_MONEY)
      )
      .sort((left, right) => this.compareRows(left, right, query.sortBy, query.sortOrder));

    const summaryRows = rows;
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / query.limit));
    const pageRows = includeCompleteDataset
      ? rows
      : rows.slice((query.page - 1) * query.limit, query.page * query.limit);
    const monthlyPaymentsTotal = this.sumUniqueValidPayments(
      records.monthlyPayments,
      boundaries.nextDayAfterEnd
    );

    return {
      mode: 'SNAPSHOT',
      summary: {
        month: boundaries.month,
        cutoffDate: boundaries.endDate,
        advanceHeld: advanceTotals.held, advanceHeldUsd: advanceTotals.heldUsd,
        customerCount: summaryRows.length,
        totalOutstanding: moneyToApiString(
          sumMoney(summaryRows.map((row) => row.totalOutstanding))
        ),
        singleDebtOutstandingTotal: moneyToApiString(
          sumMoney(summaryRows.map((row) => row.singleDebtOutstanding))
        ),
        installmentPlanOutstandingTotal: moneyToApiString(
          sumMoney(summaryRows.map((row) => row.installmentPlanOutstanding))
        ),
        totalAmountDueByCutoff: moneyToApiString(
          sumMoney(summaryRows.map((row) => row.amountDueByCutoff))
        ),
        totalOverdueAtCutoff: moneyToApiString(
          sumMoney(summaryRows.map((row) => row.overdueAmountAtCutoff))
        ),
        totalPaymentsReceivedDuringMonth: moneyToApiString(monthlyPaymentsTotal),
        customersWithOverdueDebt: summaryRows.filter((row) =>
          new Decimal(row.overdueAmountAtCutoff).greaterThan(ZERO_MONEY)
        ).length,
        customersWithActiveInstallmentPlans: summaryRows.filter((row) => row.activePlanCount > 0)
          .length,
      },
      rows: pageRows,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages,
      },
    };
  }

  private static applyDebtToBuckets(
    buckets: Map<string, CustomerBucket>,
    debt: MonthlyDebtRecord,
    boundaries: MonthBoundaries,
    includeCancelled: boolean
  ) {
    if (debt.kind === DebtKind.PREPAID_PURCHASE) return;
    const cancelledByCutoff = this.cancelledOnOrBeforeCutoff(debt.cancelledAt, boundaries.nextDayAfterEnd);
    if (cancelledByCutoff && !includeCancelled) return;

    const bucket = this.getBucket(buckets, debt.customer);
    if (cancelledByCutoff) return;

    const totalPaidAtCutoff = this.sumValidAllocationsAtCutoff(
      debt.paymentAllocations,
      boundaries.endDate,
      boundaries.nextDayAfterEnd
    );
    const returnCredits = sumMoney(settlementCredits(debt, boundaries.nextDayAfterEnd).map((allocation) => allocation.baseAmount));
    const remaining = this.nonNegative(subtractMoney(debt.baseOriginalAmount ?? debt.originalAmount, sumMoney([totalPaidAtCutoff, returnCredits])));
    if (!remaining.greaterThan(ZERO_MONEY)) return;

    const dueDate = prismaDateToBusinessDate(debt.dueDate);
    bucket.singleDebtOutstanding = sumMoney([bucket.singleDebtOutstanding, remaining]);
    bucket.activeDebtCount += 1;

    if (compareBusinessDates(dueDate, boundaries.endDate) <= 0) {
      bucket.amountDueByCutoff = sumMoney([bucket.amountDueByCutoff, remaining]);
    }
    if (compareBusinessDates(dueDate, boundaries.endDate) < 0) {
      bucket.overdueAmountAtCutoff = sumMoney([bucket.overdueAmountAtCutoff, remaining]);
      bucket.overdueDebtCount += 1;
    }
    if (compareBusinessDates(dueDate, boundaries.endDate) > 0) {
      bucket.nextDueDateAfterCutoff = this.earliestBusinessDate(bucket.nextDueDateAfterCutoff, dueDate);
    }
  }

  private static applyPlanToBuckets(
    buckets: Map<string, CustomerBucket>,
    plan: MonthlyInstallmentPlanRecord,
    boundaries: MonthBoundaries,
    includeCancelled: boolean
  ) {
    const cancelledByCutoff = this.cancelledOnOrBeforeCutoff(plan.cancelledAt, boundaries.nextDayAfterEnd);
    if (cancelledByCutoff && !includeCancelled) return;

    const bucket = this.getBucket(buckets, plan.customer);
    if (cancelledByCutoff) return;

    const totalPaidAtCutoff = sumMoney(
      plan.installments.map((installment) =>
        this.sumValidAllocationsAtCutoff(
          installment.paymentAllocations,
          boundaries.endDate,
          boundaries.nextDayAfterEnd
        )
      )
    );
    const returnedAtCutoff = (installment: MonthlyInstallmentPlanRecord['installments'][number]) => sumMoney(
      settlementCredits(installment, boundaries.nextDayAfterEnd).map((allocation) => allocation.baseAmount)
    );
    const returnCredits = sumMoney(plan.installments.map(returnedAtCutoff));
    const remainingPlanBalance = this.nonNegative(subtractMoney(plan.baseTotalAmount ?? plan.totalAmount, sumMoney([totalPaidAtCutoff, returnCredits])));
    if (!remainingPlanBalance.greaterThan(ZERO_MONEY)) return;

    bucket.installmentPlanOutstanding = sumMoney([
      bucket.installmentPlanOutstanding,
      remainingPlanBalance,
    ]);
    bucket.activePlanCount += 1;

    for (const installment of plan.installments) {
      const installmentPaid = this.sumValidAllocationsAtCutoff(
        installment.paymentAllocations,
        boundaries.endDate,
        boundaries.nextDayAfterEnd
      );
      const remainingInstallment = this.nonNegative(subtractMoney(installment.baseAmountDue ?? installment.amountDue, sumMoney([installmentPaid, returnedAtCutoff(installment)])));
      if (!remainingInstallment.greaterThan(ZERO_MONEY)) continue;

      const dueDate = prismaDateToBusinessDate(installment.dueDate);
      if (compareBusinessDates(dueDate, boundaries.endDate) <= 0) {
        bucket.amountDueByCutoff = sumMoney([bucket.amountDueByCutoff, remainingInstallment]);
      }
      if (compareBusinessDates(dueDate, boundaries.endDate) < 0) {
        bucket.overdueAmountAtCutoff = sumMoney([bucket.overdueAmountAtCutoff, remainingInstallment]);
        bucket.overdueInstallmentCount += 1;
      }
      if (compareBusinessDates(dueDate, boundaries.endDate) > 0) {
        bucket.nextDueDateAfterCutoff = this.earliestBusinessDate(bucket.nextDueDateAfterCutoff, dueDate);
      }
    }
  }

  private static sumValidAllocationsAtCutoff(
    allocations: Array<{
      amount: Decimal;
      paymentAmount: Decimal;
      payment: { paymentDate: Date; voidedAt: Date | null; currency: Currency; exchangeRate: Decimal };
    }>,
    cutoffDate: string,
    nextDayAfterCutoff: Date
  ) {
    return sumMoney(
      allocations
        .filter((allocation) => {
          const paymentDate = prismaDateToBusinessDate(allocation.payment.paymentDate);
          return (
            compareBusinessDates(paymentDate, cutoffDate) <= 0 &&
            this.paymentValidAtCutoff(allocation.payment, nextDayAfterCutoff)
          );
        })
        .map((allocation) => toBaseAmount(
          allocation.paymentAmount ?? allocation.amount,
          allocation.payment.currency ?? Currency.USD,
          allocation.payment.exchangeRate ?? new Decimal(1),
          Decimal.ROUND_HALF_UP
        ))
    );
  }

  private static sumUniqueValidPayments(payments: MonthlyPaymentRecord[], nextDayAfterCutoff: Date) {
    const seen = new Set<string>();
    const validPayments = payments.filter((payment) => {
      if (seen.has(payment.id)) return false;
      seen.add(payment.id);
      return this.paymentValidAtCutoff(payment, nextDayAfterCutoff);
    });

    return sumMoney(validPayments.map((payment) => payment.baseAmount ?? payment.totalAmount));
  }

  private static paymentValidAtCutoff(
    payment: { voidedAt: Date | null },
    nextDayAfterCutoff: Date
  ): boolean {
    return !payment.voidedAt || payment.voidedAt >= nextDayAfterCutoff;
  }

  private static cancelledOnOrBeforeCutoff(cancelledAt: Date | null, nextDayAfterCutoff: Date): boolean {
    return Boolean(cancelledAt && cancelledAt < nextDayAfterCutoff);
  }

  private static bucketToRow(bucket: CustomerBucket): MonthlyDebtReportRow {
    const totalOutstanding = sumMoney([
      bucket.singleDebtOutstanding,
      bucket.installmentPlanOutstanding,
    ]);

    return {
      ...branchFields(bucket.customer),
      customer: {id:bucket.customer.id,name:bucket.customer.name,phone:bucket.customer.phone},
      singleDebtOutstanding: moneyToApiString(bucket.singleDebtOutstanding),
      installmentPlanOutstanding: moneyToApiString(bucket.installmentPlanOutstanding),
      totalOutstanding: moneyToApiString(totalOutstanding),
      amountDueByCutoff: moneyToApiString(bucket.amountDueByCutoff),
      overdueAmountAtCutoff: moneyToApiString(bucket.overdueAmountAtCutoff),
      activeDebtCount: bucket.activeDebtCount,
      activePlanCount: bucket.activePlanCount,
      overdueDebtCount: bucket.overdueDebtCount,
      overdueInstallmentCount: bucket.overdueInstallmentCount,
      lastPaymentDate: bucket.lastPaymentDate,
      nextDueDateAfterCutoff: bucket.nextDueDateAfterCutoff,
    };
  }

  private static getBucket(
    buckets: Map<string, CustomerBucket>,
    customer: MonthlyDebtReportRow['customer']
  ) {
    const existing = buckets.get(customer.id);
    if (existing) return existing;

    const bucket: CustomerBucket = {
      customer,
      singleDebtOutstanding: ZERO_MONEY,
      installmentPlanOutstanding: ZERO_MONEY,
      amountDueByCutoff: ZERO_MONEY,
      overdueAmountAtCutoff: ZERO_MONEY,
      activeDebtCount: 0,
      activePlanCount: 0,
      overdueDebtCount: 0,
      overdueInstallmentCount: 0,
      lastPaymentDate: null,
      nextDueDateAfterCutoff: null,
    };
    buckets.set(customer.id, bucket);
    return bucket;
  }

  private static compareRows(
    left: MonthlyDebtReportRow,
    right: MonthlyDebtReportRow,
    sortBy: MonthlyDebtReportQueryInput['sortBy'],
    sortOrder: MonthlyDebtReportQueryInput['sortOrder']
  ) {
    const direction = sortOrder === 'ASC' ? 1 : -1;
    let comparison = 0;

    if (sortBy === 'CUSTOMER') {
      comparison = left.customer.name.localeCompare(right.customer.name);
    } else if (sortBy === 'OVERDUE') {
      comparison = new Decimal(left.overdueAmountAtCutoff).comparedTo(right.overdueAmountAtCutoff);
    } else if (sortBy === 'LAST_PAYMENT') {
      comparison = (left.lastPaymentDate ?? '').localeCompare(right.lastPaymentDate ?? '');
    } else {
      comparison = new Decimal(left.totalOutstanding).comparedTo(right.totalOutstanding);
    }

    if (comparison === 0) comparison = left.customer.name.localeCompare(right.customer.name);
    if (comparison === 0) comparison = left.customer.id.localeCompare(right.customer.id);
    return comparison * direction;
  }

  private static activityDebtItem(debt: MonthlyActivityDebtRecord): MonthlyFinancialActivityItem {
    return {
      id: debt.id,
      ...branchFields(debt),
      customer: {id:debt.customer.id,name:debt.customer.name,phone:debt.customer.phone},
      type: 'DEBT_CREATED',
      date: prismaDateToBusinessDate(debt.createdAt),
      description: debt.description,
      amount: moneyToApiString(debt.baseOriginalAmount ?? debt.originalAmount),
    };
  }

  private static activityPlanItem(plan: MonthlyActivityPlanRecord): MonthlyFinancialActivityItem {
    return {
      id: plan.id,
      ...branchFields(plan),
      customer: {id:plan.customer.id,name:plan.customer.name,phone:plan.customer.phone},
      type: 'INSTALLMENT_PLAN_CREATED',
      date: prismaDateToBusinessDate(plan.createdAt),
      description: plan.description,
      amount: moneyToApiString(plan.baseTotalAmount ?? plan.totalAmount),
    };
  }

  private static activityPaymentItem(payment: MonthlyActivityPaymentRecord): MonthlyFinancialActivityItem {
    return {
      id: payment.id,
      ...branchFields(payment),
      customer: payment.customer ? {id:payment.customer.id,name:payment.customer.name,phone:payment.customer.phone} : null,
      type: 'PAYMENT_RECEIVED',
      date: prismaDateToBusinessDate(payment.paymentDate),
      description: payment.reference || 'Payment received',
      amount: moneyToApiString(payment.baseAmount ?? payment.totalAmount),
    };
  }

  private static monthBoundaries(month: string): MonthBoundaries {
    const range = monthToBusinessRange(month);
    return this.rangeBoundaries(month, range.startDate, range.endDate);
  }

  private static rangeBoundaries(month: string, from: string, to: string): MonthBoundaries {
    const startDate = parseBusinessDate(from);
    const endDate = parseBusinessDate(to);
    if (startDate > endDate) throw new Error('Report range from must not be after to');

    const nextDayAfterEndBusinessDate = this.nextBusinessDate(endDate);
    return {
      month,
      startDate,
      endDate,
      startDatePrisma: businessDateToPrisma(startDate),
      endDatePrisma: businessDateToPrisma(endDate),
      nextDayAfterEnd: this.nextBusinessDayDate(endDate),
      startInstantUtc: businessDateStartInstant(startDate),
      endInstantExclusiveUtc: businessDateStartInstant(nextDayAfterEndBusinessDate),
    };
  }

  private static nextBusinessDayDate(input: string): Date {
    const { year, month, day } = splitBusinessDate(input);
    return new Date(Date.UTC(year, month - 1, day + 1));
  }

  private static nextBusinessDate(input: string): string {
    const { year, month, day } = splitBusinessDate(input);
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    return prismaDateToBusinessDate(next);
  }

  private static earliestBusinessDate(current: string | null, candidate: string): string {
    if (!current) return candidate;
    return compareBusinessDates(candidate, current) < 0 ? candidate : current;
  }

  private static nonNegative(value: Decimal): Decimal {
    return value.lessThan(ZERO_MONEY) ? ZERO_MONEY : value;
  }

  private static toCsv(rows: MonthlyDebtReportRow[]): string {
    const headers = [
      'Branch',
      'Customer Name',
      'Phone',
      'Single Debt Outstanding',
      'Installment Plan Outstanding',
      'Total Outstanding',
      'Due By Cutoff',
      'Overdue At Cutoff',
      'Active Debt Count',
      'Active Plan Count',
      'Overdue Debt Count',
      'Overdue Installment Count',
      'Last Payment Date',
      'Next Due Date After Cutoff',
    ];
    const body = rows.map((row) => [
      row.branchName,
      row.customer.name,
      row.customer.phone,
      row.singleDebtOutstanding,
      row.installmentPlanOutstanding,
      row.totalOutstanding,
      row.amountDueByCutoff,
      row.overdueAmountAtCutoff,
      String(row.activeDebtCount),
      String(row.activePlanCount),
      String(row.overdueDebtCount),
      String(row.overdueInstallmentCount),
      row.lastPaymentDate ?? '',
      row.nextDueDateAfterCutoff ?? '',
    ]);

    return buildCsv(headers, body);
  }
}
