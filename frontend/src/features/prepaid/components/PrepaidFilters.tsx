import React from 'react';
import { X } from 'lucide-react';
import { buttonClasses } from '../../../components/ui/Button';
import { TableToolbar } from '../../../components/ui/TableToolbar';
import { PrepaidFilters as PrepaidFiltersType, PrepaidStatusFilter } from '../types/prepaid.types';
import {
  countActivePrepaidFilters,
  hasActivePrepaidFilters,
  resetPrepaidFilters,
} from '../utils/prepaid-query';
import { businessLabels } from '../../../shared/labels/business-labels';
import { prepaidStatusLabels } from '../utils/prepaid-labels';

interface PrepaidFiltersProps {
  filters: PrepaidFiltersType;
  onChange: (filters: PrepaidFiltersType) => void;
  onRefresh?: () => void;
}

const statusTabs: Array<{ value: PrepaidStatusFilter; label: string }> = [
  { value: 'PENDING', label: prepaidStatusLabels.PENDING },
  { value: 'DELIVERED', label: prepaidStatusLabels.DELIVERED },
  { value: 'CANCELLED', label: prepaidStatusLabels.CANCELLED },
  { value: 'ALL', label: 'All / الكل' },
];

const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40';

export const PrepaidFilters: React.FC<PrepaidFiltersProps> = ({ filters, onChange, onRefresh }) => {
  // Every filter change returns to page 1; otherwise the user can land on an
  // out-of-range page and see an empty table.
  const update = (patch: PrepaidFiltersType) => onChange({ ...filters, ...patch, page: 1 });

  return (
    <div className="no-print space-y-3">
      <div role="tablist" aria-label={businessLabels.prepaid.status} className="flex flex-wrap gap-1 border-b border-slate-200">
        {statusTabs.map((tab) => {
          const isActive = (filters.status ?? 'PENDING') === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => update({ status: tab.value })}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${
                isActive ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <TableToolbar
        search={{
          value: filters.search ?? '',
          onChange: (search) => update({ search }),
          label: businessLabels.common.search,
          placeholder: `${businessLabels.common.search} — ${businessLabels.common.customer} / ${businessLabels.prepaid.item}`,
        }}
        onRefresh={onRefresh}
        actions={hasActivePrepaidFilters(filters) && (
          <button type="button" onClick={() => onChange(resetPrepaidFilters())} className={buttonClasses('secondary')}>
            <X className="size-4" aria-hidden="true" />
            {businessLabels.common.cancel}
          </button>
        )}
        filter={{
          active: countActivePrepaidFilters(filters),
          content: (
            <div className="space-y-3 p-1 text-sm font-medium text-slate-700">
              <label className="block">
                From
                <input type="date" value={filters.dateFrom ?? ''} onChange={(event) => update({ dateFrom: event.target.value || undefined })} className={field} />
              </label>
              <label className="block">
                To
                <input type="date" value={filters.dateTo ?? ''} onChange={(event) => update({ dateTo: event.target.value || undefined })} className={field} />
              </label>
              <label className="block">
                Sort by
                <select value={filters.sortBy ?? 'createdAt'} onChange={(event) => update({ sortBy: event.target.value as PrepaidFiltersType['sortBy'] })} className={field}>
                  <option value="createdAt">{businessLabels.common.created}</option>
                  <option value="customerName">{businessLabels.common.customer}</option>
                  <option value="adminDebt">{businessLabels.prepaid.adminDebt}</option>
                </select>
              </label>
              <label className="block">
                Order
                <select value={filters.sortOrder ?? 'desc'} onChange={(event) => update({ sortOrder: event.target.value as PrepaidFiltersType['sortOrder'] })} className={field}>
                  <option value="desc">Newest first</option>
                  <option value="asc">Oldest first</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(filters.fullyPaidOnly)}
                  onChange={(event) => update({ fullyPaidOnly: event.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                {businessLabels.prepaid.fullyPaidOnly}
              </label>
            </div>
          ),
        }}
      />
    </div>
  );
};
