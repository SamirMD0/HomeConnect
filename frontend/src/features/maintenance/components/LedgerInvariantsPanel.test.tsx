import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { useLedgerInvariants } from '../hooks/useMaintenance';
import type { LedgerInvariantCheck } from '../types/maintenance.types';
import { LedgerInvariantsPanel, LedgerInvariantsResult, recordLink } from './LedgerInvariantsPanel';

vi.mock('../hooks/useMaintenance', () => ({ useLedgerInvariants: vi.fn() }));
const html = (element: React.ReactElement) => renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);
const check = (overrides: Partial<LedgerInvariantCheck> = {}): LedgerInvariantCheck => ({ key: 'X', kind: 'INVARIANT', description: 'Stock equals movements', status: 'OK', count: 0, rows: [], ...overrides });
const report = (checks: LedgerInvariantCheck[]) => ({ available: true as const, checkedAt: '2026-12-03T08:00:00.000Z', failed: checks.filter((c) => c.status === 'FAILED').length, exceptions: checks.filter((c) => c.status === 'HAS_EXCEPTIONS').length, checks });

describe('ledger invariants panel', () => {
  it('waits for the admin to run it and offers no repair', () => {
    vi.mocked(useLedgerInvariants).mockReturnValue({ data: undefined, isError: false, isFetching: false } as never);
    const markup = html(<LedgerInvariantsPanel />);
    expect(markup).toContain('Run checks');
    expect(markup.match(/<button/g)).toHaveLength(1);
    expect(markup).not.toContain('OK / سليم');
  });

  it('never shows an old result as current after a failed run', () => {
    vi.mocked(useLedgerInvariants).mockReturnValue({ data: report([check()]), isError: true, isFetching: false } as never);
    const markup = html(<LedgerInvariantsPanel />);
    expect(markup).toContain('could not run');
    expect(markup).not.toContain('Everything adds up');
  });

  it('says when everything adds up, and when checks are unavailable', () => {
    expect(html(<LedgerInvariantsResult report={report([check()])} />)).toContain('Everything adds up');
    expect(html(<LedgerInvariantsResult report={{ available: false, checkedAt: '', message: 'Update first' }} />)).toContain('Update first');
  });

  it('shows failing and exception rows with links, and says when the list is cut', () => {
    const markup = html(<LedgerInvariantsResult report={report([
      check({ status: 'FAILED', count: 60, rows: [{ productId: 'p1', sku: 'HC 1', name: 'Fridge', stockQuantity: 5, movementSum: 3 }] }),
      check({ key: 'Y', kind: 'EXCEPTION_LIST', description: 'Never deducted', status: 'HAS_EXCEPTIONS', count: 1, rows: [{ orderId: 'o1', orderNumber: 'SO-9', itemId: 'i1', productName: 'TV', quantity: 1 }] }),
    ])} />);
    for (const text of ['1 failed, 1 to check', '/products?search=HC%201', 'Sum of movements', '/sales-orders/o1', 'SO-9', 'Showing the first 1 of 60']) expect(markup).toContain(text);
    expect(markup).not.toContain('i1<');
  });

  it('links debts, plans and credits to their customer, and nothing without a record', () => {
    expect(recordLink({ recordId: 'd1', orderId: null, customerId: 'c1' })).toEqual({ to: '/customers/c1', label: 'Customer / الزبون' });
    expect(recordLink({ customer: { id: 'c2', name: 'Rami' } })).toEqual({ to: '/customers/c2', label: 'Rami' });
    expect(recordLink({ recordId: 'x' })).toBeNull();
  });
});
