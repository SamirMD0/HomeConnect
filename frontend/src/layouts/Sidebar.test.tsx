import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { Sidebar } from './Sidebar';
import { findActiveItem, findActiveSection, isItemVisible, isPathActive, NAVIGATION, type NavigationRole } from './navigation';
import { readOpenGroups } from './useOpenGroups';

const authState = vi.hoisted(() => ({ role: 'ADMIN' as NavigationRole, fullName: 'Sam Owner' }));
vi.stubGlobal('__APP_VERSION__', '0.0.0');

const bills = vi.hoisted(() => ({ count: 0 }));
vi.mock('../features/treasury/hooks', () => ({ useTreasuryBadge: () => 0 }));
vi.mock('../features/suppliers/hooks/useUnlinkedBillsCount', () => ({ useUnlinkedBillsCount: () => bills.count }));

const returnsWaiting = vi.hoisted(() => ({ count: 0 }));
vi.mock('../features/sales-orders/hooks/useReturnsWaitingCount', () => ({ useReturnsWaitingCount: () => returnsWaiting.count }));

const printWaiting = vi.hoisted(() => ({ count: 0 }));
vi.mock('../features/print-jobs/usePrintJobs', () => ({ usePrintJobsWaitingCount: () => printWaiting.count }));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authState.role, fullName: authState.fullName } }),
}));

function render(props: { path: string; collapsed: boolean }) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[props.path]}>
      <Sidebar collapsed={props.collapsed} onToggle={() => {}} onLogout={() => {}} />
    </MemoryRouter>
  );
}

describe('Sidebar', () => {
  it('renders every section heading in expanded mode', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/', collapsed: false });
    for (const section of NAVIGATION) {
      expect(html).toContain(section.heading.en);
    }
  });

  it('collapsed rail shows one button per group', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/', collapsed: true });
    expect(html).not.toContain('>Sales<');
    expect(html).toContain('aria-label="Sales / المبيعات"');
    expect(html).toContain('title="Sales / المبيعات"');
  });

  it('opens the group that holds the current page', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/products', collapsed: false });
    expect(html).toContain('href="/products/brands"');
    expect(html).not.toContain('href="/sales-orders"');
  });

  it('hides ADMIN-only items from EMPLOYEE accounts', () => {
    authState.role = 'EMPLOYEE';
    const settingsHtml = render({ path: '/settings/updates', collapsed: false });
    expect(settingsHtml).toContain('href="/settings/updates"');
    expect(settingsHtml).not.toContain('href="/settings/backup"');
    expect(settingsHtml).not.toContain('href="/pricing-cards"');
    const financeHtml = render({ path: '/treasury', collapsed: false });
    expect(financeHtml).toContain('href="/treasury/cheques"');
    expect(financeHtml).not.toContain('href="/accounting"');
    authState.role = 'ADMIN';
  });

  it('marks a nested route as active on its parent item', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/products/abc-123', collapsed: false });
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
    const activeAnchor = html.match(/<a[^>]*aria-current="page"[^>]*>/)?.[0] ?? '';
    expect(activeAnchor).toContain('href="/products"');
  });

  it('never marks two links active for a single path', () => {
    authState.role = 'ADMIN';
    for (const path of [
      '/',
      '/ledger',
      '/products',
      '/products/brands',
      '/inventory/transfers',
      '/treasury/cheques',
      '/reports',
      '/settings/general',
    ]) {
      const html = render({ path, collapsed: false });
      const matches = html.match(/aria-current="page"/g) ?? [];
      expect(matches.length, `Expected exactly one active link for ${path}`).toBe(1);
    }
  });

  it('renders Arabic label text with dir="rtl" on its span only', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/', collapsed: false });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('المبيعات');
    expect(html).not.toMatch(/<aside[^>]*dir="rtl"/);
  });

  it('shows a Sign out control accessible by role', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/', collapsed: false });
    expect(html).toContain('aria-label="Sign out"');
  });
});

