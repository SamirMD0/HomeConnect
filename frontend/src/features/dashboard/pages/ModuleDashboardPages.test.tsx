import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const authState = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'EMPLOYEE' }));
vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', role: authState.role, fullName: 'Owner' } }),
}));

const hooks = vi.hoisted(() => {
  const result = () => ({ data: undefined, isLoading: false, isError: false, isFetching: false, refetch: () => {} });
  return {
    useDashboardOverview: vi.fn(result),
    useCustomerAnalytics: vi.fn(result),
    useSupplierAnalytics: vi.fn(result),
    useServiceAnalytics: vi.fn(result),
    useSalesAnalytics: vi.fn(result),
    useProductAnalytics: vi.fn(result),
    useDashboardAlerts: vi.fn(result),
    useMonthEnd: vi.fn(result),
    useDashboardActivity: vi.fn(result),
    useRefreshDashboard: vi.fn(() => () => {}),
  };
});
vi.mock('../hooks/useDashboard', () => hooks);

vi.mock('../components/sections/SalesAnalytics', () => ({ SalesAnalytics: () => <section>Sales analytics section</section> }));
vi.mock('../components/sections/CustomerAnalytics', () => ({ CustomerAnalytics: () => <section>Customer analytics section</section> }));
vi.mock('../components/sections/SupplierAnalytics', () => ({ SupplierAnalytics: () => <section>Supplier analytics section</section> }));
vi.mock('../components/sections/ServiceAnalytics', () => ({ ServiceAnalytics: () => <section>Service analytics section</section> }));
vi.mock('../components/sections/ProductAnalytics', () => ({ ProductAnalytics: () => <section>Product analytics section</section> }));
vi.mock('../components/sections/MonthEndSnapshot', () => ({ MonthEndSnapshot: () => <section>Month-end section</section> }));
vi.mock('../components/charts/SalesByDayChart', () => ({ SalesByDayChart: () => <div>Sales by day chart</div> }));
vi.mock('../../inventory/components/InventoryDashboardCards', () => ({ InventoryDashboardCards: () => <section>Inventory cards section</section> }));

vi.mock('../../treasury/ChequeAlerts', () => ({ ChequeAlerts: () => <section>Cheque alerts</section> }));
vi.mock('../../inventory/components/StockExceptionAlerts', () => ({ StockExceptionAlerts: () => <section>Stock exception alerts</section> }));
vi.mock('../components/QuickActions', () => ({ QuickActions: () => <div>Quick actions</div> }));
vi.mock('../components/layout/TodayRail', () => ({ TODAY_KPI_KEYS: [], TodayRail: () => <aside>Today rail</aside> }));
vi.mock('../components/layout/TodayBanner', () => ({ TodayBanner: () => <div>Today banner</div> }));
vi.mock('../components/kpi/KpiStrip', () => ({ KpiStrip: () => <div>KPI strip</div> }));
vi.mock('../components/sections/AlertsCenter', () => ({ AlertsCenter: () => <section>Alerts center</section> }));
vi.mock('../components/sections/ActivityFeed', () => ({ ActivityFeed: () => <section>Activity feed</section> }));
vi.mock('../components/sections/BranchesOverview', () => ({ BranchesOverview: () => <section>Branches overview</section> }));
vi.mock('../../branches/scope/branch-ui', () => ({ useShowBranchColumn: () => true }));

import { DashboardPage } from './DashboardPage';
import {
  CustomersDashboardPage,
  InventoryDashboardPage,
  SalesDashboardPage,
  ServiceDashboardPage,
  SuppliersDashboardPage,
} from './ModuleDashboardPages';

function render(Page: React.FC) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <Page />
    </MemoryRouter>
  );
}

const dataHooks = [
  'useCustomerAnalytics',
  'useSupplierAnalytics',
  'useServiceAnalytics',
  'useSalesAnalytics',
  'useProductAnalytics',
  'useDashboardOverview',
  'useDashboardAlerts',
  'useDashboardActivity',
] as const;

function calledHooks() {
  return dataHooks.filter((name) => hooks[name].mock.calls.length > 0);
}

describe('module dashboard pages', () => {
  beforeEach(() => {
    authState.role = 'ADMIN';
    for (const hook of Object.values(hooks)) hook.mockClear();
  });

  it('Sales page fetches only sales data', () => {
    const html = render(SalesDashboardPage);
    expect(calledHooks()).toEqual(['useSalesAnalytics']);
    expect(hooks.useMonthEnd).toHaveBeenCalled();
    expect((hooks.useMonthEnd.mock.calls[0] as unknown[])[1]).toBe(true);
    expect(html).toContain('Sales Dashboard');
    expect(html).toContain('Sales by day chart');
    expect(html).toContain('Sales analytics section');
    expect(html).toContain('Month-end section');
  });

  it('Sales page hides month-end from employees', () => {
    authState.role = 'EMPLOYEE';
    const html = render(SalesDashboardPage);
    expect((hooks.useMonthEnd.mock.calls[0] as unknown[])[1]).toBe(false);
    expect(html).not.toContain('Month-end section');
  });

  it('Customers page fetches only customer data', () => {
    const html = render(CustomersDashboardPage);
    expect(calledHooks()).toEqual(['useCustomerAnalytics']);
    expect(hooks.useMonthEnd).not.toHaveBeenCalled();
    expect(html).toContain('Customers Dashboard');
    expect(html).toContain('Customer analytics section');
  });

  it('Suppliers page fetches only supplier data', () => {
    const html = render(SuppliersDashboardPage);
    expect(calledHooks()).toEqual(['useSupplierAnalytics']);
    expect(html).toContain('Suppliers Dashboard');
    expect(html).toContain('Supplier analytics section');
  });

  it('Inventory page shows stock cards and product analytics only', () => {
    const html = render(InventoryDashboardPage);
    expect(calledHooks()).toEqual(['useProductAnalytics']);
    expect(html).toContain('Inventory Dashboard');
    expect(html).toContain('Inventory cards section');
    expect(html).toContain('Product analytics section');
  });

  it('Service page fetches only service data', () => {
    const html = render(ServiceDashboardPage);
    expect(calledHooks()).toEqual(['useServiceAnalytics']);
    expect(html).toContain('After-Sales Dashboard');
    expect(html).toContain('Service analytics section');
  });

  it('Overview keeps today, alerts, branches and activity, and drops module sections', () => {
    const html = render(DashboardPage);
    expect(calledHooks().sort()).toEqual(
      [
        'useCustomerAnalytics',
        'useDashboardActivity',
        'useDashboardAlerts',
        'useDashboardOverview',
        'useSalesAnalytics',
        'useSupplierAnalytics',
      ].sort()
    );
    expect(hooks.useMonthEnd).not.toHaveBeenCalled();
    for (const text of ['Cheque alerts', 'Today rail', 'KPI strip', 'Quick actions', 'Branches overview', 'Alerts center', 'Activity feed']) {
      expect(html).toContain(text);
    }
    for (const text of ['Product analytics section', 'Service analytics section', 'Inventory cards section', 'Customer analytics section']) {
      expect(html).not.toContain(text);
    }
  });
});
