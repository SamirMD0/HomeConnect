// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, findButton, mount, type, waitFor } from '../../customers/test-dom';
import { customersApi } from '../../customers/api/customers.api';
import { EditServiceJobPage } from '../../../pages/service/EditServiceJobPage';
import { NewServiceJobPage } from '../../../pages/service/NewServiceJobPage';
import { ServiceJobDetailsPage } from '../../../pages/service/ServiceJobDetailsPage';
import { ServiceJobStatusPage } from '../../../pages/service/ServiceJobStatusPage';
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
  productId: null, product: null, manualProductName: 'Fridge', manualProductModel: null, manualProductBrand: null, manualProductNotes: null, quantity: 1,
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
      <Route path="/service/:id/status" element={<ServiceJobStatusPage />} />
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
  vi.spyOn(serviceJobsApi, 'repairers').mockResolvedValue([{ id: 'a1', fullName: 'Samir' }, { id: 'a2', fullName: 'Hadi' }]);
  vi.spyOn(serviceJobsApi, 'suppliers').mockResolvedValue([{ id: 's1', name: 'Beko Lebanon', companyName: null, phone: '01222333' }]);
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
    await sees('Fridge');
  });

  it('keeps filters in the address, drops ones the server would refuse and asks once after typing', async () => {
    const list = vi.spyOn(serviceJobsApi, 'list').mockResolvedValue(listOf([job()]));
    await open('/service?status=NONSENSE&warrantyStatus=UNDER_WARRANTY&customerId=abc');
    await sees('Fridge');
    expect(list.mock.calls[0][0]).toMatchObject({ status: undefined, customerId: undefined, warrantyStatus: ['UNDER_WARRANTY'] });
    await type(field('Search service jobs'), 'fr');
    await type(field('Search service jobs'), 'fri');
    await waitFor(() => expect(address).toContain('search=fri'));
    await sees('Fridge');
    expect(list.mock.calls.map(([filters]) => filters?.search)).not.toContain('fr');
  });

  it('ignores a day that does not exist instead of asking the server for it', async () => {
    const list = vi.spyOn(serviceJobsApi, 'list').mockResolvedValue(listOf([job()]));
    await open('/service?dateFrom=2026-99-99&dateTo=2026-02-31');
    await sees('Fridge');
    expect(list.mock.calls[0][0]).not.toMatchObject({ dateFrom: expect.any(String) });
    expect(list.mock.calls[0][0]).not.toMatchObject({ dateTo: expect.any(String) });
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

  it('says which later changes the first saved job does not have', async () => {
    const create = vi.spyOn(serviceJobsApi, 'create').mockRejectedValueOnce(new Error('network'));
    vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    await open(`/service/new?customerId=${CUSTOMER}`);
    await fill();
    await submit('Create Service Job');
    await sees('It may have been saved');
    await type(field('Product Name / اسم المنتج *') ?? document.querySelector('input[required]'), 'Oven');
    await type(field('Serial number (optional)'), 'SN-9');
    create.mockResolvedValue(job({ serviceCreatedDate: new Date().toLocaleDateString('en-CA') }));
    await submit('Create Service Job');
    await sees('already saved from your first try');
    expect(text()).toContain('Your later changes were not saved: Product name, Serial number.');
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
    await sees('Sent to the company');
    expect(text()).not.toMatch(/SENT_TO_COMPANY|CHANGE_STATUS/);
    await click('Retry');
    await waitFor(() => expect(photo).toHaveBeenCalledTimes(2));
  });
});