describe('navigation helpers', () => {
  it('isPathActive treats "/" strictly', () => {
    expect(isPathActive('/', '/')).toBe(true);
    expect(isPathActive('/', '/products')).toBe(false);
  });

  it('isPathActive matches exact and nested paths', () => {
    expect(isPathActive('/products', '/products')).toBe(true);
    expect(isPathActive('/products', '/products/abc')).toBe(true);
    expect(isPathActive('/products', '/products-legacy')).toBe(false);
  });

  it('isItemVisible enforces role guard', () => {
    const admin: NavigationRole = 'ADMIN';
    const employee: NavigationRole = 'EMPLOYEE';
    expect(isItemVisible({ key: 'x', label: { en: 'x', ar: 'x' }, path: '/x', icon: {} as never }, employee)).toBe(true);
    expect(
      isItemVisible(
        { key: 'x', label: { en: 'x', ar: 'x' }, path: '/x', icon: {} as never, requiresRole: ['ADMIN'] },
        employee
      )
    ).toBe(false);
    expect(
      isItemVisible(
        { key: 'x', label: { en: 'x', ar: 'x' }, path: '/x', icon: {} as never, requiresRole: ['ADMIN'] },
        admin
      )
    ).toBe(true);
  });

  it('findActiveItem returns the deepest match', () => {
    const item = findActiveItem('/products/deep/child', 'ADMIN');
    expect(item?.key).toBe('products');
  });

  it('rolls waiting counts up to a closed group', () => {
    authState.role = 'ADMIN';
    returnsWaiting.count = 2;
    expect(render({ path: '/', collapsed: true })).toContain('aria-label="Sales / المبيعات, 2 waiting"');
    expect(render({ path: '/', collapsed: false })).toContain('aria-label="Sales / المبيعات, 2 waiting"');
    expect(render({ path: '/sales-orders', collapsed: false })).toContain(
      'aria-label="Returns / المرتجعات, 2 returns waiting"'
    );
    returnsWaiting.count = 0;
    expect(render({ path: '/sales-orders', collapsed: false })).toContain('aria-label="Returns / المرتجعات"');
  });

  it('shows the unlinked supplier bills count on Suppliers only when there are some', () => {
    authState.role = 'ADMIN';
    bills.count = 0;
    expect(render({ path: '/', collapsed: false })).not.toContain('unlinked bill');
    bills.count = 3;
    const html = render({ path: '/suppliers', collapsed: false });
    expect(html).toContain('aria-label="Suppliers / المورّدون, 3 unlinked bills"');
    expect(html).toMatch(/>3<\/span>/);
    bills.count = 0;
  });

  it('findActiveSection finds the group of a nested page', () => {
    expect(findActiveSection('/treasury/cheques', 'ADMIN')?.id).toBe('finance');
    expect(findActiveSection('/dashboards/sales', 'ADMIN')?.id).toBe('dashboards');
  });

  it('readOpenGroups survives bad stored values', () => {
    expect(readOpenGroups('not json')).toEqual([]);
    expect(readOpenGroups(null)).toEqual([]);
    expect(readOpenGroups('{"a":1}')).toEqual([]);
    expect(readOpenGroups('["sales"]')).toEqual(['sales']);
    expect(readOpenGroups('["sales", 3]')).toEqual(['sales']);
  });

  it('gives every page a unique label so page jump and screen readers can tell them apart', () => {
    const items = NAVIGATION.flatMap((section) => section.items);
    const en = items.map((item) => item.label.en);
    const ar = items.map((item) => item.label.ar);
    expect(en.filter((label, index) => en.indexOf(label) !== index)).toEqual([]);
    expect(ar.filter((label, index) => ar.indexOf(label) !== index)).toEqual([]);
  });

  it('shows short names inside the Dashboards group but keeps the full name for screen readers', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/dashboards/sales', collapsed: false });
    const anchor = html.match(/<a[^>]*href="\/dashboards\/sales"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? '';
    expect(anchor).toContain('aria-label="Sales Dashboard / لوحة المبيعات"');
    expect(anchor).toMatch(/>Sales<\/span>/);
    expect(anchor).not.toMatch(/>Sales Dashboard<\/span>/);
  });
});

describe('Inventory → Stock and Adjustment', () => {
  it('has no separate Stock section; Stock nests under Inventory', () => {
    authState.role = 'ADMIN';
    expect(NAVIGATION.map((section) => section.id)).not.toContain('stock');
    const html = render({ path: '/products', collapsed: false });
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Stock \/ إدارة المخزون"/);
    expect(html).not.toContain('href="/inventory/transfers"');
  });

  it('opens the nested Stock list on a stock page', () => {
    authState.role = 'ADMIN';
    const html = render({ path: '/inventory/transfers', collapsed: false });
    expect(html).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-label="Stock \/ إدارة المخزون"/);
    for (const href of ['/inventory/place-stock', '/inventory?view=adjustment', '/inventory/stock-exceptions', '/inventory/onboarding']) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it('marks exactly one of Stock Levels and Adjustment as the current page', () => {
    authState.role = 'ADMIN';
    for (const [path, href] of [['/inventory', '/inventory'], ['/inventory?view=adjustment', '/inventory?view=adjustment'], ['/inventory?product=p1', '/inventory']] as const) {
      const html = render({ path, collapsed: false });
      const current = html.match(/<a[^>]*aria-current="page"[^>]*>/g) ?? [];
      expect(current, path).toHaveLength(1);
      expect(current[0]).toContain(`href="${href}"`);
    }
  });
});
