// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardLayout } from './DashboardLayout';
import { readPreferences } from './ShellMenus';
import { setLeaveGuard } from '../lib/leave-guard';
import { findActiveItem } from './navigation';

const user = vi.hoisted(() => ({ id: 'one', role: 'EMPLOYEE', fullName: 'Shop Staff' }));
const logout = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user, logout }) }));
vi.mock('../features/branches/scope/BranchScopeProvider', () => ({
  BranchScopeProvider: ({ children }: { children: React.ReactNode }) => children,
  useBranchScope: () => ({ ready: true }),
}));
vi.mock('../features/branches/scope/BranchSelector', () => ({ BranchSelector: () => null }));
vi.mock('../features/system/components/LocalStatusIndicator', () => ({ LocalStatusIndicator: () => null }));
vi.mock('../features/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('../features/updates/UpdateChip', () => ({ UpdateChip: () => null }));
vi.mock('../features/treasury/hooks', () => ({ useTreasuryBadge: () => 0 }));
vi.mock('../features/suppliers/hooks/useUnlinkedBillsCount', () => ({ useUnlinkedBillsCount: () => 0 }));
vi.mock('../features/sales-orders/hooks/useReturnsWaitingCount', () => ({ useReturnsWaitingCount: () => 0 }));
vi.mock('../features/print-jobs/usePrintJobs', () => ({ usePrintJobsWaitingCount: () => 0 }));

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;

function mount() {
  vi.stubGlobal('__APP_VERSION__', 'test');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerWidth', 1440);
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<MemoryRouter initialEntries={['/products']}><DashboardLayout /></MemoryRouter>));
}

function click(label: string) {
  const button = Array.from(host.querySelectorAll('button')).find(
    el => el.getAttribute('aria-label') === label || el.textContent === label
  );
  expect(button, label).toBeDefined();
  act(() => button!.click());
}

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Desktop shell', () => {
  it.each(['EMPLOYEE', 'ADMIN', 'ACCOUNTANT'])('only discloses locked entries for %s', role => {
    user.role = role;
    mount();
    const links = host.querySelectorAll('nav a').length;
    click('Applications, locked');
    click('Calls, locked');
    const disabled = Array.from(host.querySelectorAll('nav button:disabled'), el => el.textContent);
    expect(disabled).toEqual(['Chat', 'Voice Call', 'Video Call', 'Calendar', 'Email', 'File Manager', 'Notes', 'To Do', 'Workflow & Approvals']);
    expect(host.querySelectorAll('nav a')).toHaveLength(links);
    expect(host.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe('/products');
    expect(findActiveItem('/applications/calls/voice', 'ADMIN')).toBeUndefined();
    click('Calls, locked');
    expect(host.textContent).not.toContain('Voice Call');
  });

  it('keeps hidden navigation recoverable and preferences scoped to the account', () => {
    localStorage.setItem('homeconnect.shell.two', '{"mode":"mini","rtl":true}');
    mount();
    click('Layouts');
    click('Hidden');
    expect(host.querySelector('aside')).toBeNull();
    expect(readPreferences('homeconnect.shell.one').mode).toBe('hidden');
    click('Show navigation');
    click('Arabic layout / التخطيط العربي');
    expect(host.firstElementChild?.getAttribute('dir')).toBe('rtl');
    expect(readPreferences('homeconnect.shell.one')).toEqual({ mode: 'standard', rtl: true });
    expect(readPreferences('homeconnect.shell.two')).toEqual({ mode: 'mini', rtl: true });
  });

  it('keeps a place in the top bar for the manual Lock button without a dead control', () => {
    mount();
    const slot = host.querySelector('header [data-slot="lock"]');
    expect(slot).not.toBeNull();
    expect(slot!.getAttribute('aria-hidden')).toBe('true');
    expect(slot!.querySelector('button, a')).toBeNull();
  });

  it('opens full-width navigation as a temporary drawer', () => {
    localStorage.setItem('homeconnect.shell.one', '{"mode":"full","rtl":false}');
    mount();
    click('Show navigation');
    expect(host.querySelector('nav')).not.toBeNull();
    click('Collapse navigation');
    expect(host.querySelector('aside')).toBeNull();
    expect(readPreferences('homeconnect.shell.one').mode).toBe('full');
  });

  it('asks the page with unsaved work before signing out', async () => {
    let leave: (() => void) | undefined;
    const clear = setLeaveGuard((next) => { leave = next; });
    mount();
    click('Sign out');
    expect(logout).not.toHaveBeenCalled();
    await act(async () => leave!());
    expect(logout).toHaveBeenCalledTimes(1);
    clear();
    await act(async () => click('Sign out'));
    expect(logout).toHaveBeenCalledTimes(2);
  });
});
