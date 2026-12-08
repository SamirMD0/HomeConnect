import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '../../../hooks/useAuth';
import { useLedgerInvariants } from '../hooks/useMaintenance';
import type { LedgerInvariantCheck } from '../types/maintenance.types';
import { LedgerInvariantsPanel, LedgerInvariantsResult, recordLink } from './LedgerInvariantsPanel';

vi.mock('../hooks/useMaintenance', () => ({ useLedgerInvariants: vi.fn() }));
vi.mock('../../../hooks/useAuth', () => ({useAuth: vi.fn()}));
const html = (element: React.ReactElement) => renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);
const check = (overrides: Partial<LedgerInvariantCheck> = {}): LedgerInvariantCheck => ({ key: 'X', kind: 'INVARIANT', description: 'Stock equals movements', status: 'OK', count: 0, rows: [], ...overrides });
const report = (checks: LedgerInvariantCheck[]) => ({ available: true as const, checkedAt: '2026-12-03T08:00:00.000Z', failed: checks.filter((c) => c.status === 'FAILED').length, exceptions: checks.filter((c) => c.status === 'HAS_EXCEPTIONS').length, checks });

describe('ledger invariants panel', () => {
  it('names treasury diagnostics in both languages and links boxes and vouchers', () => {
    const markup = html(<LedgerInvariantsResult report={report([check({ key: 'TREASURY_BOX_EQUALS_ENTRIES', status: 'FAILED', count: 1, rows: [{ boxId: 'box-1', balance: '100.00', entryBalance: '90.00' }] })])} />);
    expect(markup).toContain('Box balances match their entries');
    expect(markup).toContain('أرصدة الصناديق تطابق حركاتها');
    expect(recordLink({ boxId: 'box-1' })?.to).toBe('/treasury?boxId=box-1');
    expect(recordLink({ voucherId: 'voucher-1', number: 'RV-2026-000001' })?.to).toBe('/treasury/vouchers/voucher-1/print');
  });
  beforeEach(() => { vi.mocked(useAuth).mockReturnValue({user: {role: 'ADMIN'}} as never); });
  it.each(['EMPLOYEE', 'ACCOUNTANT'])('shows no access and no cost data or run control to %s', role => {
    vi.mocked(useAuth).mockReturnValue({user: {role}} as never);
    vi.mocked(useLedgerInvariants).mockReturnValue({data: report([check({key: 'INVENTORY_VALUE_EQUALS_LEDGER', rows: [{inventoryValueUsd: '1000.000001'}]})]), isError: false, isFetching: false} as never);
    const markup = html(<LedgerInvariantsPanel />);
    expect(markup).toContain('Only administrators');
    expect(markup).not.toContain('1000.000001');
    expect(markup).not.toContain('<button');
  });
  it('announces loading, hides stale results during a run and explains an empty response', () => {
    vi.mocked(useLedgerInvariants).mockReturnValue({data: report([check()]), isError: false, isFetching: true} as never);
    const markup = html(<LedgerInvariantsPanel />);
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('Checking money and stock');
    expect(markup).not.toContain('Everything adds up');
    expect(html(<LedgerInvariantsResult report={report([])} />)).toContain('No checks were returned');
  });
  it('shows USD check labels in English and Arabic with six-place differences isolated for RTL', () => {
    const markup = html(<LedgerInvariantsResult report={report([
      check({key: 'INVENTORY_AVERAGE_EQUALS_VALUE', status: 'FAILED', count: 1,
        rows: [{productId: 'p', sku: 'TEST', averageCostUsd: '333.333334', expectedAverageCostUsd: '333.333333', valuedQuantity: 3}]}),
    ])} />);
    for (const label of ['Average cost matches inventory value', 'متوسط التكلفة يطابق قيمة المخزون', 'USD', '333.333334', '333.333333', '<bdi']) expect(markup).toContain(label);
  });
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
    expect(recordLink({returnId: 'r1'})).toEqual({to: '/sales-returns/r1', label: 'Sales return / مرتجع مبيعات'});
    expect(recordLink({ recordId: 'd1', orderId: null, customerId: 'c1' })).toEqual({ to: '/customers/c1', label: 'Customer / الزبون' });
    expect(recordLink({ customer: { id: 'c2', name: 'Rami' } })).toEqual({ to: '/customers/c2', label: 'Rami' });
    expect(recordLink({ recordId: 'x' })).toBeNull();
  });
});
