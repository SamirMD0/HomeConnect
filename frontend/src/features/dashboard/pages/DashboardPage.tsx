import { ChequeAlerts } from '../../treasury/ChequeAlerts';
import { StockExceptionAlerts } from '../../inventory/components/StockExceptionAlerts';
import { Zap } from 'lucide-react';
import { useAuth } from '../../../hooks/useAuth';
import { dashboardLabels } from '../config/dashboard-labels';
import { QuickActions } from '../components/QuickActions';
import { DashboardSection } from '../components/layout/DashboardSection';
import { DashboardShell } from '../components/layout/DashboardShell';
import { TODAY_KPI_KEYS, TodayRail } from '../components/layout/TodayRail';
import { TodayBanner } from '../components/layout/TodayBanner';
import { KpiStrip } from '../components/kpi/KpiStrip';
import { DashboardSectionBoundary } from '../components/layout/DashboardSectionBoundary';
import { SalesByDayChart } from '../components/charts/SalesByDayChart';
import { ActivityFeed } from '../components/sections/ActivityFeed';
import { AlertsCenter } from '../components/sections/AlertsCenter';
import { SectionState } from '../components/sections/SectionState';
import { BranchesOverview } from '../components/sections/BranchesOverview';
import { useShowBranchColumn } from '../../branches/scope/branch-ui';
import {
  useCustomerAnalytics,
  useDashboardActivity,
  useDashboardAlerts,
  useDashboardOverview,
  useSalesAnalytics,
  useSupplierAnalytics,
} from '../hooks/useDashboard';
import { useDashboardFilters } from '../hooks/useDashboardFilters';

const anchorIds = {
  alerts: 'dashboard-alerts',
} as const;

/** Overview: what needs attention today. Each area has its own dashboard under /dashboards. */
export function DashboardPage() {
  const { user } = useAuth();
  const showBranches = useShowBranchColumn();
  const filters = useDashboardFilters();
  const { effectiveQuery } = filters;
  const overview = useDashboardOverview(effectiveQuery);
  const customer = useCustomerAnalytics(effectiveQuery);
  const supplier = useSupplierAnalytics(effectiveQuery);
  const sales = useSalesAnalytics(effectiveQuery);
  const alerts = useDashboardAlerts(effectiveQuery);
  const activity = useDashboardActivity();
  const businessDate = overview.data?.meta.businessDate ?? new Date().toISOString().slice(0, 10);
  const refreshing = [overview, customer, supplier, sales, alerts, activity].some((result) => result.isFetching);

  return (
    <DashboardShell
      title={{ en: 'Overview', ar: 'نظرة عامة' }}
      filters={filters}
      refreshing={refreshing}
      generatedAt={overview.data?.meta.generatedAt}
    >
      {user?.role === 'ADMIN' && <ChequeAlerts />}
      {user?.role === 'ADMIN' && <StockExceptionAlerts />}
      <div className="grid gap-4 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <TodayRail
          businessDate={businessDate}
          kpis={overview.data?.data.kpis}
          isLoading={overview.isLoading}
          alerts={alerts.data?.data}
          alertsAnchorId={anchorIds.alerts}
        />

        <div className="dashboard-panel min-w-0 divide-y divide-slate-200">
          <DashboardSectionBoundary>
            <KpiStrip
              kpis={overview.data?.data.kpis}
              exclude={TODAY_KPI_KEYS}
              isLoading={overview.isLoading}
              isError={overview.isError}
              onRetry={() => overview.refetch()}
            />
          </DashboardSectionBoundary>

          <div className="p-5 lg:p-8">
            <TodayBanner totals={sales.data?.data.totals} />
          </div>

          <div className="p-5 lg:p-8">
            <DashboardSectionBoundary>
              <SectionState
                isLoading={sales.isLoading}
                isError={sales.isError}
                onRetry={() => sales.refetch()}
                emptyText="No sales activity / لا توجد حركة مبيعات"
              >
                <SalesByDayChart data={sales.data?.data.salesByDay ?? []} />
              </SectionState>
            </DashboardSectionBoundary>
          </div>
        </div>
      </div>

      <div className="dashboard-chapters">
        <div>
          <DashboardSectionBoundary>
            <DashboardSection title={dashboardLabels.quickActions} icon={Zap}>
              <QuickActions />
            </DashboardSection>
          </DashboardSectionBoundary>
        </div>

        {showBranches && (
          <DashboardSectionBoundary>
            <BranchesOverview
              customer={customer.data?.data}
              supplier={supplier.data?.data}
              isLoading={customer.isLoading}
              isError={customer.isError}
              onRetry={() => {
                void customer.refetch();
                void supplier.refetch();
              }}
            />
          </DashboardSectionBoundary>
        )}

        <div id={anchorIds.alerts} className="scroll-mt-28">
          <DashboardSectionBoundary>
            <AlertsCenter
              data={alerts.data?.data}
              isLoading={alerts.isLoading}
              isError={alerts.isError}
              onRetry={() => alerts.refetch()}
            />
          </DashboardSectionBoundary>
        </div>

        <DashboardSectionBoundary>
          <ActivityFeed
            data={activity.data?.data}
            isLoading={activity.isLoading}
            isError={activity.isError}
            onRetry={() => activity.refetch()}
            businessDate={businessDate}
          />
        </DashboardSectionBoundary>
      </div>
    </DashboardShell>
  );
}
