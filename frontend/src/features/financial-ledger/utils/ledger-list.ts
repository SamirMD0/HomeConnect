import type { ListQueryState } from '../../../components/ui';
import { todayAsBusinessDate } from '../../customer-financial/utils/business-date';
import type { FinancialLedgerFilters, FinancialLedgerStatusFilter, FinancialLedgerTypeFilter } from '../types/financial-ledger.types';

/** The ledger's filters as the saved list state keeps them, and back. */
export function toLedgerFilters(query: ListQueryState): FinancialLedgerFilters {
  const saved = query.filters;
  return {
    type: (saved.type || 'ALL') as FinancialLedgerTypeFilter,
    status: (saved.status || undefined) as FinancialLedgerStatusFilter | undefined,
    search: query.search || undefined,
    dueFrom: saved.dueFrom || undefined,
    dueTo: saved.dueTo || undefined,
    paymentFrom: saved.paymentFrom || undefined,
    paymentTo: saved.paymentTo || undefined,
    includeCancelled: saved.cancelled === 'yes',
    includeCompleted: saved.completed === 'yes',
    correctedOnly: saved.corrected === 'yes',
    page: query.page,
    limit: query.pageSize,
    sortBy: 'createdAt',
    sortOrder: 'desc',
  };
}

export function fromLedgerFilters(filters: FinancialLedgerFilters): { search: string; filters: Record<string, string> } {
  return {
    search: filters.search ?? '',
    filters: {
      type: filters.type ?? 'ALL',
      status: filters.status ?? '',
      dueFrom: filters.dueFrom ?? '',
      dueTo: filters.dueTo ?? '',
      paymentFrom: filters.paymentFrom ?? '',
      paymentTo: filters.paymentTo ?? '',
      cancelled: filters.includeCancelled ? 'yes' : '',
      completed: filters.includeCompleted ? 'yes' : '',
      corrected: filters.correctedOnly ? 'yes' : '',
    },
  };
}

/** What a link from the menu, the dashboard or a notification asks for; null when the address asks for nothing. */
export function linkedLedgerFilters(view: string | null, range: string | null): FinancialLedgerFilters | null {
  const type = view === 'payments' ? 'PAYMENT' : view === 'plans' ? 'INSTALLMENT_PLAN' : null;
  if (!type && range !== 'today') return null;
  const today = range === 'today' ? todayAsBusinessDate() : undefined;
  return { type: type ?? 'ALL', paymentFrom: today, paymentTo: today };
}
