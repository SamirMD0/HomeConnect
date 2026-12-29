import { isCollectionReport, monthLabel } from '../../../shared/report-month';
import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useAuth } from '../hooks/useAuth';
import { Pagination } from '../components/ui/Pagination';
import { RefreshFailed } from '../components/ui/RefreshFailed';
import { usePrintAll } from '../components/ui/usePrintAll';
import { MonthlyReview } from '../features/reports/components/MonthlyReview';
import { MonthlyActivityReportTable } from '../features/reports/components/MonthlyActivityReportTable';
import { MonthlyDebtReportFilters } from '../features/reports/components/MonthlyDebtReportFilters';
import { MonthlyDebtReportTable } from '../features/reports/components/MonthlyDebtReportTable';
import { MonthlyActivitySummaryCards, MonthlyDebtSummaryCards } from '../features/reports/components/ReportSummaryCards';
import { ReportEmptyState, ReportErrorState, ReportLoadingState, ReportsAdminOnlyNotice } from '../features/reports/components/ReportStates';
import { ReportBranchSelect, ReportPeriodSelector } from '../features/reports/components/ReportPeriodSelector';
import { ReportExportActions } from '../features/reports/components/ReportExportActions';
import { ReportDataTable, ReportTotals } from '../features/reports/components/ReportDataTable';
import { summariesFor, movementSummaryRows } from '../features/reports/components/report-columns';
import { StockMovementsByTypeChart } from '../features/reports/components/ReportCharts';
import { AnalysisPortal } from '../features/reports/components/AnalysisPortal';
import { SupplierAgingSummary } from '../features/reports/components/SupplierAgingSummary';
import { reportRowsApi } from '../features/reports/api/report-rows.api';
import { analysisApi } from '../features/reports/api/analysis.api';
import { monthlyReportsApi } from '../features/reports/api/monthly-reports.api';
import { useReportRows } from '../features/reports/hooks/useReportRows';
import { useAnalysis } from '../features/reports/hooks/useAnalysis';
import { monthlyReportsQueryKeyPrefix, useMonthlyDebtReport, useMonthlyFinancialActivity } from '../features/reports/hooks/useMonthlyReports';
import { findReport, type ReportDefinition } from '../features/reports/reports.registry';
import { useBackTo } from '../features/treasury/extras-page';
import { useReportAddress } from '../features/reports/report-address';
import { both, cashMethodArabic, reportTitleArabic } from '../features/reports/report-labels';
import type { ReportSlice } from '../features/reports/types/report-rows.types';
import type {
  MonthlyDebtReportData,
  MonthlyDebtReportFilters as MonthlyDebtReportFiltersType,
  MonthlyDebtReportRow,
  MonthlyDebtSortBy,
  MonthlyFinancialActivityData,
  MonthlyFinancialActivityItem,
} from '../features/reports/types/monthly-reports.types';
import { currentMonthValue } from '../features/reports/utils/report-query';
import { formatBusinessDate, formatMoney } from '../features/customer-financial/utils/financial-format';
import { ManagementProfitReport } from '../features/reports/components/ManagementProfitReport';
import { EnglishOnlyLabels } from '../features/dashboard/components/layout/BilingualLabel';
import '../features/reports/print.css';
import { CostReportNotes } from '../features/reports/components/CostReportNotes';
import { InventoryValuationNotes } from '../features/reports/components/InventoryValuationNotes';
import { CostReportMetadata } from '../features/reports/components/CostReportMetadata';
import { TreasuryReconciliationView } from '../features/treasury/TreasuryReports';

/** Product and inventory reports are read in English; every other report is bilingual. */
const englishOnlyReport = (definition: ReportDefinition) => definition.category === 'inventory';

/**
 * Layer 2 — one report, one page.
 *
 * Because the route renders exactly one report, "export only this report" needs
 * no filtering logic: printing the page prints the open report and nothing else.
 */
