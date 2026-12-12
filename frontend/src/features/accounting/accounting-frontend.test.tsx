import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { isItemVisible, NAVIGATION } from '../../layouts/navigation';
import { AccountingPage } from './AccountingPage';
import { ReviewActions } from './OpeningPanel';
import { friendlyText, PrintHeading, sourceName } from './ui';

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

  it('opens on setup until the opening entry is posted', () => {
    const page = (openingEntryId: string | null) => {
      const client = new QueryClient();
      client.setQueryData(['accounting', 'u1', 'settings', undefined], { openingEntryId, startDate: '2026-12-01T00:00:00.000Z', homeBranchId: null, enabledAt: null, captureLiveAt: '2026-11-30T10:00:00.000Z' });
      return renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/accounting']}><AccountingPage /></MemoryRouter></QueryClientProvider>);
    };
    expect(page(null)).toContain('Books setup / إعداد الدفاتر');
    expect(page('opening-1')).not.toContain('Books setup / إعداد الدفاتر');
  });
});
