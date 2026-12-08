import { type BranchScope } from '../../branches/branch-scope';
import { SupplierTransactionDirection, SupplierTransactionType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { summarizeAdvances } from '../../financial/domain/settlement-credits';
import {
  addMoney,
  moneyToApiString,
  parseBusinessDate,
  prismaDateToBusinessDate,
  subtractMoney,
  sumMoney,
  ZERO_MONEY,
  businessDateToPrisma, timestampToBusinessDate, getBusinessTimezone,
} from '../../financial';
import { MonthlyDebtsService } from '../../reports/monthly-debts/monthly-debts.service';
import { addDays, differenceInDays, resolveMonthRange } from '../shared/dashboard-range';
import { MonthEndRepository, type MonthEndOperationalRecords } from './month-end.repository';
import type { MonthEndData, MonthEndMovement, RangeMonthEndData } from './month-end.types';

const DISCLOSURE = {
  en: 'Computed from current records. Retroactive corrections restate closed months.',
  ar: 'محسوبة من السجلات الحالية. التصحيحات بأثر رجعي تعيد بيان الأشهر المغلقة.',
} as const;

export class MonthEndService {
  static get(month: string, scope: BranchScope): Promise<MonthEndData>;
  static get(range: { from: string; to: string }, scope: BranchScope): Promise<RangeMonthEndData>;
  static get(input: string | { from: string; to: string }, scope: BranchScope): Promise<MonthEndData | RangeMonthEndData> {
    return typeof input === 'string' ? this.getMonth(input, scope) : this.getRange(input.from, input.to, scope);
  }

  private static async getMonth(month: string, scope: BranchScope): Promise<MonthEndData> {
    const { from, to } = resolveMonthRange(month);
    const priorMonth = addDays(from, -1).slice(0, 7);
    const query = (value: string, includeZero: boolean) => ({
      month: value,
      mode: 'SNAPSHOT' as const,
      includeZero,
      includeCancelled: false,
      overdueOnly: false,
      page: 1,
      limit: 10_000,
      sortBy: 'OUTSTANDING' as const,
      sortOrder: 'DESC' as const,
    });
    const [openingReport, closingReport, activity, operational] = await Promise.all([
      MonthlyDebtsService.getMonthlyDebtReport(query(priorMonth, false), scope),
      MonthlyDebtsService.getMonthlyDebtReport(query(month, true), scope),
      MonthlyDebtsService.getMonthlyFinancialActivity({ month, page: 1, limit: 10_000 }, scope),
      MonthEndRepository.loadOperationalRecords(scope),
    ]);

    return this.aggregateOperational(
      month,
      operational,
      this.customerMovement(openingReport, closingReport, activity),
      from,
      to
    );
  }

  private static async getRange(fromInput: string, toInput: string, scope: BranchScope): Promise<RangeMonthEndData> {
    const from = parseRangeDate(fromInput);
    const to = parseRangeDate(toInput);
    if (from > to) throw new Error('Month-end range from must not be after to');
    const openingCutoff = addDays(from, -1);
    const snapshotQuery = (month: string, includeZero: boolean) => ({
      month,
      mode: 'SNAPSHOT' as const,
      includeZero,
      includeCancelled: false,
      overdueOnly: false,
      page: 1,
      limit: 10_000,
      sortBy: 'OUTSTANDING' as const,
      sortOrder: 'DESC' as const,
    });
    const [openingReport, closingReport, activity, operational] = await Promise.all([
      MonthlyDebtsService.getDebtReportForRange(
        snapshotQuery(openingCutoff.slice(0, 7), false),
        openingCutoff,
        openingCutoff, scope
      ),
      MonthlyDebtsService.getDebtReportForRange(snapshotQuery(to.slice(0, 7), true), from, to, scope),
      MonthlyDebtsService.getFinancialActivityForRange(
        { month: from.slice(0, 7), page: 1, limit: 10_000 },
        from,
        to, scope
      ),
      MonthEndRepository.loadOperationalRecords(scope),
    ]);
    const result = this.aggregateOperational(
      from.slice(0, 7),
      operational,
      this.customerMovement(openingReport, closingReport, activity),
      from,
      to
    );

    return {
      meta: { from, to },
      disclosure: result.disclosure,
      customers: result.customers,
      suppliers: result.suppliers,
      service: result.service,
      advances: result.advances,
    };
  }

  private static customerMovement(
    openingReport: Awaited<ReturnType<typeof MonthlyDebtsService.getMonthlyDebtReport>>,
    closingReport: Awaited<ReturnType<typeof MonthlyDebtsService.getMonthlyDebtReport>>,
    activity: Awaited<ReturnType<typeof MonthlyDebtsService.getMonthlyFinancialActivity>>
  ): MonthEndData['customers'] {
    const customerMovement = reconcileMovement({
      opening: openingReport.summary.totalOutstanding,
      newAmount: sumMoney([
        activity.summary.newSingleDebtAmount,
        activity.summary.newInstallmentPlanAmount,
      ]),
      collected: activity.summary.paymentsReceived,
      nonReceivableCollected: activity.summary.counterReceipts ?? '0.00',
      returnCredits: activity.summary.returnCredits ?? '0.00',
      closing: closingReport.summary.totalOutstanding,
    });
    const overdue = closingReport.rows.filter((row) =>
      new Decimal(row.overdueAmountAtCutoff).greaterThan(ZERO_MONEY)
    );
    const withDebt = closingReport.rows.filter(
      (row) =>
        new Decimal(row.totalOutstanding).greaterThan(ZERO_MONEY) &&
        new Decimal(row.overdueAmountAtCutoff).equals(ZERO_MONEY)
    );
    const fullyPaid = closingReport.rows.filter((row) =>
      new Decimal(row.totalOutstanding).equals(ZERO_MONEY)
    );
    return {
      ...customerMovement,
      withDebt: withDebt.length,
      fullyPaid: fullyPaid.length,
      overdue: overdue.length,
    };
  }

  static aggregateOperational(
    month: string,
    records: MonthEndOperationalRecords,
    customers: MonthEndData['customers'],
    from = resolveMonthRange(month).from,
    to = resolveMonthRange(month).to
  ): MonthEndData {
    const supplierAtOpening = supplierBalancesAt(records, addDays(from, -1));
    const advanceMovement = advanceRollForward(records.advances ?? [], from, to);
    const customerMovement = reconcileMovement({ opening: customers.opening, newAmount: customers.newAmount, collected: customers.collected,
      nonReceivableCollected: customers.nonReceivableCollected, returnCredits: customers.returnCredits, closing: customers.closing,
      advanceReceived: advanceMovement.receivedForReceivables, advancesApplied: advanceMovement.appliedToReceivables });
    const supplierAtClosing = supplierBalancesAt(records, to);
    const monthTransactions = records.supplierTransactions.filter((record) =>
      inRange(prismaDateToBusinessDate(record.transactionDate), from, to)
    );
    const supplierMovement = reconcileMovement({
      opening: sumMoney([...supplierAtOpening.values()].filter(positive)),
      newAmount: sumMoney(
        monthTransactions
          .filter((record) => record.type === SupplierTransactionType.SUPPLIER_DEBT)
          .map((record) => record.amount)
      ),
      collected: sumMoney(
        monthTransactions
          .filter((record) => record.type === SupplierTransactionType.SUPPLIER_PAYMENT)
          .map((record) => record.amount)
      ),
      closing: sumMoney([...supplierAtClosing.values()].filter(positive)),
    });

    const opened = records.serviceJobs.filter((job) =>
      inRange(prismaDateToBusinessDate(job.serviceCreatedDate), from, to)
    );
    const completed = records.serviceJobs.filter(
      (job) => job.completedAt && inRange(job.completedAt.toISOString().slice(0, 10), from, to)
    );
    const cancelled = records.serviceJobs.filter(
      (job) => job.cancelledAt && inRange(job.cancelledAt.toISOString().slice(0, 10), from, to)
    );
    const pendingAtClose = records.serviceJobs.filter((job) => {
      const created = prismaDateToBusinessDate(job.serviceCreatedDate);
      return created <= to && (!job.completedAt || job.completedAt.toISOString().slice(0, 10) > to) && (!job.cancelledAt || job.cancelledAt.toISOString().slice(0, 10) > to);
    });
    const averageDaysOpen = pendingAtClose.length
      ? Math.round(
          pendingAtClose.reduce(
            (sum, job) => sum + Math.max(0, differenceInDays(prismaDateToBusinessDate(job.serviceCreatedDate), to)),
            0
          ) / pendingAtClose.length
        )
      : 0;

    return {
      month,
      disclosure: DISCLOSURE,
      customers: { ...customers, ...customerMovement },
      advances: advanceMovement.view,
      suppliers: {
        ...supplierMovement,
        withBalance: [...supplierAtClosing.values()].filter(positive).length,
      },
      service: {
        opened: opened.length,
        completed: completed.length,
        pending: pendingAtClose.length,
        cancelled: cancelled.length,
        netOpen: opened.length - completed.length - cancelled.length,
        averageDaysOpen,
      },
    };
  }
}

function parseRangeDate(value: string): string {
  return parseBusinessDate(value);
}

export function reconcileMovement(input: {
  opening: string | Decimal;
  newAmount: string | Decimal;
  collected: string | Decimal;
  closing: string | Decimal;
  nonReceivableCollected?: string | Decimal;
  returnCredits?: string | Decimal;
  advanceReceived?: string | Decimal;
  advancesApplied?: string | Decimal;
}): MonthEndMovement {
  const nonReceivableCollected = new Decimal(input.nonReceivableCollected?.toString() ?? '0');
  const returnCredits = new Decimal(input.returnCredits?.toString() ?? '0');
  const advanceReceived = new Decimal(input.advanceReceived?.toString() ?? '0'), advancesApplied = new Decimal(input.advancesApplied?.toString() ?? '0');
  const expectedBeforeAdjustments = subtractMoney(addMoney(subtractMoney(addMoney(subtractMoney(addMoney(input.opening, input.newAmount), input.collected), nonReceivableCollected), returnCredits), advanceReceived), advancesApplied);
  const adjustments = subtractMoney(input.closing, expectedBeforeAdjustments);
  const reconciledClosing = addMoney(expectedBeforeAdjustments, adjustments);
  const closing = new Decimal(input.closing.toString());
  return {
    opening: moneyToApiString(input.opening),
    newAmount: moneyToApiString(input.newAmount),
    collected: moneyToApiString(input.collected),
    ...(!advanceReceived.eq(0) ? { advanceReceived: moneyToApiString(advanceReceived) } : {}),
    ...(!advancesApplied.eq(0) ? { advancesApplied: moneyToApiString(advancesApplied) } : {}),
    ...(nonReceivableCollected.greaterThan(0) ? { nonReceivableCollected: moneyToApiString(nonReceivableCollected) } : {}),
    ...(returnCredits.greaterThan(0) ? { returnCredits: moneyToApiString(returnCredits) } : {}),
    adjustments: moneyToApiString(adjustments),
    closing: moneyToApiString(closing),
    reconciled: reconciledClosing.equals(closing),
  };
}

function supplierBalancesAt(records: MonthEndOperationalRecords, cutoff: string): Map<string, Decimal> {
  const values = new Map<string, Decimal>();
  for (const record of records.supplierTransactions) {
    if (!record.supplier.isActive || prismaDateToBusinessDate(record.transactionDate) > cutoff) continue;
    const current = values.get(record.supplierId) ?? ZERO_MONEY;
    values.set(
      record.supplierId,
      record.direction === SupplierTransactionDirection.INCREASE_OWED
        ? addMoney(current, record.amount)
        : subtractMoney(current, record.amount)
    );
  }
  return values;
}

function advanceRollForward(rows: MonthEndOperationalRecords['advances'], from: string, to: string) {
  const opening = summarizeAdvances(rows, businessDateToPrisma(from));
  const next = businessDateToPrisma(to); next.setUTCDate(next.getUTCDate() + 1);
  const closing = summarizeAdvances(rows, next), zero = () => ({ USD: new Decimal(0), LBP: new Decimal(0) });
  const received = zero(), applied = zero(), refunded = zero(), reversed = zero();
  let receivedForReceivables = new Decimal(0), appliedToReceivables = new Decimal(0);
  const timestampInPeriod = (date: Date) => inRange(timestampToBusinessDate(getBusinessTimezone(), date), from, to);
  for (const row of rows) {
    if (inRange(prismaDateToBusinessDate(row.businessDate), from, to)) {
      received[row.currency] = received[row.currency].plus(row.amountReceived);
      if (!row.payment?.voidedAt || row.payment.voidedAt >= next) receivedForReceivables = receivedForReceivables.plus(row.baseUsd);
    }
    if (row.payment?.voidedAt && timestampInPeriod(row.payment.voidedAt)) reversed[row.currency] = reversed[row.currency].plus(row.amountReceived);
    for (const app of row.applications) {
      const book = app.baseUsd.minus(app.fxDifferenceUsd ?? 0);
      if (inRange(prismaDateToBusinessDate(app.businessDate), from, to)) {
        applied[row.currency] = applied[row.currency].plus(app.advanceAmount); appliedToReceivables = appliedToReceivables.plus(book);
      }
      if (app.voidedAt && timestampInPeriod(app.voidedAt)) {
        applied[row.currency] = applied[row.currency].minus(app.advanceAmount); appliedToReceivables = appliedToReceivables.minus(book);
      }
    }
    for (const refund of row.refunds) if (inRange(prismaDateToBusinessDate(refund.businessDate), from, to)) refunded[row.currency] = refunded[row.currency].plus(refund.amount);
  }
  const plain = (value: ReturnType<typeof zero>) => ({ USD: value.USD.toFixed(2), LBP: value.LBP.toFixed(0) });
  const reconciled = (['USD', 'LBP'] as const).every(currency => new Decimal(opening.held[currency]).plus(received[currency]).minus(applied[currency])
    .minus(refunded[currency]).minus(reversed[currency]).eq(closing.held[currency]));
  return { receivedForReceivables, appliedToReceivables, view: { opening: opening.held, received: plain(received), applied: plain(applied),
    refunded: plain(refunded), reversed: plain(reversed), closing: closing.held, openingUsd: opening.heldUsd, closingUsd: closing.heldUsd, reconciled } };
}

function positive(value: Decimal): boolean {
  return value.greaterThan(ZERO_MONEY);
}

function inRange(value: string, from: string, to: string): boolean {
  return value >= from && value <= to;
}
