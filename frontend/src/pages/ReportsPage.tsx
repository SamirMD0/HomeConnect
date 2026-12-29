import React from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { formatMoney } from '../features/customer-financial/utils/financial-format';
import { useMonthlyReview } from '../features/reports/hooks/useMonthlyReview';
import { reportCategories, reportsInCategory, type ReportDefinition } from '../features/reports/reports.registry';
import type { MonthlyReviewData } from '../features/reports/types/monthly-review.types';
import { ReportsAdminOnlyNotice } from '../features/reports/components/ReportStates';
import { both, categoryArabic, reportTitleArabic } from '../features/reports/report-labels';
import { PartFailed } from '../features/accounting/ui';

/**
 * Layer 1 — the reports portal: one card per category, one row per report.
 *
 * The headline figure on a row is read from the single monthly-review request —
 * a backend-computed value rendered as-is. A report with no matching backend
 * field shows no number rather than an invented one.
 */
export const ReportsPage: React.FC = () => {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const review = useMonthlyReview({ period: 'thisMonth' }, user?.role === 'ADMIN');

  if (user?.role !== 'ADMIN') return <ReportsAdminOnlyNotice />;

  const wanted = search.trim().toLocaleLowerCase();
  const categories = reportCategories
    .map((category) => ({
      ...category,
      reports: reportsInCategory(category.key).filter((report) =>
        [report.title, report.description, category.label, categoryArabic[category.key], reportTitleArabic[report.id]]
          .join(' ')
          .toLocaleLowerCase()
          .includes(wanted)
      ),
    }))
    .filter((category) => category.reports.length > 0);
  const setSearch = (value: string) => setParams(value ? { q: value } : {}, { replace: true });

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900">Reports / <bdi lang="ar">التقارير</bdi></h1>
          <p className="mt-1 text-sm text-slate-500">
            Choose a report to open it in full, with its own period, totals, and export.
          </p>
        </div>
        <label className="relative block w-full sm:w-80">
          <span className="sr-only">{both('Find a report', 'ابحث عن تقرير')}</span>
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={both('Find a report', 'ابحث عن تقرير')}
            className="h-11 w-full rounded-lg border border-slate-300 bg-white pe-3 ps-9 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </label>
      </header>

      {review.isError && (
        <PartFailed what="This month's headline figures could not be loaded. / تعذّر تحميل أرقام هذا الشهر." retry={() => void review.refetch()} />
      )}

      {categories.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="font-semibold text-slate-900">{both('No report matches this search.', 'لا تقرير يطابق البحث.')}</p>
          <button type="button" onClick={() => setSearch('')} className="mt-3 min-h-11 font-semibold text-brand-700 underline">
            {both('Show every report', 'اعرض كل التقارير')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
          {categories.map((category) => (
            <section
              key={category.key}
              aria-labelledby={`reports-${category.key}`}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
            >
              <h2 id={`reports-${category.key}`} className="flex flex-wrap justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-700">
                <span>{category.label}</span>
                {category.key !== 'inventory' && <span lang="ar" dir="rtl">{categoryArabic[category.key]}</span>}
              </h2>
              <ul className="divide-y divide-slate-100">
                {category.reports.map((definition) => (
                  <li key={definition.id}>
                    <ReportRow definition={definition} data={review.data?.data} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

const ReportRow: React.FC<{ definition: ReportDefinition; data?: MonthlyReviewData }> = ({ definition, data }) => {
  const Icon = definition.icon;
  const headline = data && definition.headline ? definition.headline(data) : null;
  const arabic = reportTitleArabic[definition.id];

  return (
    <Link
      to={`/reports/${definition.id}`}
      className="group flex items-start gap-3 p-4 transition-colors hover:bg-brand-50/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/50"
    >
      <span className="rounded-lg bg-brand-50 p-2 text-brand-700">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="font-bold text-slate-900">{definition.title}</h3>
        {arabic && <p lang="ar" className="text-sm text-slate-600"><bdi dir="rtl">{arabic}</bdi></p>}
        <p className="mt-1 text-sm text-slate-500">{definition.description}</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          {headline ? (
            <p className="text-xs text-slate-500">
              <span className="font-semibold uppercase tracking-wide">{headline.label}</span>{' '}
              <strong className="text-base text-slate-900">
                <bdi>{headline.money ? formatMoney(headline.value) : headline.value}</bdi>
              </strong>
            </p>
          ) : (
            <span />
          )}
          <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand-700 group-hover:underline">
            View report
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  );
};
