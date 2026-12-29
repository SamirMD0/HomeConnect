import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { auth, rows, exportCsv } = vi.hoisted(() => ({
  auth: { user: { role: 'ADMIN' } as { role: 'ADMIN' | 'EMPLOYEE' } },
  rows: { value: undefined as unknown },
  exportCsv: vi.fn(),
}));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../features/reports/hooks/useReportRows', () => ({ useReportRows: () => rows.value }));
vi.mock('../features/reports/components/MonthlyReview', () => ({ MonthlyReview: () => <div>Monthly Review Loaded</div> }));
vi.mock('../features/reports/components/AnalysisPortal', () => ({ AnalysisPortal: () => <div>Analysis Portal Loaded</div> }));
vi.mock('../features/reports/hooks/useAnalysis', () => ({ useAnalysis: () => ({ data: undefined, isFetching: false, refetch: vi.fn() }) }));
vi.mock('../features/reports/api/report-rows.api', () => ({ reportRowsApi: { exportCsv } }));

import { ReportDetailPage } from './ReportDetailPage';
import { reportDefinitions } from '../features/reports/reports.registry';

const meta = { from: '2026-08-01', to: '2026-08-17', previousFrom: '2026-07-15', previousTo: '2026-07-31', preset: 'thisMonth', generatedAt: '2026-08-17T09:00:00.000Z', currency: 'USD' };

const populated = {
  data: { meta, data: { summary: { count: 2, totalAmount: '450.00' }, rows: [
    { id: 'p1', customer: { id: 'c1', name: 'Rami' }, amount: '250.00', paymentDate: '2026-08-05', paymentMethod: 'CASH', reference: 'R-1' },
    { id: 'p2', customer: { id: 'c2', name: 'ليلى' }, amount: '200.00', paymentDate: '2026-08-09', paymentMethod: 'CASH', reference: null },
  ] } },
  isLoading: false, isError: false, isFetching: false, refetch: vi.fn(),
};

