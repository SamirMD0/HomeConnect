import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { isItemVisible, NAVIGATION } from '../../layouts/navigation';
import { AccountingPage } from './AccountingPage';
import { friendlyText, PrintHeading, sourceName } from './ui';

const auth = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('../../services/api', () => ({ api: { get: vi.fn(() => new Promise(() => undefined)), post: vi.fn(), patch: vi.fn() } }));

const page = (path: string, client = new QueryClient()) => renderToStaticMarkup(
  <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes><Route path="/accounting/*" element={<AccountingPage />} /></Routes></MemoryRouter></QueryClientProvider>,
);
const render = (view = 'reconciliation') => page(`/accounting/${view}`);

describe('accounting screens', () => {
  it('shows the accounting nav item to admins only', () => {
    const item = NAVIGATION.flatMap(section => section.items).find(entry => entry.key === 'accounting');
    expect(item?.path).toBe('/accounting');
    expect(isItemVisible(item!, 'ADMIN')).toBe(true);
    expect(isItemVisible(item!, 'EMPLOYEE')).toBe(false);
    expect(isItemVisible(item!, 'ACCOUNTANT')).toBe(false);
  });

  it('refuses non-admins without loading any books', () => {
    for (const role of ['EMPLOYEE', 'ACCOUNTANT']) {
      auth.role = role;
      const html = render();
      expect(html).toContain('Only an admin can open the accounting books');
      expect(html).not.toContain('Reconciliation / المطابقة');
    }
    auth.role = 'ADMIN';
  });

  it('renders every section in English and Arabic with a print control', () => {
    const tabs = ['Reconciliation', 'المطابقة', 'Journal', 'اليومية', 'Ledger', 'الأستاذ', 'Trial balance', 'ميزان المراجعة', 'Profit &amp; loss', 'الأرباح والخسائر',
      'Balance sheet', 'الميزانية', 'Statements', 'كشوف الحساب', 'Manual journal', 'قيد يدوي', 'Months', 'الأشهر', 'Setup &amp; completeness', 'الإعداد والاكتمال'];
    const html = render();
    for (const label of tabs) expect(html).toContain(label);
    for (const view of ['reconciliation', 'journal', 'ledger', 'trial-balance', 'profit-and-loss', 'balance-sheet', 'statements', 'setup']) {
      expect(render(view), view).toContain('Print / طباعة');
    }
    expect(render('months')).toContain('Months / الأشهر');
    expect(render('manual')).toContain('Manual journal / قيد يدوي');
  });

  it('names sources in English and Arabic instead of raw codes', () => {
    expect(sourceName('DEBT')).toBe('Customer debt / دين زبون');
    expect(sourceName('TREASURY_VOUCHER')).toBe('Treasury voucher / سند خزينة');
    expect(sourceName('SOMETHING_NEW')).toBe('SOMETHING_NEW');
    expect(friendlyText('DEBT / حركة محاسبية')).toBe('Customer debt / دين زبون');
    expect(friendlyText('SALE / حركة محاسبية (rebuilt / أعيد بناؤه)')).toBe('Sale / بيع (rebuilt / أعيد بناؤه)');
    expect(friendlyText('Cash sale for Ali')).toBe('Cash sale for Ali');
  });

  it('prints the report title once: the stamp does not repeat it', () => {
    const html = renderToStaticMarkup(<PrintHeading title="Trial balance / ميزان المراجعة" range="2026-12" />);
    expect(html).not.toContain('>Trial balance / ميزان المراجعة<');
    expect(html).toContain('2026-12');
  });
});
