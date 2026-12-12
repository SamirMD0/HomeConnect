import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { prisma } from '../../../lib/prisma';
import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { businessDateStartInstant, businessDateToPrisma, getBusinessTimezone, prismaDateToBusinessDate, timestampToBusinessDate } from '../../financial/domain/business-date';
import { addDays } from '../../dashboard/shared/dashboard-range';
import { getPeriodProfit } from '../shared/period-profit';
import type { ResolvedReportsPeriod } from '../shared/reports-period';

export const MANAGEMENT_PROFIT_LABEL = 'Management report — not the official accounts';
export interface ManagementProfitDetail { id: string; line: string; date: string; label: string; amountUsd: string; route: string; categoryId?: string; estimated?: boolean }

/** Saved-cost sales and COGS come from the existing profit report. Corrections
 * offset their original figure on the reversal business date, preserving earlier periods. */
export async function managementProfit(period: ResolvedReportsPeriod, scope: BranchScope) {
  const from = businessDateToPrisma(period.from), end = businessDateToPrisma(addDays(period.to, 1));
  const scoped = scopeWhere(scope);
  const [profit, expenses, exchanges, paymentFx, advanceFx, returnFx, creditFx, supplierFx] = await Promise.all([
    getPeriodProfit(period, scope),
    prisma.expense.findMany({ where: { ...scoped, businessDate: { lt: end } }, include: { category: true } }),
    prisma.currencyExchange.findMany({ where: { ...scoped, businessDate: { lt: end } } }),
    prisma.paymentAllocation.findMany({ where: { fxDifferenceUsd: { not: null }, payment: { ...scoped, paymentDate: { lt: end } } }, include: { payment: true } }),
    prisma.customerAdvanceApplication.findMany({ where: { ...scoped, fxDifferenceUsd: { not: null }, businessDate: { lt: end } } }),
    prisma.salesReturnReceivableAllocation.findMany({ where: { fxDifferenceUsd: { not: null }, salesReturn: { ...scoped, returnDate: { gte: from, lt: end } } }, include: { salesReturn: true } }),
    prisma.customerCreditApplication.findMany({ where: { customerCredit: scoped, fxDifferenceUsd: { not: null }, appliedAt: { gte: businessDateStartInstant(period.from), lt: businessDateStartInstant(addDays(period.to, 1)) } } }),
    prisma.supplierTransaction.findMany({ where: { ...scoped, type: 'SUPPLIER_PAYMENT', status: 'ACTIVE', fxDifferenceUsd: { not: null }, transactionDate: { gte: from, lt: end } } }),
  ]);
  const reversals = await prisma.treasuryVoucher.findMany({ where: { ...scoped, type: 'REVERSAL', status: 'POSTED', businessDate: { gte: from, lt: end },
    sourceType: { in: ['EXPENSE', 'CURRENCY_EXCHANGE'] } }, select: { sourceType: true, sourceId: true, businessDate: true } });
  const details: ManagementProfitDetail[] = [], categories = new Map<string, { nameEn: string; nameAr: string; amount: Decimal }>();
  const totals = { expenses: new Decimal(0), ownerWithdrawals: new Decimal(0), capitalIn: new Decimal(0), exchangeDifferences: new Decimal(0) };
  const money = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  const inPeriod = (date: Date) => date >= from && date < end;
  const timestampDate = (date: Date) => businessDateToPrisma(timestampToBusinessDate(getBusinessTimezone(), date));
  const reversalDate = (sourceType: string, sourceId: string) => reversals.find(row => row.sourceType === sourceType && row.sourceId === sourceId)?.businessDate;
  const addFx = (id: string, date: Date, amount: Decimal, label: string, route: string) => {
    if (!inPeriod(date)) return;
    totals.exchangeDifferences = totals.exchangeDifferences.plus(amount);
    details.push({ id, line: 'exchangeDifferences', date: prismaDateToBusinessDate(date), label, amountUsd: money(amount), route });
  };
  for (const expense of expenses) {
    const events = [...(inPeriod(expense.businessDate) ? [{ date: expense.businessDate, sign: 1 }] : []),
      ...(reversalDate('EXPENSE', expense.id) ? [{ date: reversalDate('EXPENSE', expense.id)!, sign: -1 }] : [])];
    for (const event of events) {
      const amount = expense.baseUsd.mul(event.sign);
      const line = expense.categoryKind === 'EXPENSE' ? 'expenses' : expense.categoryKind === 'CAPITAL_IN' ? 'capitalIn' : 'ownerWithdrawals';
      totals[line] = totals[line].plus(amount);
      if (line === 'expenses') {
        const category = categories.get(expense.categoryId) ?? { nameEn: expense.category.nameEn, nameAr: expense.category.nameAr, amount: new Decimal(0) };
        category.amount = category.amount.plus(amount); categories.set(expense.categoryId, category);
      }
      details.push({ id: expense.id, line, categoryId: expense.categoryId, date: prismaDateToBusinessDate(event.date), label: `${expense.category.nameEn}${event.sign < 0 ? ' — reversal' : ''}`,
        amountUsd: money(amount), route: `/treasury/expenses?expense=${expense.id}` });
    }
  }
  for (const row of exchanges) {
    addFx(row.id, row.businessDate, row.gainUsd, 'Currency exchange', `/treasury/exchanges?exchange=${row.id}`);
    const date = reversalDate('CURRENCY_EXCHANGE', row.id);
    if (date) addFx(row.id, date, row.gainUsd.negated(), 'Currency exchange reversal', `/treasury/exchanges?exchange=${row.id}`);
  }
  for (const row of paymentFx) {
    addFx(row.id, row.payment.paymentDate, row.fxDifferenceUsd!, 'Customer payment FX', `/payments/${row.paymentId}/receipt`);
    const voided = row.voidedAt ?? row.payment.voidedAt;
    if (voided) addFx(row.id, timestampDate(voided), row.fxDifferenceUsd!.negated(), 'Customer payment FX reversal', `/payments/${row.paymentId}/receipt`);
  }
  for (const row of advanceFx) {
    addFx(row.id, row.businessDate, row.fxDifferenceUsd!, 'Advance application FX', `/customers/${row.customerId}`);
    if (row.voidedAt) addFx(row.id, timestampDate(row.voidedAt), row.fxDifferenceUsd!.negated(), 'Advance application FX reversal', `/customers/${row.customerId}`);
  }
  for (const row of returnFx) addFx(row.id, row.salesReturn.returnDate, row.fxDifferenceUsd!, 'Return allocation FX', `/sales-orders/${row.salesReturn.salesOrderId}`);
  for (const row of creditFx) addFx(row.id, timestampDate(row.appliedAt), row.fxDifferenceUsd!, 'Return credit application FX', `/customers/${row.customerId}`);
  // Paying less than the opening liability is a gain: supplier cash differences
  // have the opposite profit sign to customer receipts.
  for (const row of supplierFx) addFx(row.id, row.transactionDate, row.fxDifferenceUsd!.negated(), 'Supplier payment FX', `/suppliers/${row.supplierId}`);
  const lossIds = profit.losses.rows.map(row => row.id);
  const [lossMovements, lossReturns, lossAdjustments] = lossIds.length ? await Promise.all([
    prisma.stockMovement.findMany({ where: { id: { in: lossIds } }, select: { id: true, createdAt: true } }),
    prisma.salesReturnItem.findMany({ where: { id: { in: lossIds } }, select: { id: true, recoveredAt: true, salesReturn: { select: { returnDate: true } } } }),
    prisma.inventoryCostAdjustment.findMany({ where: { id: { in: lossIds } }, select: { id: true, createdAt: true } }),
  ]) : [[], [], []];
  for (const loss of profit.losses.rows) {
    const returned = lossReturns.find(row => row.id === loss.id);
    const timestamp = loss.kind === 'DAMAGED_RETURN_RECOVERY' ? returned?.recoveredAt
      : [...lossMovements, ...lossAdjustments].find(row => row.id === loss.id)?.createdAt;
    const date = timestamp ? prismaDateToBusinessDate(timestampDate(timestamp)) : returned ? prismaDateToBusinessDate(returned.salesReturn.returnDate) : '';
    details.push({ id: loss.id, line: 'losses', date, label: loss.kind, amountUsd: loss.amountUsd,
      route: `/reports/profit?period=custom&from=${period.from}&to=${period.to}`, estimated: loss.costBasis !== 'ACTUAL' });
  }
  const writeOffs = await prisma.staffShortageWriteOff.findMany({ where: { ...scoped, businessDate: { gte: from, lt: end } } });
  for (const row of writeOffs) details.push({ id: row.id, line: 'losses', date: prismaDateToBusinessDate(row.businessDate), label: 'Staff shortage written off',
    amountUsd: row.baseUsd.toFixed(2), route: '/treasury?tab=shortages&includeSettled=true' });
  const staffShortagesWrittenOff = writeOffs.reduce((sum, row) => sum.plus(row.baseUsd), new Decimal(0));
  const losses = new Decimal(profit.losses.totalLossUsd).plus(staffShortagesWrittenOff);
  const netProfit = new Decimal(profit.grossProfit).minus(losses).minus(totals.expenses).plus(totals.exchangeDifferences);
  const summary = { netSales: profit.netSales, costOfGoods: profit.costOfGoods, grossProfit: profit.grossProfit, losses: money(losses),
    ...Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, money(value)])), netProfit: money(netProfit),
    staffShortagesWrittenOff: money(staffShortagesWrittenOff), costBasis: profit.costBasis, estimatedLineCount: profit.estimatedLineCount, estimatedLossLineCount: profit.losses.estimatedLineCount, estimatedSalesValue: profit.estimatedSalesValue, productsWithoutCost: profit.productsWithoutCost };
  const line = (key: string, label: string, labelAr: string, amount: string, detailRoute = `?line=${key}`, belowProfit = false) =>
    ({ key, label, labelAr, amountUsd: amount, detailRoute, belowProfit, estimated: (['netSales', 'costOfGoods', 'grossProfit', 'netProfit'].includes(key) && profit.costBasis !== 'ACTUAL')
      || (['losses', 'netProfit'].includes(key) && profit.losses.estimatedLineCount > 0) });
  const rows = [line('netSales', 'Net sales (ex VAT)', 'صافي المبيعات دون الضريبة', profit.netSales, '/reports/profit'),
    line('costOfGoods', 'Cost of goods', 'تكلفة البضاعة', profit.costOfGoods, '/reports/profit'),
    line('grossProfit', 'Gross profit', 'مجمل الربح', profit.grossProfit, '/reports/profit'),
    line('losses', 'Losses', 'الخسائر', money(losses)),
    ...[...categories].map(([id, category]) => line(`category:${id}`, category.nameEn, category.nameAr, money(category.amount), `?line=expenses&category=${id}`)),
    line('expenses', 'Total expenses', 'إجمالي المصاريف', money(totals.expenses)),
    line('exchangeDifferences', 'Exchange-rate differences', 'فروقات سعر الصرف', money(totals.exchangeDifferences)),
    line('netProfit', 'Net profit', 'صافي الربح', money(netProfit)),
    line('ownerWithdrawals', 'Owner withdrawals', 'سحوبات المالك', money(totals.ownerWithdrawals), '?line=ownerWithdrawals', true),
    line('capitalIn', 'Owner capital added', 'رأس مال مضاف', money(totals.capitalIn), '?line=capitalIn', true)];
  return { label: MANAGEMENT_PROFIT_LABEL, labelAr: 'تقرير إداري — ليس الحسابات الرسمية', currency: 'USD' as const, branchScope: { ...scope },
    salesBasis: 'EX_VAT_EXISTING_PROFIT_REPORT', costBasis: profit.costBasis, summary, rows, details,
    categories: [...categories].map(([id, value]) => ({ id, nameEn: value.nameEn, nameAr: value.nameAr, amountUsd: money(value.amount) })),
    parity: { netSales: profit.netSales, costOfGoods: profit.costOfGoods },
    fxBasis: 'Saved new allocation differences; historical NULL snapshots are excluded. Supplier payment differences use the opposite profit sign.' };
}