describe('Report detail page', () => {
  it('discloses saved and estimated costs with losses shown separately', () => {
    rows.value = withRows({netSales: '2200.00', costOfGoods: '1540.00', grossProfit: '660.00', costBasis: 'MIXED', estimatedLineCount: 1, estimatedSalesValue: '1000.00'}, [], {
      currency: 'USD', costBasis: 'MIXED', branchScope: {mode: 'all', branchIds: ['b'], includeUnassigned: true},
      losses: {currency: 'USD', totalLossUsd: '30.00', estimatedLineCount: 0, rows: [{id: 'loss', kind: 'DAMAGED_RETURN_LOSS', amountUsd: '30.00', costBasis: 'ACTUAL'}]},
    });
    const html = render('profit');
    expect(html).toContain('Mixed');
    expect(html).toContain('Estimated sale lines');
    expect(html).toContain('$1,000.00');
    expect(html).toContain('Losses');
    expect(html).toContain('$30.00');
    expect(html).toContain('الخسائر');
    expect(html).toContain('USD');
    expect(html).toContain('All branches');
    expect(html).toContain('Unassigned');
  });

  it('discloses in-transit value, missing costs and unknown potential profit', () => {
    rows.value = withRows({inTransitValue: '608.00', totalInventoryValue: '6180.00', potentialProfit: null, costBasis: 'MIXED'}, [], {
      currency: 'USD', costBasis: 'MIXED', branchScope: {mode: 'all', branchIds: ['b']},
      missingCostProducts: [{id: 'missing', name: 'Made-up heater'}],
      inTransit: [{productId: 'p', product: {name: 'Made-up fridge'}, quantity: 2, stockValue: '608.00', costBasis: 'ACTUAL', transfer: {id: 't', number: 'TR-DEMO', fromBranch: {name: 'Demo A'}, toBranch: {name: 'Demo B'}}}],
    });
    const html = render('inventory-valuation');
    for (const value of ['Missing costs', 'Made-up heater', 'Made-up fridge', '$608.00', '$6,180.00', 'TR-DEMO', 'تكاليف غير معروفة']) expect(html).toContain(value);
    expect(html).not.toContain('$—');
  });

  it('shows owed now separately from amounts at sale', () => {
    rows.value = withRows({customerCount: 1, paid: '200', stillOwed: '800', owedNow: '300'}, [{customer: {id: 'c', name: 'Made-up customer'}, paid: '200', stillOwed: '800', owedNow: '300'}]);
    const html = render('sales-by-customer');
    for (const label of ['Paid at sale', 'Owed at sale', 'Owed now', '$300.00']) expect(html).toContain(label);
    expect(html).not.toContain('Still owed');
  });

  beforeEach(() => {
    auth.user = { role: 'ADMIN' };
    rows.value = populated;
  });

  it('renders one report with its title, period, totals, and full table', () => {
    const html = render('customer-payments');

    expect(html).toContain('Customer Payments');
    expect(html).toContain('Reporting period');
    expect(html).toContain('2026-08-01');
    expect(html).toContain('2026-08-17');
    expect(html).toContain('Collected');
    expect(html).toContain('<table');
    expect(html).toContain('Rami');
    expect(html).toContain('ليلى');
    expect(html).toContain('250.00');
    expect(html).toContain('2 rows');
  });

  it('gives the report its own export controls and a way back to the portal', () => {
    const html = render('customer-payments');

    expect(html).toContain('Export PDF');
    expect(html).toContain('Export CSV');
    expect(html).toContain('All reports');
    expect(html).toContain('href="/reports"');
  });

  /**
   * The export must cover the open report only. The route renders exactly one
   * report, so no other report's markup can be present to export.
   */
  it('renders only the requested report, never another report body', () => {
    const html = render('customer-payments');

    expect(html).toContain('Customer Payments');
    for (const other of reportDefinitions.filter((definition) => definition.id !== 'customer-payments')) {
      expect(html).not.toContain(other.title);
    }
    expect(html).not.toContain('Monthly Review Loaded');
  });

  it('offers a period selector on the report itself', () => {
    const html = render('customer-payments');

    expect(html).toContain('This month');
    expect(html).toContain('Last month');
    expect(html).toContain('Custom');
  });

  it('renders the monthly review body for the review report', () => {
    const html = render('monthly-review');

    expect(html).toContain('Monthly Review Loaded');
    expect(html).toContain('Monthly Review');
  });

  it('renders empty, loading, and error states', () => {
    rows.value = { ...populated, data: { meta, data: { summary: {}, rows: [] } } };
    expect(render('customer-payments')).toContain('No report rows');

    rows.value = { data: undefined, isLoading: true, isError: false, isFetching: true, refetch: vi.fn() };
    expect(render('customer-payments')).toContain('animate-pulse');

    rows.value = { data: undefined, isLoading: false, isError: true, isFetching: false, refetch: vi.fn() };
    expect(render('customer-payments')).toContain('Report failed to load');
  });

  it('marks an operational backlog so it is not read as a period record', () => {
    expect(render('unpaid-sales')).toContain('current operational backlog');
    expect(render('customer-payments')).not.toContain('current operational backlog');
  });

  it('shows the admin-only notice to an employee', () => {
    auth.user = { role: 'EMPLOYEE' };

    const html = render('customer-payments');

    expect(html).toContain('Reports are admin-only');
    expect(html).not.toContain('<table');
  });

  it('opens the analysis portal on its own page with its own export', () => {
    const html = render('analysis');

    expect(html).toContain('Analysis Portal');
    expect(html).toContain('Analysis Portal Loaded');
    expect(html).toContain('Export PDF');
    expect(html).not.toContain('Monthly Review Loaded');
  });
});

/**
 * The four ERP reports added in this checkpoint. Each is a normal rows report,
 * so it inherits the period selector, totals, table, and per-report export.
 */
