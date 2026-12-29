// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { branchScope, click, dialog, findButton, mount, press, settle, type, waitFor } from '../../features/customers/test-dom';
import { CustomersListPage } from './CustomersListPage';

const { apiMock, auth } = vi.hoisted(() => ({
  apiMock: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { role: 'ADMIN' },
}));
vi.mock('../../services/api', () => ({ api: apiMock }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));

type Params = { page: number; limit: number; search: string; filter?: string; sortBy?: string; sortOrder?: string };

const row = (id: string, name: string, branchId: string, extra: object = {}) => ({
  id, name, branchId, phone: '+961 70 123456', address: null, notes: null, isActive: true,
  createdAt: '2026-05-01T08:00:00.000Z', updatedAt: '2026-05-01T08:00:00.000Z', ...extra,
});

/** 30 matching customers: page size decides how many pages there are. */
function serve(params: Params) {
  const all = Array.from({ length: 30 }, (_, index) => row(`c${index + 1}`, `Customer ${index + 1}`, index % 2 ? 'b2' : 'b1'));
  all[0] = row('c1', 'محمد سالم', 'b1', { sameNameCount: 2 });
  const size = params.limit;
  return {
    data: {
      success: true,
      data: all.slice((params.page - 1) * size, params.page * size),
      meta: { pagination: { page: params.page, pageSize: size, totalItems: all.length, totalPages: Math.ceil(all.length / size) } },
    },
  };
}

const lists = () => apiMock.get.mock.calls.filter(([url]) => url === '/customers').map(([, config]) => config.params as Params);
const last = () => lists().at(-1)!;
let screen: ReturnType<typeof mount>;

function Profile() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate('/customers')}>Back to list</button>;
}
const app = (
  <MemoryRouter initialEntries={['/customers']}>
    <Routes>
      <Route path="/customers" element={<CustomersListPage />} />
      <Route path="/customers/:id" element={<Profile />} />
    </Routes>
  </MemoryRouter>
);
const open = async (kind: 'all' | 'b1' = 'b1') => {
  await screen.render(app, branchScope(kind));
  await waitFor(() => expect(screen.host.querySelectorAll('tbody tr').length).toBeGreaterThan(0));
};
const searchBox = () => screen.host.querySelector<HTMLInputElement>('input[type="search"]');
const chooseFilter = async (label: string) => {
  await click('Filter');
  await click(label);
  await press('Escape');
};
const chooseSort = async (label: string) => {
  await click('Sort By');
  // The menu opens a moment after the click.
  await waitFor(() => expect(document.querySelector('[data-radix-popper-content-wrapper]')).not.toBeNull());
  await click(label, document.querySelector('[data-radix-popper-content-wrapper]')!);
  await press('Escape');
};

