// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { auth, api } = vi.hoisted(() => ({
  auth: { user: { role: 'ADMIN' } as { role: 'ADMIN' | 'EMPLOYEE' } },
  api: { get: vi.fn() },
}));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../services/api', () => ({ api }));

import { ReportDetailPage } from './ReportDetailPage';
import { ReportsPage } from './ReportsPage';
import { click, findButton, mount, settle, type, waitFor } from '../features/customers/test-dom';

const meta = { from: '2026-08-01', to: '2026-08-17', previousFrom: '2026-07-15', previousTo: '2026-07-31', preset: 'thisMonth', generatedAt: '2026-08-17T09:00:00.000Z' };
const row = (n: number) => ({ id: `p${n}`, customer: { id: `c${n}`, name: `Customer ${n}` }, amount: '10.00', paymentDate: '2026-08-05', paymentMethod: 'CASH', reference: null });
const answer = (rows: number[], pagination?: object) => ({ data: { success: true, meta, data: { summary: { count: 60, totalAmount: '600.00' }, rows: rows.map(row), ...(pagination ? { pagination } : {}) } } });
const branches = { data: { success: true, data: [{ id: 'b1', name: 'Main', isActive: true }, { id: 'b2', name: 'Second', isActive: true }] } };

/** Report reads get `report`; the branch list is a separate, secondary read. */
function serve(report: (url: string, config: any) => Promise<unknown>) {
  api.get.mockImplementation((url: string, config: any) => (url.startsWith('/reports/') ? report(url, config) : Promise.resolve(branches)));
}
const reportCalls = () => api.get.mock.calls.filter(([url]) => String(url).startsWith('/reports/'));
const fails = (status?: number, message?: string) => () =>
  Promise.reject(status ? { response: { status, data: { error: { message } } } } : new Error('Network Error'));

let view: ReturnType<typeof mount>;
let where = '';

function Where() {
  const location = useLocation();
  useEffect(() => { where = location.pathname + location.search; }, [location]);
  return null;
}

async function open(path: string) {
  await view.render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/reports/:reportId" element={<ReportDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
  await settle();
}

const shown = () => view.host.textContent ?? '';
const sees = (text: string | RegExp) => waitFor(() => (typeof text === 'string' ? expect(shown()).toContain(text) : expect(shown()).toMatch(text)));
const headings = () => Array.from(view.host.querySelectorAll('h1, h2, h3'), (heading) => heading.textContent);
const link = (text: RegExp) => Array.from(view.host.querySelectorAll('a')).find((anchor) => text.test(anchor.textContent ?? ''));
const retry = () => findButton('Retry / أعد المحاولة', view.host) ?? findButton('Retry', view.host);
const searchBox = () => view.host.querySelector('input[type="search"]');

