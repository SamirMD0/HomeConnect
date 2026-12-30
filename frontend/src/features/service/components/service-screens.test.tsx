// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, findButton, mount, type, waitFor } from '../../customers/test-dom';
import { customersApi } from '../../customers/api/customers.api';
import { EditServiceJobPage } from '../../../pages/service/EditServiceJobPage';
import { NewServiceJobPage } from '../../../pages/service/NewServiceJobPage';
import { ServiceJobDetailsPage } from '../../../pages/service/ServiceJobDetailsPage';
import { ServiceJobsPage } from '../../../pages/service/ServiceJobsPage';
import { serviceJobsApi } from '../api/service-jobs.api';
import type { ServiceJob } from '../types/service.types';
import { CustomerServiceJobsSection } from './CustomerServiceJobsSection';

const auth = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const job = (over: Partial<ServiceJob> = {}): ServiceJob => ({
  id: 'j1', jobNumber: 'SV-2026-0001', customerId: CUSTOMER, customer: { id: CUSTOMER, name: 'Rami', phone: '70111222', isActive: true },
  productId: null, product: null, manualProductName: 'Fridge', manualProductModel: null, manualProductBrand: null, manualProductNotes: null,
  requestType: 'WORKSHOP_DROP_OFF', issueDescription: 'Does not cool', requestedPartName: null, routingDecision: null, companyName: null,
  sentToCompanyDate: null, receivedFromCompanyDate: null, warrantyStatus: 'UNKNOWN', warrantyNotes: null, warrantyProvider: null,
  warrantyExpiresAt: null, estimatedPrice: null, finalPrice: null, priceNotes: null, serviceCreatedDate: '2026-01-02',
  homeVisitScheduledDate: null, returnedToCustomerDate: null, status: 'RECEIVED', notes: null,
  createdBy: { id: 'u1', fullName: 'Admin', username: 'admin' }, updatedBy: null, createdAt: '2026-01-02T10:00:00Z', updatedAt: '2026-01-02T10:00:00Z',
  completedAt: null, cancelledAt: null, cancelledReason: null, ...over,
});
const listOf = (items: ServiceJob[], page = 1, totalPages = 1) => ({ items, pagination: { page, pageSize: 25, totalItems: items.length, totalPages } });
const refused = (status: number, message: string) => ({ response: { status, data: { error: { message } } } });

let view: ReturnType<typeof mount>;
let address = '';
function Address() {
  const { pathname, search } = useLocation();
  useEffect(() => { address = pathname + search; }, [pathname, search]);
  return null;
}

const open = (path: string) => view.render(
  <MemoryRouter initialEntries={[path]}>
    <Address />
    <Routes>
      <Route path="/service" element={<ServiceJobsPage />} />
      <Route path="/service/new" element={<NewServiceJobPage />} />
      <Route path="/service/:id" element={<ServiceJobDetailsPage />} />
      <Route path="/service/:id/edit" element={<EditServiceJobPage />} />
      <Route path="/customers/:id" element={<CustomerServiceJobsSection customerId={CUSTOMER} />} />
    </Routes>
  </MemoryRouter>,
);
const text = () => document.body.textContent ?? '';
const sees = (words: string) => waitFor(() => expect(text()).toContain(words));
const field = (label: string) => {
  const found = Array.from(document.querySelectorAll('label')).find((element) => element.textContent?.replace('*', '') === label);
  return found ? document.getElementById(found.htmlFor) : document.querySelector(`[placeholder="${label}"], [aria-label="${label}"]`);
};
const submit = (label: string) => act(async () => { findButton(label)!.click(); findButton(label)?.click(); });