describe('Report detail page — ERP reports', () => {
  beforeEach(() => { auth.user = { role: 'ADMIN' }; });

  it('renders receivables aging with its bands, days unpaid, and remaining balance', () => {
    rows.value = withRows(
      { totalReceivables: '250.00', totalOverdue: '200.00', customersOwing: 2, over30: '200.00', over60: '200.00', over90: '200.00' },
      [{ debtId: 'd1', customer: { id: 'c1', name: 'Rami', phone: '70' }, description: 'Fridge', reference: 'SO-1', createdOn: '2026-05-01', dueDate: '2026-05-20', originalAmount: '200.00', paidAmount: '0.00', remainingAmount: '200.00', daysUnpaid: 108, bucket: 'DAYS_90_PLUS', lastPaymentDate: null, status: 'OVERDUE' }]
    );
    const html = render('receivables-aging');

    expect(html).toContain('Receivables Aging');
    expect(html).toContain('Total receivables');
    expect(html).toContain('Over 90 days');
    expect(html).toContain('90+ days');
    expect(html).toContain('108');
    expect(html).toContain('Overdue / <span lang="ar" dir="rtl">متأخر</span>');
    expect(html).not.toContain('OVERDUE');
    expect(html).toContain('Rami');
  });

  it.each(['customers-paid', 'customers-not-paid'])('renders %s as a monthly report for screen and print', id => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    try {
      rows.value = withRows({ count: 1, total: '50.00', paid: '30.00', remaining: '20.00' },
        [{ customer: { id: 'c2', name: 'Maya', phone: '72' }, total: '50.00', paid: '30.00', remaining: '20.00', lastPaymentDate: null, status: 'PARTLY_PAID' }]);
      const html = render(id);
      expect(html).toContain('December 2026</h1>');
      expect(html).toContain('Previous month');
      expect(html).toContain('aria-label="Next month" disabled=""');
      expect(html).not.toContain('This month');
      expect(html).not.toContain('>Custom</button>');
      expect(html).not.toContain('Opening');
      expect(html).not.toContain('Risk');
      expect(html).toContain('Remaining');
      expect(html).toContain('Never');
      expect(html).toContain('href="/customers/c2"');
      if (id === 'customers-paid') expect(html).toContain('Partly paid');
      else expect(html).not.toMatch(/<th[^>]*>Paid<\/th>/);
    } finally { vi.useRealTimers(); }
  });

  /** Receiving records no cost, so the report must never imply a purchase value. */
  it('renders products bought in quantities only, with no cost or value column', () => {
    rows.value = withRows(
      { activeLines: 1, totalUnits: 10, distinctProducts: 1, receivedNotSold: 1, reversedLines: 0, valuation: 'NOT_AVAILABLE' },
      [{ itemId: 'i1', product: { id: 'p1', name: 'Fan', sku: 'SKU-1' }, sku: 'SKU-1', barcode: null, currentStock: 12, supplier: { id: 's1', name: 'Supplier One' }, receivingId: 'r1', referenceNumber: 'INV-1', receivedOn: '2026-08-02', quantity: 10, status: 'ACTIVE', soldInPeriod: 0, linkedDebt: null }]
    );
    const html = render('products-bought');

    expect(html).toContain('Products Bought');
    expect(html).toContain('Total units');
    expect(html).toContain('Received not sold');
    expect(html).toContain('Fan');
    for (const forbidden of ['Cost', 'Purchase value', 'Unit price', 'قيمة الشراء']) {
      expect(html).not.toContain(forbidden);
    }
  });

  it('gives every new report its own export controls', () => {
    rows.value = withRows({ count: 0 }, [{ debtId: 'd1', customer: { id: 'c1', name: 'Rami', phone: '70' }, description: 'x', reference: null, createdOn: '2026-08-01', dueDate: '2026-08-20', originalAmount: '10.00', paidAmount: '0.00', remainingAmount: '10.00', daysUnpaid: 3, bucket: 'DAYS_0_7', lastPaymentDate: null, status: 'UNPAID' }]);

    for (const reportId of ['receivables-aging', 'customers-not-paid', 'customers-paid', 'products-bought']) {
      const html = render(reportId);
      expect(html).toContain('Export PDF');
      expect(html).toContain('Export CSV');
    }
  });

  it('renders both financial integrity reports with independent comparisons and mismatch details', () => {
    rows.value = withRows(
      { count: 1, ok: 0, mismatches: 1, reportedTotal: '109.00', independentTotal: '110.00', difference: '-1.00' },
      [{ customer: { id: 'c1', name: 'Ali', phone: '70' }, obligationTotal: '150.00', allocationTotal: '40.00', reportedOutstanding: '109.00', independentOutstanding: '110.00', difference: '-1.00', status: 'MISMATCH', issues: ['Reported outstanding does not match obligations minus allocations'] }]
    );
    const customerHtml = render('customer-financial-integrity');
    expect(customerHtml).toContain('Customer Financial Integrity');
    expect(customerHtml).toContain('Mismatches');
    expect(customerHtml).toContain('Reported outstanding does not match obligations minus allocations');

    rows.value = withRows(
      { count: 1, ok: 1, mismatches: 0, reportedTotal: '380.00', independentTotal: '380.00', difference: '0.00' },
      [{ supplier: { id: 's1', name: 'Supplier', phone: '71' }, increaseTotal: '500.00', decreaseTotal: '120.00', reportedBalance: '380.00', independentBalance: '380.00', difference: '0.00', status: 'OK', issues: [] }]
    );
    const supplierHtml = render('supplier-financial-integrity');
    expect(supplierHtml).toContain('Supplier Financial Integrity');
    expect(supplierHtml).toContain('Independent');
    expect(supplierHtml).toContain('Supplier');
  });

  it('renders the product cost changes report with old, new, and percentage values', () => {
    rows.value = withRows(
      { count: 1, increases: 1, decreases: 0, fromPurchases: 1 },
      [{ id: 'a1', changedAt: '2026-08-15T10:00:00.000Z', product: { id: 'p1', name: 'AC', sku: 'HC-1' }, oldCost: '100.00', newCost: '120.00', percentageChange: '20.00', source: 'SUPPLIER_PURCHASE', receiptNumber: 'INV-1', changedBy: { fullName: 'Owner', username: 'owner' }, reason: 'Supplier purchase' }]
    );

    const html = render('product-cost-changes');
    expect(html).toContain('Product Cost Changes');
    expect(html).toContain('+20.00%');
    expect(html).toContain('INV-1');
  });
});

