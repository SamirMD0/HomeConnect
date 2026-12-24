import React, { useEffect, useState } from 'react';
import { buttonClasses } from '../../../components/ui/Button';
import { TableToolbar } from '../../../components/ui/TableToolbar';
import { ReceivableFilters, ReceivableTier, ReceivableTierCounts } from '../types/receivables.types';
import { hasActiveReceivableFilters } from '../utils/receivables-query';
import { getReceivableTierStyle, receivableTierHints, receivableTierOrder } from '../utils/receivables-tier';

interface ReceivablesFiltersProps {
  filters: ReceivableFilters;
  tierCounts: ReceivableTierCounts;
  /** Customers with nothing left to pay, shown as their own section. */
  paidCount?: number;
  onChange: (filters: ReceivableFilters) => void;
  onRefresh?: () => void;
}

const SEARCH_DEBOUNCE_MS = 300;

export function resetReceivableFilters(filters: ReceivableFilters): ReceivableFilters {
  return {
    ...filters,
    search: undefined,
    month: undefined,
    tier: [],
    paid: false,
    onlyWithBalance: false,
    includeInactive: false,
    page: 1,
  };
}

export const ReceivablesFilters: React.FC<ReceivablesFiltersProps> = ({
  filters,
  tierCounts,
  paidCount,
  onChange,
  onRefresh,
}) => {
  const [searchDraft, setSearchDraft] = useState(filters.search ?? '');
  const showingPaid = Boolean(filters.paid);
  const activeTiers = showingPaid ? [] : filters.tier ?? [];
  const setFilter = (patch: ReceivableFilters) => onChange({ ...filters, ...patch, page: 1 });

  // Keep the input in sync when filters are cleared from outside this component.
  useEffect(() => {
    setSearchDraft(filters.search ?? '');
  }, [filters.search]);

  useEffect(() => {
    if (searchDraft === (filters.search ?? '')) return;

    const timeout = window.setTimeout(() => {
      onChange({ ...filters, search: searchDraft || undefined, page: 1 });
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchDraft]);

  const toggleTier = (tier: ReceivableTier) => {
    const next = activeTiers.includes(tier)
      ? activeTiers.filter((value) => value !== tier)
      : [...activeTiers, tier];
    setFilter({ tier: next, paid: false });
  };

  return (
    <section aria-label="Accounts receivable filters" className="no-print space-y-3">
      <TableToolbar
        search={{ value: searchDraft, onChange: setSearchDraft, label: 'Customer search', placeholder: 'Name or phone' }}
        onRefresh={onRefresh}
        actions={hasActiveReceivableFilters(filters) && (
          <button
            type="button"
            onClick={() => onChange(resetReceivableFilters(filters))}
            className={buttonClasses('secondary')}
          >
            Clear filters
          </button>
        )}
      />

      <div className="flex flex-wrap items-center gap-4 text-sm font-medium text-slate-700">
        <label className="inline-flex items-center gap-2">
          Month
          <input
            type="month"
            value={filters.month ?? ''}
            onChange={(event) => setFilter({ month: event.target.value || undefined })}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40"
          />
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={filters.onlyWithBalance ?? false}
            onChange={(event) => setFilter({ onlyWithBalance: event.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          Only customers with a balance
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={filters.includeInactive ?? false}
            onChange={(event) => setFilter({ includeInactive: event.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          Include inactive customers
        </label>
      </div>

      <div className="border-t border-slate-100 pt-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Standing</p>
        <p className="mb-2 mt-1 text-xs text-slate-500">
          Starts from days late (Watch up to 30, Late 31-60, Severe 61-90, Critical over 90). After 30 days: never paid is Critical, under 25% paid is one step worse, 75% or more paid is one step better. Hover a chip for its exact rule.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={activeTiers.length === 0 && !showingPaid}
            onClick={() => setFilter({ tier: [], paid: false })}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30 ${
              activeTiers.length === 0 && !showingPaid
                ? 'bg-brand-100 text-brand-800'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All
          </button>
          {receivableTierOrder.map((tier) => {
            const style = getReceivableTierStyle(tier);
            const isActive = activeTiers.includes(tier);

            return (
              <button
                key={tier}
                type="button"
                aria-pressed={isActive}
                title={receivableTierHints[tier]}
                onClick={() => toggleTier(tier)}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30 ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${style.dotClass}`} aria-hidden="true" />
                {style.filterLabel}
                <span
                  className={`tabular-nums text-xs ${isActive ? 'text-slate-300' : 'text-slate-500'}`}
                >
                  {tierCounts[tier] ?? 0}
                </span>
              </button>
            );
          })}
          {paidCount !== undefined && (
            <span className="flex items-stretch gap-2">
            {/* Its own group: paid customers are not a standing tier. Divider and chip wrap together. */}
            <span className="ml-1 w-px bg-slate-200" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={showingPaid}
              onClick={() => setFilter({ paid: !showingPaid, tier: [], followUp: undefined })}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30 ${
                showingPaid ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/20 hover:bg-emerald-100'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${showingPaid ? 'bg-white' : 'bg-emerald-500'}`} aria-hidden="true" />
              Fully paid
              <span className={`tabular-nums text-xs ${showingPaid ? 'text-emerald-100' : 'text-emerald-700'}`}>{paidCount}</span>
            </button>
            </span>
          )}
        </div>
      </div>
    </section>
  );
};
