import React, { useEffect, useState } from 'react';
import { both } from '../report-labels';
import { RefreshCw } from 'lucide-react';
import {
  MonthlyDebtReportFilters as MonthlyDebtReportFiltersType,
  MonthlyDebtSortBy,
  MonthlyDebtSortOrder,
} from '../types/monthly-reports.types';

interface MonthlyDebtReportFiltersProps {
  filters: MonthlyDebtReportFiltersType;
  onChange: (filters: MonthlyDebtReportFiltersType) => void;
  onRefresh: () => void;
}

const sortOptions: Array<{ value: MonthlyDebtSortBy; label: string }> = [
  { value: 'OUTSTANDING', label: 'Outstanding / غير المسدد' },
  { value: 'OVERDUE', label: 'Overdue / المتأخر' },
  { value: 'CUSTOMER', label: 'Customer / العميل' },
  { value: 'LAST_PAYMENT', label: 'Last payment / آخر دفعة' },
];

export const MonthlyDebtReportFilters: React.FC<MonthlyDebtReportFiltersProps> = ({
  filters,
  onChange,
  onRefresh,
}) => {
  const setFilter = (patch: Partial<MonthlyDebtReportFiltersType>) =>
    onChange({ ...filters, ...patch, page: 1 });
  // The search waits for a pause in typing, so one request is sent, not one per letter.
  const [typed, setTyped] = useState(filters.search ?? '');
  useEffect(() => setTyped(filters.search ?? ''), [filters.search]);
  useEffect(() => {
    if (typed === (filters.search ?? '')) return undefined;
    const timer = setTimeout(() => setFilter({ search: typed || undefined }), 300);
    return () => clearTimeout(timer);
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section aria-label="Monthly debt report filters" className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm print:hidden">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[190px_minmax(160px,1fr)_230px_200px_auto]">
        <label className="block text-sm font-medium text-slate-700">
          {both('Month', 'الشهر')}
          <input
            type="month"
            value={filters.month}
            onChange={(event) => setFilter({ month: event.target.value })}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          {both('Customer search', 'بحث عن عميل')}
          <input
            type="search"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            placeholder={both('Name or phone', 'الاسم أو الهاتف')}
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          {both('Sort', 'الترتيب')}
          <select
            value={filters.sortBy ?? 'OUTSTANDING'}
            onChange={(event) => setFilter({ sortBy: event.target.value as MonthlyDebtSortBy })}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          >
            {sortOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          {both('Direction', 'الاتجاه')}
          <select
            value={filters.sortOrder ?? 'DESC'}
            onChange={(event) => setFilter({ sortOrder: event.target.value as MonthlyDebtSortOrder })}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          >
            <option value="DESC">{both('Descending', 'تنازلي')}</option>
            <option value="ASC">{both('Ascending', 'تصاعدي')}</option>
          </select>
        </label>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-6 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
          {both('Refresh', 'تحديث')}
        </button>
      </div>
      <div className="mt-4 flex flex-wrap gap-4">
        <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={filters.overdueOnly ?? false}
            onChange={(event) => setFilter({ overdueOnly: event.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          {both('Show only overdue', 'المتأخرون فقط')}
        </label>
        <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={filters.includeCancelled ?? false}
            onChange={(event) => setFilter({ includeCancelled: event.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          {both('Include cancelled', 'مع الملغاة')}
        </label>
        <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={filters.includeZero ?? false}
            onChange={(event) => setFilter({ includeZero: event.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          {both('Include zero balances', 'مع الأرصدة الصفرية')}
        </label>
      </div>
    </section>
  );
};
