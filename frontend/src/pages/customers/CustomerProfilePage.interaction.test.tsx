// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, dialog, findButton, mount, press, settle, type, waitFor } from '../../features/customers/test-dom';
import { CustomerProfilePage } from './CustomerProfilePage';

const { apiMock, auth } = vi.hoisted(() => ({
  apiMock: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { role: 'ADMIN' },
}));
vi.mock('../../services/api', () => ({ api: apiMock }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('../../features/collections/FollowUp', () => ({ FollowUpSection: () => <section>Follow up</section> }));
vi.mock('../../features/customer-financial/components/CustomerFinancialProfile', () => ({
  CustomerFinancialProfile: ({ activeTab, initialInvoiceId }: { activeTab: string; initialInvoiceId?: string }) => <section data-tab={activeTab} data-invoice={initialInvoiceId}>Money</section>,
}));
vi.mock('../../features/customer-communication/components/CustomerCommunicationSection', () => ({ CustomerCommunicationSection: () => <section>Messages</section> }));
vi.mock('../../features/service/components/CustomerServiceJobsSection', () => ({ CustomerServiceJobsSection: () => null }));
vi.mock('../../features/sales-orders/components/CustomerSalesOrdersSection', () => ({ CustomerSalesOrdersSection: () => null }));

let record: Record<string, unknown>;
let screen: ReturnType<typeof mount>;
function Where() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}
const where = () => screen.host.querySelector('output')!.textContent;
const open = async (url = '/customers/x') => {
  await screen.render(
    <MemoryRouter initialEntries={[url]}>
      <Where />
      <Routes><Route path="/customers/:id" element={<CustomerProfilePage />} /></Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.host.textContent).toContain('علي حسن'));
};
const field = (name: string) => dialog('Edit Customer')!.querySelector<HTMLInputElement>(`[name="${name}"]`)!;

beforeEach(() => {
  auth.role = 'ADMIN';
  record = {
    id: 'x', name: 'علي حسن', branchId: 'b1', phone: '+961 70 123456', address: 'Hamra', notes: 'Pays on Fridays',
    isActive: true, createdAt: '2026-05-01T08:00:00.000Z', updatedAt: '2026-05-01T08:00:00.000Z',
  };
  apiMock.get.mockReset().mockImplementation((url: string) => {
    if (url === '/customers/x') return Promise.resolve({ data: { data: record } });
    if (url.endsWith('/branch-transfer/preview')) {
      return Promise.resolve({ data: { data: { counts: { payments: 2 }, importAccounts: [], blocker: null } } });
    }
    return Promise.resolve({ data: { data: {} } });
  });
  apiMock.post.mockReset().mockResolvedValue({ data: { data: { toBranchId: 'b2' } } });
  screen = mount();
});
afterEach(() => {
  screen.unmount();
  vi.unstubAllGlobals();
});

describe('customer profile', () => {
  it('keeps admin actions from an employee', async () => {
    auth.role = 'EMPLOYEE';
    await open();

    for (const label of ['Change branch', 'New invoice', 'Receive payment', 'New payment plan']) {
      expect(findButton(label), label).toBeUndefined();
    }
    for (const label of ['Edit', 'Delete']) expect(findButton(label), label).toBeDefined();
  });

  it('follows the ?tab and ?invoice links and switches to details and back', async () => {
    await open('/customers/x?tab=debts&invoice=d9');
    expect(screen.host.querySelector('[data-tab="debts"][data-invoice="d9"]')).toBeTruthy();

    await click('Details & Notes');
    expect(where()).toBe('/customers/x?tab=details');
    expect(screen.host.textContent).toContain('Pays on Fridays');
    expect(screen.host.textContent).not.toContain('Money');

    await click('Account');
    expect(where()).toBe('/customers/x');
    expect(screen.host.querySelector('[data-tab="overview"]')).toBeTruthy();
  });

  it('moves the customer to the chosen branch', async () => {
    await open();
    await click('Change branch');
    await type(dialog('Change branch')!.querySelector('select'), 'b2');
    await waitFor(() => expect(dialog('Change branch')!.textContent).toContain('Records that move'));
    await click('Move customer');
    expect(apiMock.post).toHaveBeenCalledWith('/customers/x/branch-transfer', { toBranchId: 'b2' });
  });

  it('asks before throwing away an edit', async () => {
    await open();
    await click('Edit');
    await press('Escape');
    await waitFor(() => expect(dialog('Edit Customer')).toBeUndefined());

    await click('Edit');
    await type(field('address'), 'Verdun');
    await press('Escape');
    expect(dialog('Discard your changes?')).toBeDefined();
    await click('Cancel', dialog('Discard your changes?')!);
    expect(field('address').value).toBe('Verdun');
  });

  it('keeps what is being typed when the customer refreshes, and takes the rest', async () => {
    await open();
    await click('Edit');
    await type(field('address'), 'Verdun');

    record = { ...record, notes: 'Changed elsewhere' };
    await act(async () => { await screen.client.refetchQueries({ queryKey: ['customer', 'x'] }); });
    await settle(20);

    expect(field('address').value).toBe('Verdun');
    expect(field('notes').value).toBe('Changed elsewhere');
  });

  it.each([404, 403])('stops showing a customer the server no longer gives (%s)', async (status) => {
    await open();
    apiMock.get.mockRejectedValue(Object.assign(new Error('refused'), { response: { status } }));
    await act(async () => { await screen.client.refetchQueries({ queryKey: ['customer', 'x'] }); });
    await settle(20);

    expect(screen.host.textContent).toContain('Customer not found');
    expect(screen.host.textContent).not.toContain('علي حسن');
    expect(findButton('Receive payment')).toBeUndefined();
  });

  it('keeps the edit open when a refresh fails', async () => {
    await open();
    await click('Edit');
    await type(field('address'), 'Verdun');

    apiMock.get.mockRejectedValue(new Error('offline'));
    await act(async () => { await screen.client.refetchQueries({ queryKey: ['customer', 'x'] }); });
    await settle(20);

    expect(field('address').value).toBe('Verdun');
  });
});
