// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));

import { SalesInvoicePage } from '../../pages/sales-orders/SalesInvoicePage';
import { SalesOrderDetailsPage } from '../../pages/sales-orders/SalesOrderDetailsPage';
import { branchScope, mount, settle, waitFor } from '../customers/test-dom';
import { CustomerSalesOrdersSection } from './components/CustomerSalesOrdersSection';
import { testOrder } from './sales-order.test-fixture';
import type { SalesOrder } from './types/sales-orders.types';

let view: ReturnType<typeof mount>;
const business = { shopName: 'Home Connect', address: 'Tyre', phone: '07 000 000', email: 'shop@example.com', taxNumber: null, logoUrl: null };
let order: SalesOrder = testOrder;
const get = async (url: string) => {
  if (url === '/business-settings') return { data: { data: business } };
  if (url === '/customers/c1/sales-orders') return { data: { data: [testOrder], meta: { pagination: { page: 1, pageSize: 5, totalItems: 1, totalPages: 1 } } } };
  if (url.endsWith('/audit')) return { data: { data: [] } };
  return { data: { data: order } };
};

beforeEach(() => { order = testOrder; view = mount(); api.get.mockImplementation(get); });
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

const text = () => document.body.textContent ?? '';
const show = async (entry: string, path: string, page: React.ReactNode) => {
  view.unmount();
  view = mount();
  await view.render(<MemoryRouter initialEntries={[entry]}><Routes><Route path={path} element={page} /></Routes></MemoryRouter>, branchScope('b2'));
  await waitFor(() => expect(text()).toContain('SO-2026-0007'));
  await settle(20);
};
const showInvoice = () => show('/sales-orders/o1/invoice', '/sales-orders/:id/invoice', <SalesInvoicePage />);

describe('one order in detail, invoice and customer history', () => {
  it('shows the same number and fulfillment status in all three', async () => {
    await show('/sales-orders/o1', '/sales-orders/:id', <SalesOrderDetailsPage />);
    expect(text()).toContain('Ready for Delivery');
    await showInvoice();
    expect(text()).toContain('Ready for Delivery');
    await show('/customers/c1', '/customers/:id', <CustomerSalesOrdersSection customerId="c1" />);
    expect(text()).toContain('Ready for Delivery');
    expect(text()).not.toContain('READY_FOR_DELIVERY');
  });
});

describe('the invoice', () => {
  it('has no VAT wording when the sale carries no VAT', async () => {
    await showInvoice();
    expect(text()).not.toMatch(/VAT|الضريبة/);
    expect(text()).toContain('310.00');
    expect(text()).toContain('Remaining');
  });

  it('stays on screen when a refresh gets no answer', async () => {
    await showInvoice();
    api.get.mockRejectedValue({ isAxiosError: true, message: 'Network Error' });
    await act(async () => { await view.client.refetchQueries(); });
    await settle(20);
    expect(text()).toContain('SO-2026-0007');
    expect(text()).toContain('Could not refresh');
  });

  it('is withdrawn when the order is gone', async () => {
    await showInvoice();
    api.get.mockRejectedValue({ isAxiosError: true, message: 'x', response: { status: 404, data: {} } });
    await act(async () => { await view.client.refetchQueries(); });
    await settle(20);
    expect(text()).not.toContain('SO-2026-0007');
    expect(text()).toContain('Invoice unavailable');
  });
});

describe('an order part paid by a deposit', () => {
  /** A $500 order, nothing paid at the counter. */
  const sold = (depositsApplied: string, balanceAfterDeposits: string): SalesOrder =>
    ({ ...testOrder, totalAmount: '500.00', paidAmount: '0.00', remainingAmount: '500.00', depositsApplied, balanceAfterDeposits });
  const invoiceTotals = () => Object.fromEntries(Array.from(document.querySelectorAll('.document-totals > div')).map((row) =>
    [row.querySelector('dt span span')!.textContent!.trim(), row.querySelector('dd')!.textContent!.trim()]));

  it('prints the deposit and what is left after it', async () => {
    order = sold('200.00', '300.00');
    await showInvoice();
    expect(invoiceTotals()).toMatchObject({ Paid: '$0.00', Deposit: '$200.00', Remaining: '$300.00' });
    expect(Object.keys(invoiceTotals()).slice(-3)).toEqual(['Paid', 'Deposit', 'Remaining']);
    expect(text()).toContain('العربون');
  });

  it('prints no deposit line when none was used', async () => {
    order = sold('0.00', '500.00');
    await showInvoice();
    expect(invoiceTotals()).not.toHaveProperty('Deposit');
    expect(invoiceTotals()).toMatchObject({ Remaining: '$500.00' });
  });

  it('is not called unpaid on the invoice or the order page', async () => {
    order = sold('500.00', '0.00');
    await showInvoice();
    expect(text()).not.toContain('Unpaid');
    await show('/sales-orders/o1', '/sales-orders/:id', <SalesOrderDetailsPage />);
    expect(text()).not.toContain('Unpaid');
  });

  it('shows the same figures on the order page', async () => {
    order = sold('200.00', '300.00');
    await show('/sales-orders/o1', '/sales-orders/:id', <SalesOrderDetailsPage />);
    expect(text()).toContain('Deposit$200.00');
    expect(text()).toContain('Remaining$300.00');
  });
});
