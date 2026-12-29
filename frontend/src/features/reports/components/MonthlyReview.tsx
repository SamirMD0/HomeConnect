import {
  Banknote,
  Boxes,
  CircleDollarSign,
  PackageSearch,
  ReceiptText,
  ShoppingCart,
  Truck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ReportExportActions } from './ReportExportActions';
import { RefreshFailed } from '../../../components/ui/RefreshFailed';
import { Link } from 'react-router-dom';
import { DebtAgeDistributionChart } from '../../dashboard/components/charts/DebtAgeDistributionChart';
import { CollectionsVsDebtChart } from '../../dashboard/components/charts/CollectionsVsDebtChart';
import { SalesByDayChart } from '../../dashboard/components/charts/SalesByDayChart';
import { SalesPaymentStatusDonut } from '../../dashboard/components/charts/SalesPaymentStatusDonut';
import { TopDebtorsChart } from '../../dashboard/components/charts/TopDebtorsChart';
import { TopProductsSoldChart } from '../../dashboard/components/charts/TopProductsSoldChart';
import { StatCard } from '../../dashboard/components/StatCard';
import { AlertsCenter } from '../../dashboard/components/sections/AlertsCenter';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { useMonthlyReview } from '../hooks/useMonthlyReview';
import { monthlyReviewApi } from '../api/monthly-review.api';
import type {
  MonthlyReviewData,
  MonthlyReviewMovement,
  MonthlyReviewQuery,
  MonthlyReviewResponse,
} from '../types/monthly-review.types';
import { ReportEmptyState, ReportErrorState, ReportLoadingState } from './ReportStates';
import { named } from '../report-labels';
import { ReportPeriodSelector } from './ReportPeriodSelector';
import { TopSupplierBalancesChart } from './ReportCharts';
import { BranchBreakdownTable, type WithBranchBreakdown } from '../../branches/scope/BranchBreakdownTable';
import { PeriodProfitSection } from './CostReportNotes';
import { CostReportMetadata } from './CostReportMetadata';

type ReviewEnvelope = Omit<MonthlyReviewResponse, 'success'>;

export function MonthlyReview({ value, onChange, branch, onAppBranch }: {
  /** The page keeps the dates in its address; without it they are kept here. */
  value?: MonthlyReviewQuery;
  onChange?: (value: MonthlyReviewQuery) => void;
  branch?: ReactNode;
  onAppBranch?: () => void;
} = {}) {
  const [own, setOwn] = useState<MonthlyReviewQuery>({ period: 'thisMonth' });
  const period = value ?? own;
  const setPeriod = onChange ?? setOwn;
  const review = useMonthlyReview(period);
  const previousPeriod: MonthlyReviewQuery = {
    period: 'custom',
    from: review.data?.meta.previousFrom,
    to: review.data?.meta.previousTo,
    breakdown: 'none',
    ...(period.branchId ? { branchId: period.branchId } : {}),
  };
  const comparison = useMonthlyReview(previousPeriod, Boolean(review.data));
  const incompleteCustom = period.period === 'custom' && (!period.from || !period.to);

  const backwards = period.period === 'custom' && Boolean(period.from && period.to && period.from > period.to);

  const exportCsv = async () => {
    const blob = await monthlyReviewApi.exportCsv(period);
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `monthly-review-${review.data?.meta.from ?? 'report'}-to-${review.data?.meta.to ?? 'report'}.csv`;
    anchor.click();
    window.URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <ReportExportActions onExportCsv={!incompleteCustom && !backwards && review.data ? exportCsv : undefined} />
      <ReportPeriodSelector
        value={period}
        onChange={setPeriod}
        onRefresh={() => {
          void review.refetch();
          if (comparison.data) void comparison.refetch();
        }}
        isRefreshing={review.isFetching || comparison.isFetching}
        generatedAt={review.data?.meta.generatedAt}
        branch={branch}
      />

      {backwards ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          Correct the dates to load the review / صحّح التاريخين لعرض المراجعة
        </div>
      ) : incompleteCustom ? (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-5 text-sm text-blue-900">
          Select both dates to load the custom review / اختر التاريخين لعرض المراجعة
        </div>
      ) : review.isLoading && !review.data ? (
        <ReportLoadingState bilingual />
      ) : !review.data ? (
        <ReportErrorState bilingual onAppBranch={onAppBranch} error={review.error} onRetry={() => void review.refetch()} />
      ) : isMonthlyReviewEmpty(review.data.data) ? (
        <>
          <ReviewPeriodHeader review={review.data} />
          <ReportEmptyState bilingual />
        </>
      ) : (
        <>
          {review.isError && <RefreshFailed onRetry={() => void review.refetch()} />}
          <MonthlyReviewContent
            review={review.data}
            comparison={comparison.data}
            comparisonUnavailable={comparison.isError}
            onRetryComparison={() => void comparison.refetch()}
          />
        </>
      )}
    </div>
  );
}

