// @vitest-environment jsdom
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../services/api', () => ({ api }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));

import { branchScope, click, mount, settle } from '../features/customers/test-dom';
import { AccountsReceivablePage } from './AccountsReceivablePage';

const KEY = 'homeconnect.list.u1.receivables';
let view: ReturnType<typeof mount>;

const due = (contactToday: number) => api.get.mockImplementation(async () => {
  const body = {
    items: [], paidCount: 0, followUpCounts: { contactToday },
    summary: { totalOutstanding: '0.00', totalOverdue: '0.00', customerCount: 0, collectedThisMonth: '0.00' },
    pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
  };
  return { data: { data: body, ...body } };
});
const visit = async (url = '/receivables') => {
  view?.unmount();
  view = mount();
  api.get.mockClear();
  await view.render(<MemoryRouter initialEntries={[url]}><AccountsReceivablePage /></MemoryRouter>, branchScope('all'));
  await settle(30);
};
const lastRequest = () => api.get.mock.calls.filter(([url]) => url === '/receivables').at(-1)![1].params;
const yesterday = () => {
  const saved = JSON.parse(sessionStorage.getItem(KEY)!);
  saved.query.filters.day = '2020-01-01';
  sessionStorage.setItem(KEY, JSON.stringify(saved));
};

beforeEach(() => { sessionStorage.clear(); });
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

describe('the filter receivables opens on', () => {
  it('is Contact today as soon as someone is due, even after a visit when nobody was', async () => {
    due(0);
    await visit();
    expect(lastRequest().followUp).toBeUndefined();
    due(3);
    await visit();
    expect(lastRequest().followUp).toBe('contactToday');
  });

  it("keeps the user's own pick for the day, then starts clean on the next one", async () => {
    due(3);
    await visit();
    await click('All customersكل الزبائن');
    await visit();
    expect(lastRequest().followUp).toBeUndefined();

    yesterday();
    await visit();
    expect(lastRequest().followUp).toBe('contactToday');
  });

  it('is the one in the link, without an earlier search narrowing it', async () => {
    due(3);
    await visit();
    const saved = JSON.parse(sessionStorage.getItem(KEY)!);
    saved.query = { ...saved.query, search: 'ali', page: 3, filters: { ...saved.query.filters, tier: 'LATE' } };
    sessionStorage.setItem(KEY, JSON.stringify(saved));
    await visit('/receivables?followUp=promised');
    expect(lastRequest()).toMatchObject({ followUp: 'promised', page: 1 });
    expect(lastRequest().search).toBeUndefined();
    expect(lastRequest().tier).toBeUndefined();
  });
});
