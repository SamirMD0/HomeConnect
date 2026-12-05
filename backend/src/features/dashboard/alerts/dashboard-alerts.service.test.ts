import { describe, expect, it, vi } from 'vitest';
import { DASHBOARD_ALERT_THRESHOLDS } from '../dashboard.config';
import { DashboardAlertsService } from './dashboard-alerts.service';
import { resolveDashboardRange } from '../shared/dashboard-range';

const { receivables } = vi.hoisted(() => ({ receivables: vi.fn(async () => ({ followUpCounts: { contactToday: 7, brokePromise: 2 } })) }));
vi.mock('../../financial/receivables/receivables.service', () => ({ ReceivablesService: { getReceivables: receivables } }));
vi.mock('../customer/customer-analytics.service', () => ({ CustomerAnalyticsService: { get: async () => ({ ageDistribution: [], totals: { overdueCustomers: 0 }, topDebtors: [] }) } }));
vi.mock('../supplier/supplier-analytics.service', () => ({ SupplierAnalyticsService: { get: async () => ({ totals: { suppliersWithBalance: 0, owed: '0.00' }, topBalances: [] }) } }));
vi.mock('../service/service-analytics.service', () => ({ ServiceAnalyticsService: { get: async () => ({ totals: { aging: 0 }, agingJobs: [] }) } }));
vi.mock('../service/service-analytics.repository', () => ({ ServiceAnalyticsRepository: { load: async () => [] } }));
vi.mock('../product/product-analytics.repository', () => ({ ProductAnalyticsRepository: { load: async () => ({ products: [] }) } }));

describe('dashboard alert configuration', () => {
  it('links the scoped collections alert to Contact today with the broken-promise count', async () => {
    const scope = { mode: 'single' as const, branchIds: ['b1'] };
    const result = await DashboardAlertsService.get(resolveDashboardRange({}, '2026-12-05'), { includeAdminData: false, includeArchived: false }, scope);
    expect(receivables).toHaveBeenCalledWith(expect.objectContaining({ onlyWithBalance: true }), scope);
    expect(result.alerts).toContainEqual(expect.objectContaining({ key: 'collections-contact-today', count: 7, route: '/receivables?followUp=contactToday', label: expect.objectContaining({ en: '7 customers to contact today · 2 broke a promise' }) }));
  });
  it('still loads the dashboard when follow-up counts fail, and says "customer" for one', async () => {
    const scope = { mode: 'single' as const, branchIds: ['b1'] };
    const range = resolveDashboardRange({}, '2026-12-05');
    const options = { includeAdminData: false, includeArchived: false };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    receivables.mockRejectedValueOnce(new Error('race'));
    const failed = await DashboardAlertsService.get(range, options, scope);
    expect(failed.alerts.some(alert => alert.key === 'collections-contact-today')).toBe(false);
    quiet.mockRestore();
    receivables.mockResolvedValueOnce({ followUpCounts: { contactToday: 1, brokePromise: 0 } });
    const one = await DashboardAlertsService.get(range, options, scope);
    expect(one.alerts).toContainEqual(expect.objectContaining({ key: 'collections-contact-today', severity: 'warning', label: expect.objectContaining({ en: '1 customer to contact today · 0 broke a promise' }) }));
  });
  it('keeps operational thresholds centralized and explicit', () => {
    expect(DASHBOARD_ALERT_THRESHOLDS).toEqual({
      largeCustomerBalance: '1000.00',
      agingServiceJobDays: 30,
      companyServiceJobDays: 14,
      readyForPickupDays: 7,
      supplierPayablesDueSoonDays: 7,
    });
  });
});