export function MonthlyReviewContent({
  review,
  comparison,
  comparisonUnavailable = false,
  onRetryComparison,
}: {
  review: ReviewEnvelope;
  comparison?: ReviewEnvelope;
  comparisonUnavailable?: boolean;
  onRetryComparison?: () => void;
}) {
  const { data } = review;
  return (
    <div className="space-y-6">
      <ReviewPeriodHeader review={review} />

      {data.sales.profit && <PeriodProfitSection profit={data.sales.profit} />}
      {data.sales.profit && <CostReportMetadata from={review.meta.from} to={review.meta.to} scope={review.meta.branchScope} basis={data.sales.profit.costBasis} />}

      <section aria-labelledby="monthly-review-headline">
        <h2 id="monthly-review-headline" className="sr-only">Monthly review headline / أرقام المراجعة الشهرية</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard title={named('Sales')} value={formatMoney(data.sales.totalAmount)} icon={<ShoppingCart className="h-5 w-5" />} color="info" />
          <StatCard title={named('Paid')} value={formatMoney(data.sales.paidAmount)} icon={<Banknote className="h-5 w-5" />} color="success" />
          <StatCard title={named('Unpaid')} value={formatMoney(data.sales.unpaidAmount)} icon={<CircleDollarSign className="h-5 w-5" />} color="warning" />
          <StatCard title={named('Returns')} value={formatMoney(data.sales.returnsAmount ?? '0.00')} icon={<ReceiptText className="h-5 w-5" />} color="warning" />
          <StatCard title={named('Net sales')} value={formatMoney(data.sales.netSalesAmount ?? data.sales.totalAmount)} icon={<ShoppingCart className="h-5 w-5" />} color="info" />
          <StatCard title={named('Cash refunds')} value={formatMoney(data.sales.cashRefunds ?? '0.00')} icon={<Banknote className="h-5 w-5" />} color="info" />
          <StatCard title={named('Store credit issued')} value={formatMoney(data.sales.storeCreditIssued ?? '0.00')} icon={<ReceiptText className="h-5 w-5" />} color="warning" />
          <StatCard title={named('Orders')} value={data.sales.orderCount} icon={<ReceiptText className="h-5 w-5" />} color="primary" />
          <StatCard title={named('New customers')} value={data.customers.newCustomers} icon={<UserPlus className="h-5 w-5" />} color="warning" />
        </div>
      </section>

      <BranchBreakdownTable<MonthlyReviewData>
        title={named('By branch')}
        description="This period's sales per branch, in USD. / مبيعات الفترة لكل فرع بالدولار."
        total={data}
        rows={(data as WithBranchBreakdown<MonthlyReviewData>).branchBreakdown}
        metrics={[
          { label: named('Sales'), numeric: true, value: (figures) => formatMoney(figures.sales.totalAmount) },
          { label: named('Paid'), numeric: true, value: (figures) => formatMoney(figures.sales.paidAmount) },
          { label: named('Unpaid'), numeric: true, value: (figures) => formatMoney(figures.sales.unpaidAmount) },
          { label: named('Returns'), numeric: true, value: (figures) => formatMoney(figures.sales.returnsAmount ?? '0.00') },
          { label: named('Orders'), numeric: true, value: (figures) => figures.sales.orderCount },
        ]}
      />

      <section className="rounded-xl border border-slate-200 bg-white p-4" aria-labelledby="monthly-review-comparison">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 id="monthly-review-comparison" className="text-lg font-semibold text-slate-900">Period comparison / مقارنة الفترات</h2>
            <p className="text-xs text-slate-500">The chosen period beside the one just before it. / الفترة المختارة مقابل الفترة التي سبقتها.</p>
          </div>
          {comparison ? <span className="text-xs text-slate-500">Previous / السابقة: <bdi dir="ltr">{comparison.meta.from} → {comparison.meta.to}</bdi></span> : comparisonUnavailable ? <span role="alert" className="text-xs text-amber-800">Previous period unavailable / تعذّر تحميل الفترة السابقة {onRetryComparison && <button type="button" onClick={onRetryComparison} className="min-h-11 px-1 font-semibold underline print:hidden">Retry / أعد المحاولة</button>}</span> : <span className="text-xs text-slate-400">Loading previous period… / جارٍ تحميل الفترة السابقة…</span>}
        </div>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <MetricComparisonTable title="Sales" rows={[
            ['Total sales', data.sales.totalAmount, comparison?.data.sales.totalAmount, true],
            ['Paid', data.sales.paidAmount, comparison?.data.sales.paidAmount, true],
            ['Unpaid', data.sales.unpaidAmount, comparison?.data.sales.unpaidAmount, true],
            ['Average order', data.sales.averageOrderValue, comparison?.data.sales.averageOrderValue, true],
            ['Orders', String(data.sales.orderCount), comparison ? String(comparison.data.sales.orderCount) : undefined, false],
          ]} />
          <MovementComparison title="Customers" current={data.customers.movement} previous={comparison?.data.customers.movement} />
          <MovementComparison title="Suppliers" current={data.suppliers.movement} previous={comparison?.data.suppliers.movement} />
        </div>
      </section>

      {(data.sales.salesByDay.length > 0
        || data.sales.topProducts.length > 0
        || data.sales.paymentStatusDistribution.length > 0
        || data.customers.operationalSnapshot.ageDistribution.length > 0
        || data.customers.operationalSnapshot.topDebtors.length > 0
        || data.suppliers.operationalSnapshot.topBalances.length > 0
        || Boolean(comparison)) && (
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-2" aria-label="Monthly review charts">
          {comparison && <CollectionsVsDebtChart data={[
            { bucket: `${comparison.meta.from} – ${comparison.meta.to}`, collected: comparison.data.customers.movement.collected, newDebt: comparison.data.customers.movement.newAmount },
            { bucket: `${review.meta.from} – ${review.meta.to}`, collected: data.customers.movement.collected, newDebt: data.customers.movement.newAmount },
          ]} />}
          {data.sales.salesByDay.length > 0 && <SalesByDayChart data={data.sales.salesByDay} />}
          {data.sales.topProducts.length > 0 && <TopProductsSoldChart data={data.sales.topProducts} />}
          {data.sales.paymentStatusDistribution.length > 0 && <SalesPaymentStatusDonut data={data.sales.paymentStatusDistribution} />}
          {data.customers.operationalSnapshot.ageDistribution.length > 0 && <DebtAgeDistributionChart data={data.customers.operationalSnapshot.ageDistribution} />}
          {data.customers.operationalSnapshot.topDebtors.length > 0 && <TopDebtorsChart data={data.customers.operationalSnapshot.topDebtors} />}
          {data.suppliers.operationalSnapshot.topBalances.length > 0 && <TopSupplierBalancesChart data={data.suppliers.operationalSnapshot.topBalances} />}
        </section>
      )}

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3" aria-label="Operational snapshots">
        <SnapshotCard title="Customers requiring attention" icon={<Users className="h-5 w-5" />}>
          <SnapshotRow label="Active customers" value={String(data.customers.activeCustomers)} />
          <SnapshotRow label="Paid in period" value={String(data.customers.paidCount)} />
          <SnapshotRow label="Did not pay" value={String(data.customers.didNotPayCount)} />
          {data.customers.didNotPay.slice(0, 5).map((customer) => (
            <Link key={customer.id} to={`/customers/${customer.id}`} className="user-text flex justify-between gap-2 border-t border-slate-100 py-2 text-xs hover:text-brand-700" dir="auto">
              <span>{customer.name}</span><span>{customer.phone}</span>
            </Link>
          ))}
        </SnapshotCard>
        <SnapshotCard title="Supplier position" icon={<Truck className="h-5 w-5" />}>
          <SnapshotRow label="Current amount owed" value={formatMoney(data.suppliers.operationalSnapshot.owed)} />
          <SnapshotRow label="Suppliers with balance" value={String(data.suppliers.operationalSnapshot.suppliersWithBalance)} />
          {data.suppliers.operationalSnapshot.topBalances.slice(0, 5).map((supplier) => (
            <Link key={supplier.supplierId} to={`/suppliers/${supplier.supplierId}`} className="user-text flex justify-between gap-2 border-t border-slate-100 py-2 text-xs hover:text-brand-700" dir="auto">
              <span>{supplier.supplierName}</span><strong>{formatMoney(supplier.balance)}</strong>
            </Link>
          ))}
        </SnapshotCard>
        <InventorySnapshot summary={data.inventory.operationalSnapshot.summary} />
      </section>

      <AlertsCenter data={data.risk} isLoading={false} isError={false} onRetry={() => undefined} />

      <section className="rounded-xl border border-slate-200 bg-white p-4 print:hidden" aria-labelledby="monthly-review-actions">
        <h2 id="monthly-review-actions" className="text-lg font-semibold text-slate-900">Actions / إجراءات</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <ActionLink to="/sales-orders" icon={<ShoppingCart className="h-4 w-4" />} label="Review sales" />
          <ActionLink to="/customers" icon={<Users className="h-4 w-4" />} label="Follow up customers" />
          <ActionLink to="/suppliers" icon={<Truck className="h-4 w-4" />} label="Review suppliers" />
          <ActionLink to="/inventory" icon={<PackageSearch className="h-4 w-4" />} label="Check inventory" />
        </div>
      </section>
    </div>
  );
}

