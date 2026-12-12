import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DASHBOARD_QUERY_KEY, parseStoredDashboardQuery, storeDashboardQuery } from './useDashboardFilters';

const hooks = vi.hoisted(() => {
  const result = () => ({ data: undefined, isLoading: false, isError: false, isFetching: false, refetch: () => {} });
  return {
    useCustomerAnalytics: vi.fn(result),
    useRefreshDashboard: vi.fn(() => () => {}),
  };
});
vi.mock('./useDashboard', () => hooks);
vi.mock('../components/sections/CustomerAnalytics', () => ({ CustomerAnalytics: () => <section>Customer analytics</section> }));

import { CustomersDashboardPage } from '../pages/ModuleDashboardPages';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

describe('dashboard date range', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back to this month when nothing usable is stored', () => {
    const fallback = { range: 'month', includeArchived: false };
    expect(parseStoredDashboardQuery(null)).toEqual(fallback);
    expect(parseStoredDashboardQuery('not json')).toEqual(fallback);
    expect(parseStoredDashboardQuery('{"range":"decade"}')).toEqual(fallback);
    expect(parseStoredDashboardQuery('[1,2]')).toEqual(fallback);
  });

  it('reads back a stored preset or custom range', () => {
    expect(parseStoredDashboardQuery('{"range":"week","includeArchived":true}')).toEqual({ range: 'week', includeArchived: true });
    expect(parseStoredDashboardQuery('{"range":"custom","from":"2026-11-01","to":"2026-11-30","includeArchived":false}')).toEqual({
      range: 'custom',
      from: '2026-11-01',
      to: '2026-11-30',
      includeArchived: false,
    });
  });

  it('saves the chosen range so the next dashboard can read it', () => {
    const storage = memoryStorage();
    storeDashboardQuery(storage, { range: 'quarter', includeArchived: false });
    expect(parseStoredDashboardQuery(storage.getItem(DASHBOARD_QUERY_KEY))).toEqual({ range: 'quarter', includeArchived: false });
  });

  it('opens a dashboard on the range chosen on the previous one', () => {
    vi.stubGlobal('window', {
      sessionStorage: memoryStorage({ [DASHBOARD_QUERY_KEY]: '{"range":"week","includeArchived":false}' }),
      localStorage: memoryStorage(),
    });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CustomersDashboardPage />
      </MemoryRouter>
    );
    expect(hooks.useCustomerAnalytics).toHaveBeenLastCalledWith({ range: 'week', includeArchived: false });
    expect(html).toMatch(/aria-pressed="true"[^>]*>Week</);
  });
});