beforeEach(() => { auth.user = { role: 'ADMIN' }; api.get.mockReset(); view = mount(); });
afterEach(() => { view.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('report page states', () => {
  it('keeps dates, branch and page in the address and asks the server for them', async () => {
    serve(() => Promise.resolve(answer([1], { page: 2, pageSize: 25, totalRows: 60, totalPages: 3 })));
    await open('/reports/customer-payments?period=custom&from=2026-08-01&to=2026-08-17&branch=b2&page=2');

    await sees('Customer 1');
    const [, config] = reportCalls()[0]!;
    expect(config.params).toEqual({ period: 'custom', from: '2026-08-01', to: '2026-08-17', page: 2, pageSize: 25 });
    expect(config.headers['X-Branch-Scope']).toBe('b2');
    expect(shown()).toContain('Totals cover every row, not only this page.');
    expect(shown()).toContain('60 rows');

    await click('Page 3', view.host);
    await waitFor(() => expect(where).toContain('page=3'));
    await click('Last month / الشهر الماضي', view.host);
    await waitFor(() => expect(where).toBe('/reports/customer-payments?period=lastMonth&branch=b2'));
  });

  it('says a wrong date range beside the dates and sends no request', async () => {
    serve(() => Promise.resolve(answer([1])));
    await open('/reports/customer-payments?period=custom&from=2026-08-20&to=2026-08-01');

    expect(shown()).toContain('“From” is after “To”.');
    expect(shown()).toContain('Correct the dates to load the report');
    expect(findButton('Export CSV', view.host)).toBeUndefined();
    expect(reportCalls()).toHaveLength(0);
  });

  it('offers Retry after a lost connection, and never shows zero', async () => {
    serve(fails());
    await open('/reports/customer-payments');

    await sees('Report failed to load');
    expect(shown()).toContain('Check the connection and try again.');
    expect(shown()).not.toContain('$0.00');

    serve(() => Promise.resolve(answer([1])));
    await act(async () => retry()!.click());
    await sees('Customer 1');
  });

  it("shows the server's plain reason when it refuses", async () => {
    serve(fails(400, 'The “From” date is after the “To” date.'));
    await open('/reports/customer-payments');
    await sees('The “From” date is after the “To” date.');
  });

  it('says not allowed without a pointless Retry', async () => {
    serve(fails(403));
    await open('/reports/customer-payments');
    await sees('You are not allowed to see this report.');
    expect(retry()).toBeUndefined();
    expect(link(/All reports/)).toBeDefined();
  });

  it('keeps the loaded figures, marked as old, when a refresh fails', async () => {
    serve(() => Promise.resolve(answer([1])));
    await open('/reports/customer-payments');
    await sees('Customer 1');

    serve(fails());
    await click('Refresh report', view.host);
    await sees('Could not refresh. Showing what was loaded before.');
    expect(shown()).toContain('Customer 1');
  });

  it('names the branch list when only that read fails', async () => {
    api.get.mockImplementation((url: string) => (url.startsWith('/reports/') ? Promise.resolve(answer([1])) : Promise.reject(new Error('down'))));
    await open('/reports/customer-payments');
    await sees('Customer 1');
    await sees(/Branch names could not be loaded/);
  });

  it('exports once on a double click and says when the file was not made', async () => {
    let csv = 0;
    let finish: (error: Error) => void = () => {};
    serve((url) => {
      if (!url.endsWith('export.csv')) return Promise.resolve(answer([1]));
      csv += 1;
      return new Promise((_, reject) => { finish = reject; });
    });
    await open('/reports/customer-payments');
    await sees('Customer 1');

    const button = findButton('Export CSV', view.host)!;
    await act(async () => { button.click(); button.click(); });
    expect(csv).toBe(1);
    await act(async () => finish(new Error('Network Error')));
    await sees('The CSV file was not created.');
  });

  it('prints every row of a paged report, not only the page on screen', async () => {
    const print = vi.fn();
    window.print = print;
    serve((_, config) => Promise.resolve(config.params.pageSize
      ? answer([1], { page: 1, pageSize: 25, totalRows: 60, totalPages: 3 })
      : answer([1, 2, 3])));
    await open('/reports/customer-payments');
    await sees('Customer 1');

    await click('Export PDF', view.host);
    await sees('Customer 3');
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  });

  it('says an unknown report plainly, with a way back', async () => {
    serve(() => Promise.resolve(answer([])));
    await open('/reports/no-such-report');
    expect(shown()).toContain('Report not found');
    expect(link(/All reports/)!.getAttribute('href')).toBe('/reports');
  });

  it('gives an employee a way back and reads nothing', async () => {
    auth.user = { role: 'EMPLOYEE' };
    await open('/reports/customer-payments');
    expect(link(/Back to the dashboard/)!.getAttribute('href')).toBe('/');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('keeps the monthly debt report month and search in the address, searching once', async () => {
    serve(() => Promise.resolve({ data: { success: true, data: { mode: 'SNAPSHOT', summary: { customerCount: 0 }, rows: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 1 } } } }));
    await open('/reports/customer-debt-snapshot?month=2026-08');
    await sees('No report rows');
    const before = reportCalls().length;

    await type(searchBox(), 'R');
    await type(searchBox(), 'Ra');
    await waitFor(() => expect(where).toContain('q=Ra'));
    expect(where).toContain('month=2026-08');
    await waitFor(() => expect(reportCalls().length).toBe(before + 1));
  });
});

describe('report catalog states', () => {
  it('finds reports by name in either language and keeps the search in the address', async () => {
    serve(() => Promise.reject(new Error('down')));
    await open('/reports');

    await type(searchBox(), 'aging');
    await waitFor(() => expect(where).toBe('/reports?q=aging'));
    expect(headings()).toContain('Receivables Aging');
    expect(headings()).not.toContain('Low Stock');

    await type(searchBox(), 'حركة النقد');
    await waitFor(() => expect(headings()).toContain('Cash Flow'));

    await type(searchBox(), 'zzzz');
    await click('Show every report / اعرض كل التقارير', view.host);
    expect(where).toBe('/reports');
  });

  it('names the headline figures when that read fails and keeps the list', async () => {
    serve(() => Promise.reject(new Error('down')));
    await open('/reports');
    await sees(/This month's headline figures.*could not be loaded/);
    expect(headings()).toContain('Receivables Aging');
  });
});

describe('the way in and out of a report', () => {
  it('asks only for the small headline figures, never the full review', async () => {
    serve((url) => (url === '/reports/headlines'
      ? Promise.resolve({ data: { success: true, data: { sales: { orderCount: 7, totalAmount: '1250.00', unpaidAmount: '300.00' }, customers: { newCustomers: 4, paidCount: 1, didNotPayCount: 2, movement: { closing: '890.00', collected: '210.00' } }, suppliers: { movement: { closing: '640.00' } } } } })
      : Promise.reject(new Error('unexpected'))));
    await open('/reports');
    await sees('1,250.00');
    expect(reportCalls().map(([url]) => url)).toEqual(['/reports/headlines']);
  });

  it('returns to the same search from "All reports", also after changing the period', async () => {
    serve((url) => (url === '/reports/headlines' ? Promise.reject(new Error('down')) : Promise.resolve(answer([1]))));
    await open('/reports?q=payments');
    await act(async () => link(/Customer Payments/)!.click());
    await sees('Customer 1');
    await click('Last month / الشهر الماضي', view.host);
    await waitFor(() => expect(where).toContain('period=lastMonth'));
    await act(async () => link(/All reports/)!.click());
    await waitFor(() => expect(where).toBe('/reports?q=payments'));
  });

  it('explains a wrong branch in plain words and goes back to the branch of the app', async () => {
    serve((_url, config) => (config?.headers?.['X-Branch-Scope'] === 'nope'
      ? fails(400, 'This branch is not valid. Choose a branch from the list. / هذا الفرع غير صالح. اختر فرعاً من القائمة.')()
      : Promise.resolve(answer([1]))));
    await open('/reports/customer-payments?branch=nope');
    await sees('This branch is not valid.');
    await click('Use the branch chosen at the top / استعمل الفرع المختار أعلاه', view.host);
    await sees('Customer 1');
    expect(where).toBe('/reports/customer-payments');
  });

  it('gives long names their own line and shows statuses in words', async () => {
    const order = { id: 'o1', orderNumber: 'SO-1', orderDate: '2026-08-05', customer: { id: 'c1', name: 'A very long customer name' }, paymentStatus: 'PARTIALLY_PAID', fulfillmentStatus: 'OUT_FOR_DELIVERY', totalAmount: '10.00', paidAmount: '4.00', remainingAmount: '6.00' };
    serve(() => Promise.resolve({ data: { success: true, meta, data: { summary: {}, rows: [order] } } }));
    await open('/reports/sales');
    await sees('A very long customer name');
    const [names, figures] = Array.from(view.host.querySelectorAll('tbody tr'));
    expect(names!.textContent).toContain('SO-1');
    expect(names!.textContent).toContain('A very long customer name');
    expect(names!.querySelector('td')!.colSpan).toBe(figures!.children.length);
    expect(figures!.textContent).toContain('Partially paid / مدفوع جزئياً');
    expect(figures!.textContent).toContain('Out for delivery / في الطريق');
    expect(shown()).not.toContain('PARTIALLY');
  });
});
