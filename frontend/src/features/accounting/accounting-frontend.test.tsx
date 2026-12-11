import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { isItemVisible, NAVIGATION } from '../../layouts/navigation';
import { AccountingPage } from './AccountingPage';
import { ReviewActions } from './OpeningPanel';

const auth = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));
vi.mock('../../services/api', () => ({ api: { get: vi.fn(() => new Promise(() => undefined)), post: vi.fn(), patch: vi.fn() } }));

const render = (view = 'reconciliation') => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[`/accounting?view=${view}`]}><AccountingPage /></MemoryRouter></QueryClientProvider>,
);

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

  it('offers an admin both answers to an event that needs review', () => {
    const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><ReviewActions eventId="e1" positionChanged /></QueryClientProvider>);
    expect(html).toContain('Rebuild and post / إعادة البناء والترحيل');
    expect(html).toContain('Accept as no ledger effect / قبول بلا أثر محاسبي');
  });
});