describe('status page', () => {
  const pick = async (label: string) => {
    const radio = Array.from(document.querySelectorAll('label')).find((element) => element.textContent === label)!.querySelector('input')!;
    await act(async () => radio.click());
  };
  const choose = (element: Element | null, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(element, value);
    element!.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const start = async (over: Partial<ServiceJob> = {}) => {
    const get = vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job(over));
    const status = vi.spyOn(serviceJobsApi, 'status').mockResolvedValue(job());
    await open('/service/j1/status');
    await sees('New status');
    return { get, status };
  };

  it('asks which admin takes a workshop repair and sends it once', async () => {
    const { status } = await start();
    await pick('Repairing in our workshop');
    await sees('Hadi');
    await submit('Save status');
    expect(text()).toContain('Choose the admin who takes the repair');
    expect(status).not.toHaveBeenCalled();
    await choose(field('Which admin takes the repair?'), 'a2');
    await submit('Save status');
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    expect(status).toHaveBeenCalledWith('j1', { status: 'IN_WORKSHOP_REPAIR', repairById: 'a2' });
    await waitFor(() => expect(address).toBe('/service/j1'));
  });

  it('asks which supplier covers a warranty repair', async () => {
    const { status } = await start();
    await pick('Sent to the company');
    await submit('Save status');
    expect(text()).toContain('Say whether the repair is under warranty');
    await pick('Yes, the supplier covers it');
    expect(text()).toContain('Choose the supplier who repairs it');
    expect(text()).toContain('Free (warranty)');
    await sees('Beko Lebanon');
    await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Beko Lebanon'))!.click());
    await submit('Save status');
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    expect(status).toHaveBeenCalledWith('j1', { status: 'SENT_TO_COMPANY', sentToCompanyDate: expect.any(String), warrantyStatus: 'UNDER_WARRANTY', supplierId: 's1' });
  });

  it('asks what a repair without warranty costs, and refuses a wrong amount', async () => {
    const { status } = await start();
    await pick('Sent to the company');
    await pick('No, it is a paid repair');
    await type(field('How much will it cost the customer? (USD)'), 'abc');
    await submit('Save status');
    expect(text()).toContain('Enter an amount such as 25');
    await type(field('How much will it cost the customer? (USD)'), '25.5');
    await submit('Save status');
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    expect(status).toHaveBeenCalledWith('j1', { status: 'SENT_TO_COMPANY', sentToCompanyDate: expect.any(String), warrantyStatus: 'NO_WARRANTY', estimatedPrice: '25.5' });
  });

  it('sends a job a second time although it came back and was handed over before', async () => {
    const { status } = await start({ sentToCompanyDate: '2026-01-03', receivedFromCompanyDate: '2026-01-10', returnedToCustomerDate: '2026-01-11', warrantyStatus: 'NO_WARRANTY' });
    await pick('Sent to the company');
    await submit('Save status');
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
  });

  it('returns a product to its supplier with a debit note, once', async () => {
    const { status } = await start({ warrantyStatus: 'UNDER_WARRANTY' });
    await pick('Returned to the company');
    await submit('Save status');
    expect(text()).toContain('Choose the supplier the product goes back to');
    expect(text()).toContain('Enter the amount the company credits');
    expect(status).not.toHaveBeenCalled();
    await sees('Beko Lebanon');
    await act(async () => Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Beko Lebanon'))!.click());
    await type(field('Amount of the debit note (USD)'), '40.5');
    expect(text()).toContain('off what the shop owes');
    await submit('Save status');
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    expect(status).toHaveBeenCalledWith('j1', { status: 'RETURNED_TO_COMPANY', returnedToCompanyDate: expect.any(String), supplierId: 's1', returnAmount: '40.5' });
  });

  it('keeps a debit note that still stands, and offers staff no return', async () => {
    const noted = { supplier: { id: 's1', name: 'Beko Lebanon' }, returnNote: { id: 'n1', supplierId: 's1', amount: '40.00', currency: 'USD' as const, status: 'ACTIVE' } };
    const { status } = await start(noted);
    await pick('Returned to the company');
    expect(text()).toContain("already in the supplier's account");
    await submit('Save status');
    await waitFor(() => expect(status).toHaveBeenCalledWith('j1', { status: 'RETURNED_TO_COMPANY', returnedToCompanyDate: expect.any(String) }));
    view.unmount(); view = mount();
    auth.role = 'EMPLOYEE';
    await start(noted);
    expect(text()).not.toContain('Back to the company');
  });

  it('says a failed list of admins or suppliers is failed, with Retry', async () => {
    vi.spyOn(serviceJobsApi, 'repairers').mockRejectedValue(refused(403, 'No'));
    vi.spyOn(serviceJobsApi, 'suppliers').mockRejectedValue(refused(403, 'No'));
    await start({ warrantyStatus: 'UNDER_WARRANTY' });
    await pick('Repairing in our workshop');
    await sees('The admins could not be loaded');
    await pick('Sent to the company');
    await sees('The suppliers could not be loaded');
    expect(text()).not.toContain('This branch has no suppliers yet');
  });

  it('does not save over a move somebody else made meanwhile', async () => {
    const { get, status } = await start();
    await pick('Ready for pickup');
    get.mockResolvedValue(job({ status: 'WAITING_FOR_PART' }));
    await submit('Save status');
    await sees('Someone else changed this job. It is now Waiting for part');
    expect(status).not.toHaveBeenCalled();
  });

  it('says to reopen a job that was closed meanwhile, and offers no status', async () => {
    const { get, status } = await start();
    await pick('Ready for pickup');
    get.mockResolvedValue(job({ status: 'CANCELLED' }));
    await submit('Save status');
    await sees('This repair is closed (Cancelled)');
    expect(text()).toContain('Use Reopen on the repair page');
    expect(findButton('Save status')).toBeUndefined();
    expect(status).not.toHaveBeenCalled();
  });

  it('after a lost answer reads the job first and never moves it twice', async () => {
    const { get, status } = await start();
    status.mockRejectedValue(new Error('network'));
    await pick('Ready for pickup');
    await submit('Save status');
    await sees('The status may have changed');
    get.mockResolvedValue(job({ status: 'READY_FOR_PICKUP' }));
    await submit('Save status');
    await waitFor(() => expect(address).toBe('/service/j1'));
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('keeps the choice when the server refuses, and offers staff no step back and no change of a given answer', async () => {
    auth.role = 'EMPLOYEE';
    const { status } = await start({ status: 'IN_WORKSHOP_REPAIR', warrantyStatus: 'NO_WARRANTY', estimatedPrice: '30.00' });
    status.mockRejectedValue(refused(400, 'sentToCompanyDate cannot be in the future'));
    expect(text()).not.toContain('Awaiting inspection');
    await pick('Sent to the company');
    expect(text()).toContain('Only an admin can change this');
    expect((field('How much will it cost the customer? (USD)') as HTMLInputElement).disabled).toBe(true);
    await submit('Save status');
    await sees('Date sent to the company cannot be in the future');
    expect(address).toBe('/service/j1/status');
  });
});

describe('edit repair page', () => {
  it('does not call your own price somebody else\'s after a lost answer', async () => {
    const get = vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job());
    const update = vi.spyOn(serviceJobsApi, 'update').mockRejectedValue(new Error('network'));
    await open('/service/j1/edit');
    await sees('Edit SV-2026-0001');
    await type(field('Estimate'), '25.5');
    await submit('Save changes');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    get.mockResolvedValue(job({ estimatedPrice: '25.50' }));
    await submit('Save changes');
    await waitFor(() => expect(address).toBe('/service/j1'));
    expect(update).toHaveBeenCalledTimes(1);
  });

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

  it('takes a whole quantity only, and sends it as a number', async () => {
    auth.role = 'EMPLOYEE';
    vi.spyOn(serviceJobsApi, 'get').mockResolvedValue(job({ quantity: 2 }));
    const save = vi.spyOn(serviceJobsApi, 'update').mockResolvedValue(job({ quantity: 4 }));
    await open('/service/j1/edit');
    await sees('Nothing changed yet.');
    await type(field('Quantity'), '0');
    await sees('Enter a whole number from 1 to 999');
    await type(field('Quantity'), '4');
    await sees('2 → 4');
    await submit('Save changes');
    await waitFor(() => expect(save).toHaveBeenCalledWith('j1', { quantity: 4 }));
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
    await type(field('Serial number'), 'SN-1');
    await submit('Save changes');
    await waitFor(() => expect(update).toHaveBeenCalledWith('j1', { notes: 'called', serialNumber: 'SN-1' }));
  });
});