beforeEach(() => {
  auth.role = 'ADMIN';
  view = mount();
  vi.spyOn(serviceJobsApi, 'summary').mockResolvedValue({ open: 0, atSupplier: 0, waitingForPart: 0, awaitingCustomer: 0, readyForPickup: 0, overdue: 0, deliveredThisMonth: 0 });
  vi.spyOn(serviceJobsApi, 'photos').mockResolvedValue([]);
  vi.spyOn(serviceJobsApi, 'audit').mockResolvedValue([]);
  vi.spyOn(customersApi, 'getCustomers').mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 0 } } as never);
  vi.spyOn(customersApi, 'getCustomer').mockResolvedValue({ id: CUSTOMER, name: 'Rami', phone: '70111222' } as never);
});
afterEach(() => { view.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('repair register', () => {
  it('says loading, then that there is nothing', async () => {
    let answer!: (value: ReturnType<typeof listOf>) => void;
    vi.spyOn(serviceJobsApi, 'list').mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await open('/service');
    expect(text()).toContain('Loading service jobs');
    await act(async () => answer(listOf([])));
    await sees('No open repairs');
  });

  it('shows a failed read with Retry, never as empty, and a refusal without retrying', async () => {
    const list = vi.spyOn(serviceJobsApi, 'list').mockRejectedValueOnce(refused(403, 'You cannot see these jobs')).mockResolvedValue(listOf([job()]));
    await open('/service');
    await sees('You cannot see these jobs');
    expect(text()).not.toContain('No open repairs');
    expect(list).toHaveBeenCalledTimes(1);
    view.unmount(); view = mount();
    list.mockReset().mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down')).mockResolvedValue(listOf([job()]));
    await open('/service');
    await sees('Could not load');
    await click('Retry');
    await sees('SV-2026-0001');
  });

  it('keeps filters in the address, drops ones the server would refuse and asks once after typing', async () => {
    const list = vi.spyOn(serviceJobsApi, 'list').mockResolvedValue(listOf([job()]));
    await open('/service?status=NONSENSE&warrantyStatus=UNDER_WARRANTY&customerId=abc');
    await sees('SV-2026-0001');
    expect(list.mock.calls[0][0]).toMatchObject({ status: undefined, customerId: undefined, warrantyStatus: ['UNDER_WARRANTY'] });
    await type(field('Search service jobs'), 'fr');
    await type(field('Search service jobs'), 'fri');
    await waitFor(() => expect(address).toContain('search=fri'));
    await sees('SV-2026-0001');
    expect(list.mock.calls.map(([filters]) => filters?.search)).not.toContain('fr');
  });

  it('turns a page past the end into the last page', async () => {
    vi.spyOn(serviceJobsApi, 'list').mockImplementation(async (filters) => listOf(filters?.page === 9 ? [] : [job()], filters?.page, 2));
    await open('/service?page=9');
    await waitFor(() => expect(address).toContain('page=2'));
  });

  it("sends the dashboard's old add address to the new repair page", async () => {
    await open('/service?action=add');
    await waitFor(() => expect(address).toBe('/service/new'));
  });

  it("says a failed customer history is failed, and opens New repair with the customer", async () => {
    vi.spyOn(serviceJobsApi, 'listCustomer').mockRejectedValue(refused(403, 'No'));
    await open(`/customers/${CUSTOMER}`);
    await sees('Service jobs could not be loaded');
    expect(text()).not.toContain('No service jobs yet');
    await click('New Service Job');
    await sees('Create Service Job');
    expect(address).toBe(`/service/new?customerId=${CUSTOMER}`);
    await sees('Rami');
  });
});

describe('new repair page', () => {
  const fill = async () => {
    await sees('Rami');
    await type(field('Product Name / اسم المنتج *') ?? document.querySelector('input[required]'), 'Fridge');
    await type(field('Issue Description'), 'Does not cool');
  };

  it('says what is missing beside the fields and sends nothing', async () => {
    const create = vi.spyOn(serviceJobsApi, 'create');
    await open(`/service/new?customerId=${CUSTOMER}`);
    await sees('Rami');
    await submit('Create Service Job');
    expect(text()).toContain('Choose a product or enter its name');
    expect(text()).toContain('Describe the problem');
    expect(create).not.toHaveBeenCalled();
  });

  it('creates once on a double click and opens the job', async () => {
    const create = vi.spyOn(serviceJobsApi, 'create').mockResolvedValue(job());
    vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    await open(`/service/new?customerId=${CUSTOMER}`);
    await fill();
    await submit('Create Service Job');
    await waitFor(() => expect(address).toBe('/service/j1'));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('after a lost answer never claims nothing was saved, and tries again with the same key', async () => {
    const create = vi.spyOn(serviceJobsApi, 'create').mockRejectedValue(new Error('network'));
    await open(`/service/new?customerId=${CUSTOMER}`);
    await fill();
    await submit('Create Service Job');
    await sees('It may have been saved');
    await submit('Create Service Job');
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1][0].idempotencyKey).toBe(create.mock.calls[0][0].idempotencyKey);
  });

  it("keeps what was typed when the server refuses, says why in words and asks before leaving", async () => {
    vi.spyOn(serviceJobsApi, 'create').mockRejectedValue(refused(400, 'serviceCreatedDate cannot be in the future'));
    await open(`/service/new?customerId=${CUSTOMER}`);
    await fill();
    await submit('Create Service Job');
    await sees('Date received cannot be in the future');
    expect((field('Issue Description') as HTMLTextAreaElement).value).toBe('Does not cool');
    await click('Cancel');
    expect(text()).toContain('Your unsaved changes will be lost');
    expect(address).toContain('/service/new');
  });
});

describe('repair page', () => {
  it('says a repair that is gone is gone, with a way back', async () => {
    vi.spyOn(serviceJobsApi, 'get').mockRejectedValue(refused(404, 'Service job not found'));
    await open('/service/j1');
    await sees('This repair was not found');
    expect(findButton('Back to repairs')).toBeDefined();
  });

  it('does not change the status when somebody else moved the job meanwhile', async () => {
    const get = vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    const status = vi.spyOn(serviceJobsApi, 'status');
    await open('/service/j1');
    await sees('SV-2026-0001');
    await click('Update status');
    get.mockResolvedValue(job({ status: 'WAITING_FOR_PART' }));
    await click('Update status', document.querySelector('[role="dialog"]')!);
    await sees('Someone else changed this job. It is now Waiting for part');
    expect(status).not.toHaveBeenCalled();
  });

  it('shows a refused status in words and does not offer staff a step back', async () => {
    auth.role = 'EMPLOYEE';
    vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job({ status: 'WAITING_FOR_PART' }));
    vi.spyOn(serviceJobsApi, 'status').mockRejectedValue(refused(400, 'Final service jobs must use the reopen action'));
    await open('/service/j1');
    await sees('SV-2026-0001');
    await click('Update status');
    const box = document.querySelector('[role="dialog"]')!;
    expect(box.textContent).not.toContain('Awaiting inspection');
    await click('Update status', box);
    await sees('must use the reopen action');
    expect(findButton('Cancel job')).toBeUndefined();
  });

  it('cancels with no note', async () => {
    vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    const cancel = vi.spyOn(serviceJobsApi, 'cancel').mockResolvedValue(job({ status: 'CANCELLED' }));
    await open('/service/j1');
    await sees('SV-2026-0001');
    await click('Cancel job');
    expect(text()).toContain('Note (optional)');
    await submit('Cancel service job');
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    expect(cancel).toHaveBeenCalledWith('j1', { reason: undefined });
  });

  it('lets a photo that did not load be tried again, and writes history without codes', async () => {
    vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    vi.spyOn(serviceJobsApi, 'photos').mockResolvedValue([{ id: 'p1', serviceJobId: 'j1', stage: 'INTAKE', mime: 'image/jpeg', bytes: 1, createdAt: '2026-01-02', createdBy: { id: 'u1', fullName: 'Admin' } }]);
    const photo = vi.spyOn(serviceJobsApi, 'photo').mockRejectedValue(new Error('gone'));
    vi.spyOn(serviceJobsApi, 'audit').mockResolvedValue([{ id: 'a1', action: 'CHANGE_STATUS', changedByName: 'Admin', changedByUsername: 'admin', changedAt: '2026-01-03T10:00:00Z', reason: 'Status changed from RECEIVED to SENT_TO_COMPANY', beforeValues: { status: 'RECEIVED' }, afterValues: { status: 'SENT_TO_COMPANY' } }]);
    await open('/service/j1');
    await sees('Photo did not load');
    await sees('Sent to service centre');
    expect(text()).not.toMatch(/SENT_TO_COMPANY|CHANGE_STATUS/);
    await click('Retry');
    await waitFor(() => expect(photo).toHaveBeenCalledTimes(2));
  });
});

describe('edit repair page', () => {
  it('keeps typing after a change by somebody else and replaces only the field both changed', async () => {
    const get = vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    const update = vi.spyOn(serviceJobsApi, 'update').mockResolvedValue(job());
    await open('/service/j1/edit');
    await sees('Edit SV-2026-0001');
    await type(field('Note (optional)'), 'mine');
    await type(field('Estimate'), '20');
    get.mockResolvedValue(job({ estimatedPrice: '35.00' }));
    await submit('Save changes');
    await sees('Estimate was changed by someone else');
    expect((field('Note (optional)') as HTMLTextAreaElement).value).toBe('mine');
    expect((field('Estimate') as HTMLInputElement).value).toBe('35.00');
    expect(update).not.toHaveBeenCalled();
    await submit('Save changes');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith('j1', { notes: 'mine' });
  });

  it('lets staff save only what the server takes from them', async () => {
    auth.role = 'EMPLOYEE';
    vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    const update = vi.spyOn(serviceJobsApi, 'update').mockResolvedValue(job());
    await open('/service/j1/edit');
    await sees('Edit SV-2026-0001');
    expect(field('Estimate')).toBeNull();
    expect((field('Reported problem') as HTMLTextAreaElement).disabled).toBe(true);
    await type(field('Note (optional)'), 'called');
    await submit('Save changes');
    await waitFor(() => expect(update).toHaveBeenCalledWith('j1', { notes: 'called' }));
  });
});