beforeEach(() => {
  auth.role = 'ADMIN';
  apiMock.get.mockReset().mockImplementation((url: string, config: { params: Params }) =>
    url === '/customers' ? Promise.resolve(serve(config.params)) : Promise.resolve({ data: { data: { customers: [], suggestions: [] } } }));
  apiMock.post.mockReset();
  screen = mount();
});
afterEach(() => {
  screen.unmount();
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('customer list query', () => {
  it('keeps the search, filter, sort and page through a visit to a profile', async () => {
    await open();
    await type(searchBox(), 'sal');
    await chooseFilter('Overdue');
    await chooseSort('Name');
    await settle(350);
    await waitFor(() => expect(findButton('Page 2')).toBeDefined());
    await click('Page 2');
    await waitFor(() => expect(last()).toMatchObject({ page: 2, search: 'sal', filter: 'overdue', sortBy: 'name' }));

    await act(async () => screen.host.querySelector<HTMLElement>('tbody tr')!.click());
    await click('Back to list');

    expect(searchBox()!.value).toBe('sal');
    await waitFor(() => expect(last()).toMatchObject({ page: 2, limit: 25, search: 'sal', filter: 'overdue', sortBy: 'name', sortOrder: 'asc' }));
  });

  it('sends every filter and sort to the server with paging, starting again at page one', async () => {
    await open('all');
    for (const [label, filter] of [['With balance', 'withBalance'], ['Overdue', 'overdue'], ['No debt', 'noDebt'], ['Inactive', 'inactive'], ['Same name', 'sameName']]) {
      await chooseFilter(label);
      await waitFor(() => expect(last()).toMatchObject({ page: 1, limit: 25, filter }));
    }
    await chooseFilter('All');
    await waitFor(() => expect(screen.host.textContent).not.toContain('Filter:'));
    for (const [label, sortBy, sortOrder] of [['Name', 'name', 'asc'], ['Outstanding', 'outstanding', 'desc'], ['Overdue', 'overdue', 'desc'], ['Last payment', 'lastPayment', 'desc']]) {
      await chooseSort(label);
      await waitFor(() => expect(last()).toMatchObject({ page: 1, limit: 25, sortBy, sortOrder }));
    }
    await chooseSort('Date added');
    await settle(20);
    // The default order is what the server does when no sort is sent.
    expect(screen.client.getQueryCache().findAll({ queryKey: ['customers'] }).some((query) => {
      const params = query.queryKey[1] as Params;
      return query.getObserversCount() > 0 && params.sortBy === undefined && params.filter === undefined;
    })).toBe(true);
  });

  it('waits for a pause in typing and keeps the table up while it searches', async () => {
    await open();
    const before = lists().length;
    await type(searchBox(), 'm');
    await settle(100);
    await type(searchBox(), 'mo');
    await settle(100);
    await type(searchBox(), 'moh');
    expect(lists()).toHaveLength(before);

    let release!: () => void;
    apiMock.get.mockImplementation((_url: string, config: { params: Params }) => new Promise((resolve) => { release = () => resolve(serve(config.params)); }));
    await settle(350);
    expect(lists()).toHaveLength(before + 1);
    expect(last().search).toBe('moh');
    expect(screen.host.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
    await act(async () => release());
  });

  it('drops Same name when leaving All branches, without asking the server for it', async () => {
    await open('all');
    await chooseFilter('Same name');
    await waitFor(() => expect(last().filter).toBe('sameName'));
    const before = lists().length;

    await screen.render(app, branchScope('b1'));
    await settle(20);

    expect(lists().slice(before).some((params) => params.filter === 'sameName')).toBe(false);
    await screen.render(app, branchScope('all'));
    await settle(20);
    expect(screen.host.textContent).not.toContain('Filter:');
  });
});

describe('customer list actions', () => {
  it('keeps import, merge, print and export from an employee', async () => {
    auth.role = 'EMPLOYEE';
    await open('all');

    for (const label of ['Import CSV', 'Print', 'Export', '2 customers share this name. Review or merge']) {
      expect(findButton(label), label).toBeUndefined();
    }
    expect(screen.host.querySelector('[aria-label="2 customers share this name"]')).toBeTruthy();
    expect(findButton('Add Customer')).toBeDefined();
  });

  it('opens import under All branches and merge from the same-name warning', async () => {
    await open('all');
    expect(findButton('Add Customer')!.hasAttribute('disabled')).toBe(true);
    await click('Import CSV');
    expect(dialog('Import customers from CSV')).toBeDefined();
    await press('Escape');
    await waitFor(() => expect(dialog('Import customers from CSV')).toBeUndefined());

    await click('2 customers share this name. Review or merge');
    expect(dialog('Customers with the same name')).toBeDefined();
    expect(apiMock.get).toHaveBeenCalledWith('/customers/merges/c1/candidates');
  });

  it('offers View profile in each row menu', async () => {
    await open();
    await click('Actions for Customer 2');
    await click('View profile');
    expect(findButton('Back to list')).toBeDefined();
  });

  it('exports every matching row for an admin, with +961 numbers kept as typed', async () => {
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((value: Blob) => { blob = value; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await open('all');
    await chooseFilter('With balance');
    await waitFor(() => expect(last().filter).toBe('withBalance'));

    await click('Export');
    await click('Export CSV (Excel)');
    await waitFor(() => expect(blob).toBeDefined());

    const csv = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob!); });
    expect(csv).toContain('Customer,Branch,Phone,Last payment,Next due,Status');
    expect(csv.trim().split('\r\n')).toHaveLength(31);
    expect(csv).toContain('"=""+961 70 123456"""');
    expect(csv).not.toContain("'+961");
    expect(last()).toMatchObject({ filter: 'withBalance', limit: 100 });
  });

  it('prints every matching row, not only the page on screen', async () => {
    let printed = 0;
    window.print = vi.fn(() => { printed = screen.host.querySelectorAll('tbody tr').length; window.dispatchEvent(new Event('afterprint')); });
    await open();
    await click('Print');
    await waitFor(() => expect(printed).toBe(30));
  });
});

describe('adding a customer', () => {
  const nameField = () => dialog('Add New Customer')!.querySelector<HTMLInputElement>('input[name="name"]');

  it('asks before throwing away a half-typed customer, and closes a clean form at once', async () => {
    await open();
    await click('Add Customer');
    await click('Cancel', dialog('Add New Customer')!);
    await waitFor(() => expect(dialog('Add New Customer')).toBeUndefined());

    await click('Add Customer');
    await type(nameField(), 'Half typed');
    for (const close of [() => press('Escape'), () => click('Cancel', dialog('Add New Customer')!), () => click('Close dialog', dialog('Add New Customer')!)]) {
      await close();
      expect(dialog('Discard this customer?')).toBeDefined();
      await press('Escape');
      expect(dialog('Discard this customer?')).toBeUndefined();
      expect(nameField()!.value).toBe('Half typed');
    }

    await press('Escape');
    await click('Confirm', dialog('Discard this customer?')!);
    await waitFor(() => expect(dialog('Add New Customer')).toBeUndefined());
  });

  it('creates one customer however fast Save is pressed', async () => {
    apiMock.post.mockImplementation(() => new Promise(() => undefined));
    await open();
    await click('Add Customer');
    await type(nameField(), 'Rana');
    await type(dialog('Add New Customer')!.querySelector('input[name="phone"]'), '70123456');
    const form = dialog('Add New Customer')!.querySelector('form')!;
    await act(async () => { form.requestSubmit(); form.requestSubmit(); });
    await settle(20);
    await act(async () => { form.requestSubmit(); });
    await settle(20);

    expect(apiMock.post).toHaveBeenCalledTimes(1);
    expect(apiMock.post).toHaveBeenCalledWith('/customers', { name: 'Rana', phone: '70123456', address: '', notes: '', creditLimit: null });
  });
});