function ReviewPeriodHeader({ review }: { review: ReviewEnvelope }) {
  return <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"><strong>Reporting period / الفترة:</strong> <bdi dir="ltr">{review.meta.from} → {review.meta.to}</bdi><span className="ms-3 text-xs text-slate-500">Currency / العملة: <bdi>{review.meta.currency}</bdi></span></div>;
}

type ComparisonRow = [label: string, current: string, previous: string | undefined, money: boolean];

function MetricComparisonTable({ title, rows }: { title: string; rows: ComparisonRow[] }) {
  return <div className="overflow-hidden rounded-lg border border-slate-200"><h3 className="bg-slate-50 px-3 py-2 text-sm font-semibold">{named(title)}</h3><table className="w-full text-xs"><thead><tr className="border-t border-slate-200 text-slate-500"><th className="px-3 py-2 text-left">Metric / البند</th><th className="px-3 py-2 text-right">Selected / المختارة</th><th className="px-3 py-2 text-right">Previous / السابقة</th></tr></thead><tbody>{rows.map(([label, current, previous, money]) => <tr key={label} className="border-t border-slate-100"><td className="px-3 py-2">{named(label)}</td><td className="px-3 py-2 text-right font-semibold">{money ? formatMoney(current) : current}</td><td className="px-3 py-2 text-right text-slate-600">{previous === undefined ? '—' : money ? formatMoney(previous) : previous}</td></tr>)}</tbody></table></div>;
}

