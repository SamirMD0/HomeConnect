import {
  FinancialLedgerFilters,
  FinancialLedgerStatusFilter,
} from '../types/financial-ledger.types';
import { ledgerStatusLabels } from '../utils/ledger-labels';
import { businessLabels } from '../../../shared/labels/business-labels';

const statusFilters: FinancialLedgerStatusFilter[] = [
  'ACTIVE',
  'OVERDUE',
  'PAID_COMPLETED',
  'CANCELLED',
];

/** "Include completed" is not one of these: it widens the list instead of narrowing it. */
export function hasActiveLedgerFilters(filters: FinancialLedgerFilters): boolean {
  return Boolean(
    (filters.type && filters.type !== 'ALL') ||
      filters.status ||
      filters.search ||
      filters.dueFrom ||
      filters.dueTo ||
      filters.paymentFrom ||
      filters.paymentTo ||
      filters.includeCancelled ||
      filters.correctedOnly
  );
}

/** True when the server leaves finished records out of this view. */
export function hidesCompleted(filters: FinancialLedgerFilters): boolean {
  return !filters.includeCompleted && filters.status !== 'PAID_COMPLETED' && filters.type !== 'PAYMENT';
}

export function countActiveAdvancedLedgerFilters(filters: FinancialLedgerFilters): number {
  return [
    filters.status,
    filters.dueFrom || filters.dueTo || filters.paymentFrom || filters.paymentTo,
    filters.includeCancelled,
    filters.correctedOnly,
  ].filter(Boolean).length;
}

export function resetLedgerFilters(filters: FinancialLedgerFilters): FinancialLedgerFilters {
  return {
    ...filters,
    type: 'ALL',
    status: undefined,
    search: undefined,
    dueFrom: undefined,
    dueTo: undefined,
    paymentFrom: undefined,
    paymentTo: undefined,
    includeCancelled: false,
    includeCompleted: false,
    correctedOnly: false,
    page: 1,
  };
}

export function applyLedgerStatusFilter(
  filters: FinancialLedgerFilters,
  status: FinancialLedgerStatusFilter | undefined
): FinancialLedgerFilters {
  return {
    ...filters,
    status,
    includeCancelled: status === 'CANCELLED' ? true : filters.includeCancelled,
    page: 1,
  };
}

export function getLedgerMonthFilterValue(filters: FinancialLedgerFilters): string {
  if (!filters.dueFrom || !filters.dueTo || !filters.paymentFrom || !filters.paymentTo) return '';
  const month = filters.dueFrom.slice(0, 7);
  const range = ledgerMonthRange(month);
  return filters.dueFrom === range.from &&
    filters.dueTo === range.to &&
    filters.paymentFrom === range.from &&
    filters.paymentTo === range.to
    ? month
    : '';
}

export function applyLedgerMonthFilter(filters: FinancialLedgerFilters, month: string): FinancialLedgerFilters {
  if (!month) {
    return {
      ...filters,
      dueFrom: undefined,
      dueTo: undefined,
      paymentFrom: undefined,
      paymentTo: undefined,
      page: 1,
    };
  }

  const range = ledgerMonthRange(month);
  return {
    ...filters,
    dueFrom: range.from,
    dueTo: range.to,
    paymentFrom: range.from,
    paymentTo: range.to,
    page: 1,
  };
}

function ledgerMonthRange(month: string): { from: string; to: string } {
  const [yearPart, monthPart] = month.split('-');
  const year = Number(yearPart);
  const monthNumber = Number(monthPart);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(lastDay).padStart(2, '0')}`,
  };
}

const field = 'mt-1 block h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40';
const check = 'h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500';

/** The fields under the toolbar's Filter button. */
export function LedgerFilterFields({ filters, onChange }: { filters: FinancialLedgerFilters; onChange: (filters: FinancialLedgerFilters) => void }) {
  const setFilter = (patch: FinancialLedgerFilters) => onChange({ ...filters, ...patch, page: 1 });
  return (
    <div className="space-y-3 p-1 text-xs font-semibold text-slate-700">
      <label className="block">
        {businessLabels.common.status}
        <select
          value={filters.status ?? ''}
          onChange={(event) => onChange(applyLedgerStatusFilter(filters, (event.target.value || undefined) as FinancialLedgerStatusFilter | undefined))}
          className={field}
        >
          <option value="">Any Status / أي حالة</option>
          {statusFilters.map((status) => <option key={status} value={status}>{ledgerStatusLabels[status]}</option>)}
        </select>
      </label>
      <label className="block">
        Month / الشهر
        <input type="month" value={getLedgerMonthFilterValue(filters)} onChange={(event) => onChange(applyLedgerMonthFilter(filters, event.target.value))} className={field} />
        <span className="mt-1 block text-[11px] font-normal leading-snug text-slate-500">Applies to due dates and payment dates.</span>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={filters.includeCancelled ?? false} onChange={(event) => setFilter({ includeCancelled: event.target.checked })} className={check} />
        {businessLabels.ledger.includeCancelled}
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={filters.correctedOnly ?? false} onChange={(event) => setFilter({ correctedOnly: event.target.checked })} className={check} />
        Corrected Records / السجلات المصححة
      </label>
    </div>
  );
}
