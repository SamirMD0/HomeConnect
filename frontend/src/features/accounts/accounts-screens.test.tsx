// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { http, auth } = vi.hoisted(() => ({
  http: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  auth: { user: null as Record<string, unknown> | null, login: vi.fn(), updateUser: vi.fn() },
}));
vi.mock('../../services/api', () => ({ api: http }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));

import { findActiveItem, isItemVisible, NAVIGATION } from '../../layouts/navigation';
import { Login } from '../../pages/Login';
import { AccountsPanel } from './AccountsPanel';
import { ChooseSuperAdmin } from './ChooseSuperAdmin';

const me = { id: 'me', username: 'owner', fullName: 'Owner', role: 'ADMIN', isSuperAdmin: true };
const account = (over: object) => ({
  role: 'EMPLOYEE',
  isActive: true,
  isSuperAdmin: false,
  status: 'ACTIVE',
  codeState: 'NONE',
  branches: [],
  ...over,
});
const owner = account({ ...me });
const sara = account({
  id: 's',
  username: 'sara',
  fullName: 'Sara',
  status: 'WAITING',
  codeState: 'CANCELLED',
  branches: [{ id: 'main', name: 'Main shop' }],
});
const data = (value: unknown) => Promise.resolve({ data: { success: true, data: value } });
const issued = {
  user: account({ id: 'n', username: 'nour', fullName: 'Nour' }),
  code: 'ABCD-EFGH',
  expiresAt: '2026-12-29T12:00:00.000Z',
};

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
const writeText = vi.fn().mockResolvedValue(undefined);

async function show(node: React.ReactNode) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>
    );
  });
  await settle();
}
const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 20));
  });
const button = (label: string, within: ParentNode = document.body) =>
  Array.from(within.querySelectorAll('button')).find((b) => b.textContent === label)!;