function MovementComparison({ title, current, previous }: { title: string; current: MonthlyReviewMovement; previous?: MonthlyReviewMovement }) {
  return <MetricComparisonTable title={title} rows={[
    ['Opening', current.opening, previous?.opening, true],
    ['New amount', current.newAmount, previous?.newAmount, true],
    ['Collected', current.collected, previous?.collected, true],
    ...(current.nonReceivableCollected || previous?.nonReceivableCollected ? [['Counter cash (not receivable)', current.nonReceivableCollected ?? '0.00', previous?.nonReceivableCollected ?? '0.00', true] as [string, string, string | undefined, boolean]] : []),
    ...(current.returnCredits || previous?.returnCredits ? [['Return credits', current.returnCredits ?? '0.00', previous?.returnCredits ?? '0.00', true] as [string, string, string | undefined, boolean]] : []),
    ['Adjustments', current.adjustments, previous?.adjustments, true],
    ['Closing', current.closing, previous?.closing, true],
  ]} />;
}

function SnapshotCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return <article className="rounded-xl border border-slate-200 bg-white p-4"><div className="mb-3 flex items-center gap-2 text-slate-900"><span className="text-brand-600">{icon}</span><h2 className="text-sm font-semibold">{named(title)}</h2></div>{children}</article>;
}

function SnapshotRow({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3 border-t border-slate-100 py-2 text-xs first:border-0"><span className="text-slate-600">{named(label)}</span><strong><bdi>{value}</bdi></strong></div>;
}

function InventorySnapshot({ summary }: { summary: MonthlyReviewData['inventory']['operationalSnapshot']['summary'] }) {
  return <SnapshotCard title="Inventory now" icon={<Boxes className="h-5 w-5" />}><SnapshotRow label="Tracked products" value={String(summary.trackedProducts)} /><SnapshotRow label="Low stock" value={String(summary.lowStockProducts)} /><SnapshotRow label="Out of stock" value={String(summary.outOfStockProducts)} /><SnapshotRow label="Total units" value={String(summary.totalUnits)} /><SnapshotRow label="Movements today" value={String(summary.movementsToday)} /><SnapshotRow label="Awaiting stock deduction" value={String(summary.ordersAwaitingStockDeduction)} /></SnapshotCard>;
}

function ActionLink({ to, icon, label }: { to: string; icon: React.ReactNode; label: string }) {
  return <Link to={to} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:border-brand-300 hover:bg-brand-50">{icon}{named(label)}</Link>;
}

function isMonthlyReviewEmpty(data: MonthlyReviewData) {
  return data.sales.orderCount === 0
    && data.customers.newCustomers === 0
    && data.customers.movement.newAmount === '0.00'
    && data.customers.movement.collected === '0.00'
    && data.customers.movement.closing === '0.00'
    && data.suppliers.movement.newAmount === '0.00'
    && data.suppliers.movement.collected === '0.00'
    && data.suppliers.movement.closing === '0.00'
    && data.sales.salesByDay.length === 0
    && data.customers.operationalSnapshot.topDebtors.length === 0
    && data.suppliers.operationalSnapshot.topBalances.length === 0
    && data.inventory.operationalSnapshot.summary.trackedProducts === 0
    && data.risk.alerts.length === 0;
}