function withRows(summary: Record<string, unknown>, tableRows: unknown[], extra: Record<string, unknown> = {}) {
  return {
    data: { meta, data: { summary, rows: tableRows, ...extra } },
    isLoading: false, isError: false, isFetching: false, refetch: vi.fn(),
  };
}

function render(reportId: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/reports/${reportId}`]}>
        <Routes><Route path="/reports/:reportId" element={<ReportDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

it('renders Collections Follow-up with the month and the agreed printable columns', () => {
  auth.user.role = 'ADMIN';
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
  try {
    rows.value = withRows({ customersContacted: 1, promisedAmount: '100.00', keptAmount: '0.00', brokePromise: 1, unreachable: 0 },
      [{ customer: { id: 'c1', name: 'Rami', phone: '70' }, contacts: 3, noAnswer: 2, promised: '100.00', kept: '0.00', broken: 1, collected: '40.00', status: 'Broke promise · 2026-12-03' }]);
    const html = render('collections-follow-up');
    expect(html).toContain('Collections Follow-up — December 2026</h1>');
    // The name and phone take the row's first line, the figures the second.
    const lines = [...html.matchAll(/<tr[^>]*>(<th.*?)<\/tr>/g)].map(match => match[1]);
    expect(lines[0]).toMatch(/Customer.*Phone/);
    expect([...lines[1].matchAll(/<th\b[^>]*>([^<]*)/g)].map(match => match[1])).toEqual(['Contacts', 'No answer', 'Promised', 'Kept', 'Broken', 'Collected', 'Status at month end']);
    expect(html).toContain('Broke promise · 2026-12-03');
    expect(html).toContain('Customers contacted');
  } finally { vi.useRealTimers(); }
});