const click = async (element: HTMLElement) => {
  await act(async () => element.click());
  await settle();
};
/** React reads typed text through the native setter, not the property. */
const type = async (label: string, value: string) => {
  const found = Array.from(document.querySelectorAll('label')).find(
    (l) => l.textContent?.replace('*', '') === label
  )!;
  const input = document.getElementById(found.htmlFor) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const text = () => document.body.textContent ?? '';

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  vi.clearAllMocks();
  auth.user = { ...me };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

describe('login with a code', () => {
  const signedOut = (needsSetup: boolean) =>
    http.get.mockImplementation(() => data({ needsSetup }));

  it('offers account setup only while no admin exists', async () => {
    signedOut(false);
    await show(<Login />);
    expect(text()).not.toContain('Create the first account');
    signedOut(true);
    await act(async () => root.unmount());
    root = createRoot(host);
    await show(<Login />);
    expect(text()).toContain('Create the first account');
  });

  it('checks the two passwords, then sets one and signs in', async () => {
    signedOut(false);
    http.post.mockImplementation(() => data({ user: me, accessToken: 'token' }));
    await show(<Login />);
    await click(button('First time or forgot your password? Use a code'));
    await type('Username', ' sara ');
    await type('Code', 'abcd-efgh');
    await type('New password', 'password-1');
    await type('Confirm password', 'password-2');
    await click(button('Set password and sign in'));
    expect(text()).toContain("Passwords don't match");
    expect(http.post).not.toHaveBeenCalled();
    await type('Confirm password', 'password-1');
    await click(button('Set password and sign in'));
    expect(http.post).toHaveBeenCalledWith('/auth/activate', {
      username: 'sara',
      code: 'abcd-efgh',
      newPassword: 'password-1',
    });
    expect(auth.login).toHaveBeenCalledWith(me, 'token');
  });
});

describe('Accounts', () => {
  const lists = (accounts: unknown[]) =>
    http.get.mockImplementation((url: string) =>
      url === '/users' ? data(accounts) : data([{ id: 'main', name: 'Main shop', isActive: true }])
    );

  it('shows role, branches, status and why a new code is needed, with search', async () => {
    lists([owner, sara]);
    await show(<AccountsPanel />);
    const row = document.querySelector('[data-account="sara"]')!;
    expect(row.textContent).toContain('Main shop');
    expect(row.textContent).toContain('Waiting for first sign-in');
    expect(row.textContent).toContain('Code cancelled after wrong tries');
    await type('Search', 'own');
    expect(document.querySelector('[data-account="sara"]')).toBeNull();
  });

  it('adds with the only branch ticked, shows the code once and copies the message', async () => {
    lists([owner]);
    http.post.mockImplementation(() => data(issued));
    await show(<AccountsPanel />);
    await click(button('Add account'));
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
    await type('Name', 'Nour');
    await type('Username', 'nour');
    await click(button('Add account', document.querySelector('form')!));
    expect(http.post).toHaveBeenCalledWith('/users', {
      fullName: 'Nour',
      username: 'nour',
      role: 'EMPLOYEE',
      branchIds: ['main'],
    });
    expect(text()).toContain('ABCD-EFGH');
    expect(text()).toContain('shown only once');
    await click(button('Copy message'));
    expect(writeText).toHaveBeenCalledWith(
      'Name: Nour\nUsername: nour\nCode: ABCD-EFGH\nValid until: 29 Dec 2026\nOpen Home Connect and choose Use a code'
    );
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data)
      )
    ).not.toContain('ABCD');
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    expect(JSON.stringify([localStorage, sessionStorage])).not.toContain('ABCD');
    await click(button('Close'));
    expect(text()).not.toContain('ABCD-EFGH');
  });

  it('hides branches for an admin', async () => {
    lists([owner]);
    await show(<AccountsPanel />);
    await click(button('Add account'));
    const role = document.querySelector('select')!;
    await act(async () => {
      role.value = 'ADMIN';
      role.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    expect(text()).toContain('Admins work in every branch');
  });

  it('resets access and shows the new code', async () => {
    lists([owner, sara]);
    http.post.mockImplementation(() => data({ ...issued, user: sara }));
    await show(<AccountsPanel />);
    await click(button('Reset access', document.querySelector('[data-account="sara"]')!));
    expect(http.post).toHaveBeenCalledWith('/users/s/code');
    expect(text()).toContain('ABCD-EFGH');
  });

  it('keeps the last super admin and recommends a second', async () => {
    lists([owner, sara]);
    await show(<AccountsPanel />);
    const row = document.querySelector('[data-account="owner"]')!;
    expect(text()).toContain('There is only one super admin');
    expect(button('Remove super admin', row).disabled).toBe(true);
    expect(button('Deactivate', row)).toBeUndefined();
  });

  it('asks before naming a second super admin', async () => {
    lists([owner, account({ id: 'b', username: 'bilal', fullName: 'Bilal', role: 'ADMIN' })]);
    http.put.mockImplementation(() => data({}));
    await show(<AccountsPanel />);
    await click(button('Make super admin'));
    expect(http.put).not.toHaveBeenCalled();
    await click(button('Confirm'));
    expect(http.put).toHaveBeenCalledWith('/users/b', { isSuperAdmin: true });
  });
});

describe('choosing the first super admin', () => {
  it('preselects yourself and records the choice with one button', async () => {
    http.get.mockImplementation((url: string) =>
      url === '/auth/super-admin'
        ? data([
            { id: 'a', username: 'ali', fullName: 'Ali' },
            { id: 'me', username: 'owner', fullName: 'Owner' },
          ])
        : data({ isSuperAdmin: true })
    );
    http.post.mockImplementation(() => data({ userId: 'me' }));
    await show(<ChooseSuperAdmin />);
    const radios = document.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(Array.from(radios).map((r) => r.checked)).toEqual([false, true]);
    await click(button('Confirm super admin'));
    expect(http.post).toHaveBeenCalledWith('/auth/super-admin', { userId: 'me' });
    expect(auth.updateUser).toHaveBeenCalledWith({
      isSuperAdmin: true,
      needsSuperAdmin: undefined,
    });
  });
});

describe('navigation', () => {
  const accounts = NAVIGATION.flatMap((section) => section.items).find(
    (item) => item.key === 'settings-accounts'
  )!;

  it('shows Accounts to super admins only', () => {
    expect(isItemVisible(accounts, 'ADMIN', true)).toBe(true);
    expect(isItemVisible(accounts, 'ADMIN', false)).toBe(false);
    expect(isItemVisible(accounts, 'ADMIN')).toBe(false);
    expect(isItemVisible(accounts, 'EMPLOYEE', true)).toBe(false);
    expect(findActiveItem('/settings/accounts', 'ADMIN', true)?.key).toBe('settings-accounts');
    expect(accounts.label.ar).toBeTruthy();
  });
});