export const ReportDetailPage: React.FC = () => {
  const { reportId } = useParams();
  const { user } = useAuth();
  const definition = findReport(reportId);
  const back = useBackTo('/reports');

  if (user?.role !== 'ADMIN')
    return <ReportsAdminOnlyNotice bilingual={!definition || !englishOnlyReport(definition)} />;
  if (!definition)
    return (
      <div className="mx-auto max-w-3xl rounded-lg border border-slate-200 bg-white p-8 text-center">
        <h1 className="text-xl font-semibold text-slate-900">{both('Report not found', 'التقرير غير موجود')}</h1>
        <p className="mt-2 text-sm text-slate-600">{both('This address does not match any report.', 'هذا العنوان لا يطابق أي تقرير.')}</p>
        <Link to={back.to} className="mt-4 inline-flex min-h-11 items-center gap-1 font-semibold text-brand-700">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
          {both('All reports', 'كل التقارير')}
        </Link>
      </div>
    );

  return (
    // The shared dashboard charts and cards stay English outside these reports.
    <EnglishOnlyLabels
      englishOnly={!['management-profit-loss', 'profit', 'inventory-valuation', 'sales-by-customer', 'monthly-review', 'analysis', 'cash-flow'].includes(definition.id)}
    >
      <div className="mx-auto max-w-[1600px] space-y-5 report-print-root">
        <style media="print">{'@page { size: A4 landscape; margin: 10mm; }'}</style>
        <Link to={back.to} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 print:hidden">
          <ArrowLeft className="h-4 w-4" />
          {both('All reports', 'كل التقارير', englishOnlyReport(definition))}
        </Link>
        {definition.kind === 'rows' && definition.slice ? (
          <RowsReport key={definition.id} definition={definition} slice={definition.slice} />
        ) : definition.kind === 'review' ? (
          <ReviewReport definition={definition} />
        ) : definition.kind === 'analysis' ? (
          <AnalysisReport definition={definition} />
        ) : definition.kind === 'legacy-debts' ? (
          <LegacyMonthReport key={definition.id} definition={definition} kind="debts" />
        ) : (
          <LegacyMonthReport key={definition.id} definition={definition} kind="activity" />
        )}
      </div>
    </EnglishOnlyLabels>
  );
};

/** Title, description, and the report's own export controls. */
const ReportFrame: React.FC<{
  definition: ReportDefinition;
  period?: string;
  month?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}> = ({ definition, period, month, actions, children }) => (
  <>
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-slate-900">
          {definition.title}
          {month ? ` — ${month}` : ''}
        </h1>
        {reportTitleArabic[definition.id] && (
          <p lang="ar" className="text-base text-slate-600"><bdi dir="rtl">{reportTitleArabic[definition.id]}</bdi></p>
        )}
        <p className="mt-1 text-sm text-slate-500">{definition.description}</p>
        <div className="mt-2 hidden text-sm text-slate-600 print:block">
          <p className="font-semibold">Home Connects</p>
          {period && <p>Period: <bdi dir="ltr">{period}</bdi></p>}
          <p>Generated: <bdi dir="ltr">{new Date().toLocaleString('en-GB')}</bdi></p>
        </div>
      </div>
      {actions}
    </header>
    {children}
  </>
);

const range = (meta?: { from: string; to: string }) =>
  meta ? `${formatBusinessDate(meta.from)} → ${formatBusinessDate(meta.to)}` : undefined;

/** Drops a branch named in the address, so the one chosen at the top of the app applies again. */
const appBranch = (address: { branchId?: string; setBranch: (branch: string) => void }) =>
  address.branchId ? () => address.setBranch('') : undefined;

function WrongDates({ englishOnly }: { englishOnly: boolean }) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
      {both('Correct the dates to load the report', 'صحّح التاريخين لعرض التقرير', englishOnly)}
    </div>
  );
}

function ReviewReport({ definition }: { definition: ReportDefinition }) {
  const address = useReportAddress();
  return (
    <ReportFrame definition={definition}>
      <MonthlyReview
        value={address.query}
        onChange={address.setPeriod}
        branch={<ReportBranchSelect value={address.branchId} onChange={address.setBranch} />}
        onAppBranch={appBranch(address)}
      />
    </ReportFrame>
  );
}

function AnalysisReport({ definition }: { definition: ReportDefinition }) {
  const address = useReportAddress();
  const analysis = useAnalysis(address.query);
  const meta = address.ready ? analysis.data?.meta : undefined;

  const exportCsv = async () => {
    const blob = await analysisApi.exportCsv(address.query);
    downloadBlob(blob, `analysis-${meta?.from ?? 'report'}-to-${meta?.to ?? 'report'}.csv`);
  };

  return (
    <ReportFrame
      definition={definition}
      period={range(meta)}
      actions={<ReportExportActions onExportCsv={meta ? exportCsv : undefined} />}
    >
      <ReportPeriodSelector
        value={address.query}
        onChange={address.setPeriod}
        onRefresh={() => void analysis.refetch()}
        isRefreshing={analysis.isFetching}
        generatedAt={meta?.generatedAt}
        branch={<ReportBranchSelect value={address.branchId} onChange={address.setBranch} />}
      />
      {address.backwards ? <WrongDates englishOnly={false} /> : <AnalysisPortal period={address.query} onAppBranch={appBranch(address)} />}
    </ReportFrame>
  );
}

