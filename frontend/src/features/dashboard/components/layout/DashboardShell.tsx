import type { ReactNode } from 'react';
import type { BilingualText } from '../../config/dashboard-labels';
import { useRefreshDashboard } from '../../hooks/useDashboard';
import type { DashboardFilters } from '../../hooks/useDashboardFilters';
import { DashboardFilterBar } from './DashboardFilterBar';

export function DashboardShell({
  title,
  filters,
  refreshing,
  generatedAt,
  children,
}: {
  title: BilingualText;
  filters: DashboardFilters;
  refreshing: boolean;
  generatedAt?: string;
  children: ReactNode;
}) {
  const refresh = useRefreshDashboard();
  return (
    <div className={`dashboard-shell${filters.numbersHidden ? ' numbers-hidden' : ''}`}>
      <h1 className="flex items-baseline gap-3 text-2xl font-bold tracking-tight text-slate-900">
        <span>{title.en}</span>
        <span dir="rtl" className="text-base font-medium text-slate-500">
          {title.ar}
        </span>
      </h1>
      <DashboardFilterBar
        query={filters.query}
        onChange={filters.setQuery}
        onRefresh={refresh}
        isRefreshing={refreshing}
        generatedAt={generatedAt}
        numbersHidden={filters.numbersHidden}
        onToggleNumbers={filters.toggleNumbers}
      />
      {children}
    </div>
  );
}
