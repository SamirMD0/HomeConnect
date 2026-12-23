import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchScopeContext } from '../branches/scope/BranchScopeProvider';
import { stockExceptionKeys, type StockException, type StockExceptionDetail, type StockExceptionSummary } from './api/stock-exceptions.api';
import { StockExceptionsPage } from '../../pages/inventory/StockExceptionsPage';
import { StockExceptionAlerts } from './components/StockExceptionAlerts';

const auth = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('../../services/api', () => ({ api: { get: vi.fn(() => new Promise(() => undefined)), post: vi.fn() } }));
const summaryHook = vi.hoisted(() => ({ data: undefined as StockExceptionSummary | undefined }));
vi.mock('./hooks/useStockExceptions', () => ({ useStockExceptionSummary: () => summaryHook, useHeldForProduct: () => ({ data: [] }) }));

const branch = { id: 'b1', name: 'Barja', code: 'B', isActive: true, address: null, phone: null };
const summary: StockExceptionSummary = { heldUnits: 4, openMissing: 2, openMissingUnits: 3, overdueMissing: 1, oldestMissingAt: '2026-12-01T10:00:00Z', overdueDays: 7, openNotSellable: 1, openNotSellableUnits: 2 };
const missing: StockException = {
  id: 'e1', kind: 'MISSING', kindLabel: 'Missing – to check', status: 'OPEN', statusLabel: 'Open', open: true,
  productId: 'p1', product: { id: 'p1', name: 'Fan 40cm', model: 'F40', sku: 'HC-1', barcode: null },
  branchId: 'b1', branchName: 'Barja', quantity: 2, heldQuantity: 2, source: 'REPORT', reason: 'Not on the shelf', notes: null,
  reportedAt: '2026-12-01T10:00:00Z', reportedById: 'u2', reportedByName: 'Ali', closeReason: null, closeReasonLabel: null, closeNote: null,
  closedAt: null, closedByName: null, salesOrderId: null, salesOrderNumber: null, ageDays: 15, overdue: true,
  cost: { unitCostUsd: '10.00', heldValueUsd: '20.00', lossUsd: null },
};
const notSellable: StockException = { ...missing, id: 'e2', kind: 'NOT_SELLABLE', kindLabel: 'Not sellable', status: 'WAITING_REPAIR', statusLabel: 'Waiting for repair', overdue: false, ageDays: 2 };
const detail = (row: StockException): StockExceptionDetail => ({ ...row, events: [{ id: 'ev1', action: 'REPORTED', fromStatus: null, toStatus: row.status, toStatusLabel: row.statusLabel, note: row.reason, byName: 'Ali', at: row.reportedAt }] });

function render(url: string, seed: (client: QueryClient) => void, branches = [branch]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(stockExceptionKeys.summary, summary);
  seed(client);
  return renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}>
    <BranchScopeContext.Provider value={{ ready: true, branches, selectedBranch: branch, selection: { kind: 'branch', branchId: 'b1' }, select: () => undefined }}>
      <StockExceptionsPage />
    </BranchScopeContext.Provider>
  </MemoryRouter></QueryClientProvider>);
}
const listKey = (kind: 'MISSING' | 'NOT_SELLABLE') => stockExceptionKeys.list({ kind, status: 'open', page: 1, pageSize: 25 });

describe('stock exceptions page', () => {
  beforeEach(() => { auth.role = 'ADMIN'; summaryHook.data = summary; });

  it('lists open Missing entries with counts, the overdue warning and the admin close reasons', () => {
    const html = render('/inventory/stock-exceptions?entry=e1', client => {
      client.setQueryData(listKey('MISSING'), { items: [missing], pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 } });
      client.setQueryData(stockExceptionKeys.detail('e1'), detail(missing));
    });
    expect(html).toContain('Missing – to check');
    expect(html).toContain('>3<');
    expect(html).toContain('>2<');
    expect(html).toContain('Not sellable');
    expect(html).not.toContain('Held aside');
    expect(html).not.toContain('1 units');
    expect(html).toContain('1 missing entry is older than 7 days');
    expect(html).toContain('Fan 40cm');
    expect(html).toContain('aria-label="Actions for Fan 40cm"');
    expect(html).toContain('$20.00');
    expect(html).not.toMatch(/[\u0600-\u06ff]/);
    // Entry dialog: what happened, the three choices, count and transfer as buttons.
    expect(html).toContain('What happened?');
    for (const label of ['Found', 'Sold', 'Lost']) expect(html).toContain(`>${label}</span>`);
    expect(html).toContain('/inventory?product=p1');
    expect(html).toContain('Count stock');
    expect(html).toContain('/inventory/transfers/new?product=p1');
    expect(html).toContain('Transfer stock');
    // The history stays collapsed until asked for.
    expect(html).toContain('History (1)');
    expect(html).not.toContain('Not on the shelf</span><time');
  });

  it('lets staff view but not close a Missing entry, and hides cost', () => {
    auth.role = 'EMPLOYEE';
    const staffRow: StockException = { ...missing, cost: undefined };
    const html = render('/inventory/stock-exceptions?entry=e1', client => {
      client.setQueryData(listKey('MISSING'), { items: [staffRow], pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 } });
      client.setQueryData(stockExceptionKeys.detail('e1'), detail(staffRow));
    });
    expect(html).toContain('Only an admin closes a missing entry.');
    expect(html).not.toContain('What happened?');
    expect(html).not.toContain('$20.00');
  });

  it('gives an accountant the Not sellable status form without the write-off', () => {
    auth.role = 'ACCOUNTANT';
    const html = render('/inventory/stock-exceptions?tab=NOT_SELLABLE&entry=e2', client => {
      client.setQueryData(listKey('NOT_SELLABLE'), { items: [notSellable], pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 } });
      client.setQueryData(stockExceptionKeys.detail('e2'), detail(notSellable));
    });
    expect(html).toContain('What happened?');
    const form = html.slice(html.indexOf('What happened?'));
    expect(form).toContain('>Back to stock</span>');
    expect(form).toContain('>Sent to supplier</span>');
    expect(form).not.toContain('>Written off</span>');
  });
});

describe('entry in another branch', () => {
  beforeEach(() => { auth.role = 'ADMIN'; summaryHook.data = summary; });
  it('offers a switch button instead of the choices', () => {
    const other: StockException = { ...missing, branchId: 'b2', branchName: 'Jadra' };
    const html = render('/inventory/stock-exceptions?entry=e1', client => {
      client.setQueryData(listKey('MISSING'), { items: [other], pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 } });
      client.setQueryData(stockExceptionKeys.detail('e1'), detail(other));
    }, [branch, { ...branch, id: 'b2', name: 'Jadra', code: 'J' }]);
    expect(html).toMatch(/Switch to (<!-- -->)?<bdi>Jadra<\/bdi>/);
    expect(html).not.toContain('role="radiogroup"');
  });
});

describe('admin dashboard tile', () => {
  const tile = () => renderToStaticMarkup(<MemoryRouter><StockExceptionAlerts /></MemoryRouter>);
  it('shows nothing when nothing is missing', () => {
    summaryHook.data = { ...summary, openMissing: 0, overdueMissing: 0 };
    expect(tile()).toBe('');
  });
  it('turns red when an entry is older than seven days', () => {
    summaryHook.data = summary;
    const html = tile();
    expect(html).toContain('border-red-300');
    expect(html).toContain('1 older than 7 days');
  });
  it('stays neutral while every entry is recent', () => {
    summaryHook.data = { ...summary, overdueMissing: 0 };
    const html = tile();
    expect(html).not.toContain('border-red-300');
    expect(html).toContain('>2<');
  });
});