/** Cash flow's money in and out, split by how it moved. Figures come from the backend as-is. */
function CashByMethod({ summary }: { summary: Record<string, unknown> }) {
  const groups: Array<[string, Array<{ label: string; amount: string }>]> = [
    [both('Money in by method', 'المقبوض حسب الطريقة'), (summary.inByMethod as Array<{ label: string; amount: string }>) ?? []],
    [both('Money out by type', 'المدفوع حسب النوع'), (summary.outByMethod as Array<{ label: string; amount: string }>) ?? []],
  ];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {groups.map(([title, items]) => (
        <section key={title} className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {items.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">{both('Nothing in this period.', 'لا شيء في هذه الفترة.')}</p>
          ) : (
            <dl className="mt-2 divide-y divide-slate-100 text-sm">
              {items.map((item) => (
                <div key={item.label} className="flex justify-between gap-3 py-1.5">
                  <dt className="text-slate-600">{item.label} / <span lang="ar" dir="rtl">{cashMethodArabic(item.label)}</span></dt>
                  <dd className="font-semibold tabular-nums text-slate-900">
                    <bdi>{formatMoney(item.amount)}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      ))}
    </div>
  );
}

const PAGE_SIZE = 25;

function RowsReport({ definition, slice }: { definition: ReportDefinition; slice: ReportSlice }) {
  const englishOnly = englishOnlyReport(definition);
  const monthlyCollection = isCollectionReport(slice);
  const address = useReportAddress(monthlyCollection);
  const { query } = address;
  const paged = slice !== 'management-profit-loss';
  const pageSize = address.params.has('pageSize') ? address.pageSize : PAGE_SIZE;
  const report = useReportRows(slice, paged ? { ...query, page: address.page, pageSize } : query);
  // Figures of another choice are never shown beside dates that are wrong or half entered.
  const data = address.ready ? report.data?.data : undefined;
  const meta = address.ready ? report.data?.meta : undefined;
  const pagination = data?.pagination;
  const printAll = usePrintAll(
    async () => (await reportRowsApi.get(slice, query)).data.rows,
    () => toast.error(both('Could not load every row to print.', 'تعذّر تحميل كل الأسطر للطباعة.', englishOnly))
  );
  const rows = printAll.rows ?? data?.rows ?? [];
  const total = pagination?.totalRows ?? rows.length;

  const exportCsv = async () => {
    const blob = await reportRowsApi.exportCsv(slice, query);
    downloadBlob(blob, `${definition.id}-${meta?.from ?? 'report'}-to-${meta?.to ?? 'report'}.csv`);
  };

  return (
    <ReportFrame
      definition={definition}
      month={monthlyCollection ? monthLabel(query.from!.slice(0, 7)) : undefined}
      period={range(meta)}
      actions={
        <ReportExportActions
          englishOnly={englishOnly}
          onExportCsv={data ? exportCsv : undefined}
          onPrint={pagination && pagination.totalPages > 1 ? printAll.print : undefined}
        />
      }
    >
      <ReportPeriodSelector
        monthOnly={monthlyCollection}
        englishOnly={englishOnly}
        value={query}
        onChange={address.setPeriod}
        onRefresh={() => void report.refetch()}
        isRefreshing={report.isFetching}
        generatedAt={meta?.generatedAt}
        branch={<ReportBranchSelect value={address.branchId} onChange={address.setBranch} englishOnly={englishOnly} />}
      />

      {definition.operational && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
          {slice === 'inventory-valuation' ? (
            'Current stock snapshot; this does not reconstruct stock for an earlier period.'
          ) : (
            <>
              <p>This is a current operational backlog; the selected period is retained only for consistent report navigation.</p>
              {!englishOnly && <p lang="ar" dir="rtl" className="mt-1">هذه قائمة بالمعلّق حالياً؛ الفترة المختارة لا تغيّرها.</p>}
            </>
          )}
        </div>
      )}

      {meta && data?.currency ? (
        <CostReportMetadata from={meta.from} to={meta.to} scope={data.branchScope} basis={data.costBasis} />
      ) : (
        meta && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            <strong>{both('Reporting period:', 'الفترة:', englishOnly)}</strong> <bdi dir="ltr">{meta.from} → {meta.to}</bdi>
          </div>
        )
      )}

      {address.backwards ? (
        <WrongDates englishOnly={englishOnly} />
      ) : address.incomplete ? (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-5 text-sm text-blue-900">
          {both('Select both dates to load the report', 'اختر التاريخين لعرض التقرير', englishOnly)}
        </div>
      ) : report.isLoading && !report.data ? (
        <ReportLoadingState bilingual={!englishOnly} />
      ) : !data || !meta ? (
        <ReportErrorState bilingual={!englishOnly} onAppBranch={appBranch(address)} error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <>
          {report.isError && <RefreshFailed englishOnly={englishOnly} onRetry={() => void report.refetch()} />}
          <ReportTotals bilingual={!englishOnly} items={summariesFor(slice, data.summary)} />
          {pagination && pagination.totalPages > 1 && (
            <p className="text-xs text-slate-500">{both('Totals cover every row, not only this page.', 'المجاميع تشمل كل الأسطر، لا هذه الصفحة فقط.', englishOnly)}</p>
          )}
          {slice === 'inventory-valuation' && <InventoryValuationNotes data={data} />}
          {slice === 'profit' && <CostReportNotes summary={data.summary} losses={data.losses} />}
          {slice === 'suppliers-aging' && <SupplierAgingSummary summary={data.summary} />}
          {slice === 'cash-flow' && (
            <>
              <CashByMethod summary={data.summary} />
              {address.branchId ? (
                <p className="text-sm text-slate-600 print:hidden">
                  {both('Treasury reconciliation is shown for the branch chosen at the top of the app.', 'مطابقة الصندوق تظهر للفرع المختار أعلى التطبيق.')}
                </p>
              ) : (
                <TreasuryReconciliationView from={meta.from} to={meta.to} />
              )}
            </>
          )}
          {slice === 'inventory-movements' && (
            <StockMovementsByTypeChart data={movementSummaryRows(data.summary.movementsByType)} />
          )}
          {slice === 'management-profit-loss' ? (
            <ManagementProfitReport data={data} from={meta.from} to={meta.to} />
          ) : rows.length === 0 ? (
            <ReportEmptyState bilingual={!englishOnly} />
          ) : (
            <>
              <ReportDataTable slice={slice} rows={rows} total={total} bilingual={!englishOnly} />
              {pagination && total > 10 && (
                <Pagination
                  currentPage={pagination.page}
                  totalPages={pagination.totalPages}
                  onPageChange={(page) => address.set({ page: page > 1 ? String(page) : '' })}
                  pageSize={pageSize}
                  onPageSizeChange={(size) => address.set({ pageSize: String(size) })}
                />
              )}
            </>
          )}
        </>
      )}
    </ReportFrame>
  );
}

const MONTH_ROWS = 50;
const debtSorts: MonthlyDebtSortBy[] = ['OUTSTANDING', 'OVERDUE', 'CUSTOMER', 'LAST_PAYMENT'];

/** Reads every page, 500 rows at a time, for printing. */
async function everyRow<Row>(read: (page: number) => Promise<{ rows: Row[]; totalPages: number }>) {
  const rows: Row[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const next = await read(page);
    rows.push(...next.rows);
    totalPages = next.totalPages;
    page += 1;
  } while (page <= totalPages);
  return rows;
}

/**
 * The two month-based reports that predate the period-aware row endpoints. They
 * keep their own month filter and their own CSV, unchanged.
 */
function LegacyMonthReport({ definition, kind }: { definition: ReportDefinition; kind: 'debts' | 'activity' }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { params, page, set } = useReportAddress();
  const branchId = params.get('branch') || undefined;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month') ?? '') ? params.get('month')! : currentMonthValue();
  const filters: MonthlyDebtReportFiltersType = {
    month,
    search: params.get('q') || undefined,
    page,
    limit: MONTH_ROWS,
    sortBy: debtSorts.find((sort) => sort === params.get('sort')) ?? 'OUTSTANDING',
    sortOrder: params.get('dir') === 'ASC' ? 'ASC' : 'DESC',
    includeZero: params.get('zero') === '1',
    includeCancelled: params.get('cancelled') === '1',
    overdueOnly: params.get('overdue') === '1',
    ...(branchId ? { branchId } : {}),
  };
  const activityFilters = { month, page, limit: MONTH_ROWS, ...(branchId ? { branchId } : {}) };
  const debtReport = useMonthlyDebtReport(filters, kind === 'debts');
  const activityReport = useMonthlyFinancialActivity(activityFilters, kind === 'activity');
  const query = kind === 'debts' ? debtReport : activityReport;
  const debts = kind === 'debts' ? (debtReport.data as MonthlyDebtReportData | undefined) : undefined;
  const activity = kind === 'activity' ? (activityReport.data as MonthlyFinancialActivityData | undefined) : undefined;
  const pagination = (debts ?? activity)?.pagination;
  const printAll = usePrintAll<MonthlyDebtReportRow | MonthlyFinancialActivityItem>(
    () =>
      everyRow<MonthlyDebtReportRow | MonthlyFinancialActivityItem>(async (next) => {
        if (kind === 'debts') {
          const data = await monthlyReportsApi.getMonthlyDebtReport({ ...filters, page: next, limit: 500 });
          return { rows: data.rows, totalPages: data.pagination.totalPages };
        }
        const data = await monthlyReportsApi.getMonthlyFinancialActivity({ ...activityFilters, page: next, limit: 500 });
        return { rows: data.items, totalPages: data.pagination.totalPages };
      }),
    () => toast.error(both('Could not load every row to print.', 'تعذّر تحميل كل الأسطر للطباعة.'))
  );

  const change = (next: MonthlyDebtReportFiltersType) =>
    set({
      month: next.month || month,
      q: next.search ?? '',
      sort: next.sortBy && next.sortBy !== 'OUTSTANDING' ? next.sortBy : '',
      dir: next.sortOrder === 'ASC' ? 'ASC' : '',
      zero: next.includeZero ? '1' : '',
      cancelled: next.includeCancelled ? '1' : '',
      overdue: next.overdueOnly ? '1' : '',
    });

  const exportCsv = async () => {
    const blob =
      kind === 'debts'
        ? await monthlyReportsApi.exportMonthlyDebtCsv(filters)
        : await monthlyReportsApi.exportMonthlyActivityCsv(activityFilters);
    downloadBlob(blob, `${definition.id}-${month}.csv`);
  };

  return (
    <ReportFrame
      definition={definition}
      period={month}
      actions={
        <ReportExportActions
          onExportCsv={query.data ? exportCsv : undefined}
          onPrint={pagination && pagination.totalPages > 1 ? printAll.print : undefined}
        />
      }
    >
      <div className="flex justify-end print:hidden">
        <ReportBranchSelect value={branchId} onChange={(branch) => set({ branch })} />
      </div>
      {kind === 'debts' ? (
        <MonthlyDebtReportFilters
          filters={filters}
          onChange={change}
          onRefresh={() => void queryClient.invalidateQueries({ queryKey: monthlyReportsQueryKeyPrefix })}
        />
      ) : (
        <label className="flex w-fit items-center gap-2 text-sm font-medium text-slate-700 print:hidden">
          {both('Month', 'الشهر')}
          <input
            type="month"
            value={month}
            onChange={(event) => event.target.value && set({ month: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </label>
      )}
      {query.isLoading && !query.data ? (
        <ReportLoadingState bilingual />
      ) : !query.data ? (
        <ReportErrorState bilingual onAppBranch={branchId ? () => set({ branch: '' }) : undefined} error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          {query.isError && <RefreshFailed onRetry={() => void query.refetch()} />}
          {debts ? (
            <>
              <MonthlyDebtSummaryCards summary={debts.summary} />
              {debts.rows.length === 0 ? (
                <ReportEmptyState bilingual />
              ) : (
                <MonthlyDebtReportTable
                  report={printAll.rows ? { ...debts, rows: printAll.rows as MonthlyDebtReportRow[] } : debts}
                  onOpenCustomer={(customerId) => navigate(`/customers/${customerId}`)}
                />
              )}
            </>
          ) : (
            activity && (
              <>
                <MonthlyActivitySummaryCards summary={activity.summary} />
                {activity.items.length === 0 ? (
                  <ReportEmptyState bilingual />
                ) : (
                  <MonthlyActivityReportTable
                    report={printAll.rows ? { ...activity, items: printAll.rows as MonthlyFinancialActivityItem[] } : activity}
                  />
                )}
              </>
            )
          )}
          {pagination && (
            <>
              <p className="text-sm text-slate-600">
                <bdi>{pagination.total}</bdi> {both(pagination.total === 1 ? 'row' : 'rows', 'سطر')}
              </p>
              <Pagination
                currentPage={pagination.page}
                totalPages={pagination.totalPages}
                onPageChange={(next) => set({ page: next > 1 ? String(next) : '' })}
              />
            </>
          )}
        </>
      )}
    </ReportFrame>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.URL.revokeObjectURL(url);
}
