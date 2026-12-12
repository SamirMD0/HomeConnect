import { useState } from 'react';
import { useAuth } from '../../../hooks/useAuth';
import { InventoryDashboardCards } from '../../inventory/components/InventoryDashboardCards';
import { SalesByDayChart } from '../components/charts/SalesByDayChart';
import { DashboardSectionBoundary } from '../components/layout/DashboardSectionBoundary';
import { DashboardShell } from '../components/layout/DashboardShell';
import { CustomerAnalytics } from '../components/sections/CustomerAnalytics';
import { MonthEndSnapshot } from '../components/sections/MonthEndSnapshot';
import { ProductAnalytics } from '../components/sections/ProductAnalytics';
import { SalesAnalytics } from '../components/sections/SalesAnalytics';
import { SectionState } from '../components/sections/SectionState';
import { ServiceAnalytics } from '../components/sections/ServiceAnalytics';
import { SupplierAnalytics } from '../components/sections/SupplierAnalytics';
import {
  useCustomerAnalytics,
  useMonthEnd,
  useProductAnalytics,
  useSalesAnalytics,
  useServiceAnalytics,
  useSupplierAnalytics,
} from '../hooks/useDashboard';
import { useDashboardFilters } from '../hooks/useDashboardFilters';

/*
 * One page per area, each fetching only its own data. The Overview stays on
 * DashboardPage at "/".
 */

export function SalesDashboardPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const filters = useDashboardFilters();
  const sales = useSalesAnalytics(filters.effectiveQuery);
  const [selectedMonth, setSelectedMonth] = useState('');
  const businessDate = sales.data?.meta.businessDate ?? new Date().toISOString().slice(0, 10);
  const month = selectedMonth || businessDate.slice(0, 7);
  const monthEnd = useMonthEnd(month, isAdmin);
  return (
    <DashboardShell
      title={{ en: 'Sales Dashboard', ar: 'لوحة المبيعات' }}
      filters={filters}
      refreshing={sales.isFetching || monthEnd.isFetching}
      generatedAt={sales.data?.meta.generatedAt}
    >
      <div className="dashboard-panel p-5 lg:p-8">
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
      <div className="dashboard-chapters">
        <DashboardSectionBoundary>
          <SalesAnalytics
            data={sales.data?.data}
            isLoading={sales.isLoading}
            isError={sales.isError}
            onRetry={() => sales.refetch()}
          />
        </DashboardSectionBoundary>
        {isAdmin && (
          <DashboardSectionBoundary>
            <MonthEndSnapshot
              month={month}
              onMonthChange={setSelectedMonth}
              data={monthEnd.data?.data}
              isLoading={monthEnd.isLoading}
              isError={monthEnd.isError}
              onRetry={() => monthEnd.refetch()}
            />
          </DashboardSectionBoundary>
        )}
      </div>
    </DashboardShell>
  );
}

export function CustomersDashboardPage() {
  const filters = useDashboardFilters();
  const customer = useCustomerAnalytics(filters.effectiveQuery);
  return (
    <DashboardShell
      title={{ en: 'Customers Dashboard', ar: 'لوحة الزبائن' }}
      filters={filters}
      refreshing={customer.isFetching}
      generatedAt={customer.data?.meta.generatedAt}
    >
      <div className="dashboard-chapters">
        <DashboardSectionBoundary>
          <CustomerAnalytics
            data={customer.data?.data}
            isLoading={customer.isLoading}
            isError={customer.isError}
            onRetry={() => customer.refetch()}
          />
        </DashboardSectionBoundary>
      </div>
    </DashboardShell>
  );
}

export function SuppliersDashboardPage() {
  const filters = useDashboardFilters();
  const supplier = useSupplierAnalytics(filters.effectiveQuery);
  return (
    <DashboardShell
      title={{ en: 'Suppliers Dashboard', ar: 'لوحة المورّدين' }}
      filters={filters}
      refreshing={supplier.isFetching}
      generatedAt={supplier.data?.meta.generatedAt}
    >
      <div className="dashboard-chapters">
        <DashboardSectionBoundary>
          <SupplierAnalytics
            data={supplier.data?.data}
            isLoading={supplier.isLoading}
            isError={supplier.isError}
            onRetry={() => supplier.refetch()}
          />
        </DashboardSectionBoundary>
      </div>
    </DashboardShell>
  );
}

export function InventoryDashboardPage() {
  const filters = useDashboardFilters();
  const product = useProductAnalytics(filters.effectiveQuery);
  return (
    <DashboardShell
      title={{ en: 'Inventory Dashboard', ar: 'لوحة المخزون' }}
      filters={filters}
      refreshing={product.isFetching}
      generatedAt={product.data?.meta.generatedAt}
    >
      <div className="dashboard-chapters">
        <DashboardSectionBoundary>
          <InventoryDashboardCards />
        </DashboardSectionBoundary>
        <DashboardSectionBoundary>
          <ProductAnalytics
            data={product.data?.data}
            isLoading={product.isLoading}
            isError={product.isError}
            onRetry={() => product.refetch()}
          />
        </DashboardSectionBoundary>
      </div>
    </DashboardShell>
  );
}

export function ServiceDashboardPage() {
  const filters = useDashboardFilters();
  const service = useServiceAnalytics(filters.effectiveQuery);
  return (
    <DashboardShell
      title={{ en: 'After-Sales Dashboard', ar: 'لوحة ما بعد البيع' }}
      filters={filters}
      refreshing={service.isFetching}
      generatedAt={service.data?.meta.generatedAt}
    >
      <div className="dashboard-chapters">
        <DashboardSectionBoundary>
          <ServiceAnalytics
            data={service.data?.data}
            isLoading={service.isLoading}
            isError={service.isError}
            onRetry={() => service.refetch()}
          />
        </DashboardSectionBoundary>
      </div>
    </DashboardShell>
  );
}
