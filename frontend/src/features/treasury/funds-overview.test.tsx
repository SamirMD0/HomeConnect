// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashBox, UnclosedDay } from './types';

const { mutateAsync, preview } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  preview: {
    data: undefined as unknown,
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
}));
vi.mock('./hooks', async (original) => ({
  ...(await original<typeof import('./hooks')>()),
  useTreasuryMutation: () => ({ mutateAsync, isPending: false }),
  useTreasuryQuery: (path: string) =>
    path.endsWith('close-preview')
      ? preview
      : { data: [], isPending: false, isError: false, isFetching: false, refetch: vi.fn() },
}));
vi.mock('../updates/UpdateBusyContext', () => ({ useBusyLock: () => {} }));

import {
  addMoney,
  branchesOf,
  FundsTiles,
  groupOf,
  groupTotals,
  groupUnclosed,
  UnclosedDaysPanel,
} from './FundsOverview';
import { MoneyDialog } from './TreasuryDialogs';
import { BoxCards } from './TreasuryViews';

const box = (overrides: Partial<CashBox>): CashBox => ({
  id: 'b',
  name: 'Cash USD',
  kind: 'BRANCH_CASH',
  currency: 'USD',
  branchId: 'barja',
  ownerUserId: null,
  isActive: true,
  allowNegative: false,
  openedAt: '2026-12-01',
  closedThrough: null,
  version: 3,
  balance: '100.00',
  reservedAmount: '0.00',
  spendableBalance: '100.00',
  notCountedYet: false,
  branch: { id: 'barja', name: 'Barja', code: 'B' },
  ownerUser: null,
  keepers: [],
  ...overrides,
});
const boxes = [
  box({ id: 'cash-usd', balance: '100.00' }),
  box({
    id: 'custody',
    kind: 'CUSTODY',
    name: 'Rami · USD',
    ownerUserId: 'rami',
    balance: '150.50',
  }),
  box({ id: 'cash-lbp', name: 'Cash LBP', currency: 'LBP', balance: '4500000.00' }),
  box({ id: 'wallet', kind: 'CHEQUE_WALLET', name: 'Cheque wallet USD', balance: '300.00' }),
  box({ id: 'bank', kind: 'BANK', name: 'Bank USD', balance: '-20.00' }),
  box({ id: 'closed', kind: 'BANK', name: 'Old bank', balance: '999.00', isActive: false }),
  box({ id: 'jadra', branchId: 'jadra', branch: { id: 'jadra', name: 'Jadra', code: 'J' } }),
];

let host: HTMLDivElement;
let root: Root;
const render = async (node: React.ReactNode) => {
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>
    );
  });
};
const text = () => document.body.textContent ?? '';
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  mutateAsync.mockReset();
  preview.data = undefined;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

describe('Funds page: branch, then Cash / Wallet / Bank (2.10.2)', () => {
  it('groups custody with cash, adds exactly, and lists the branches', () => {
    expect(boxes.map(groupOf)).toEqual(['cash', 'cash', 'cash', 'wallet', 'bank', 'bank', 'cash']);
    expect(addMoney(['0.10', '0.20', '-1.05', '4500000'])).toBe('4499999.25');
    expect(
      groupTotals(boxes.filter((b) => b.branchId === 'barja' && groupOf(b) === 'cash'))
    ).toEqual({ USD: '250.50', LBP: '4500000.00' });
    // An inactive box is listed but not counted.
    expect(groupTotals(boxes.filter((b) => groupOf(b) === 'bank'))).toEqual({ USD: '-20.00' });
    expect(branchesOf(boxes)).toEqual([
      { id: 'barja', name: 'Barja' },
      { id: 'jadra', name: 'Jadra' },
    ]);
  });

  it('shows one tile per group with its balances and opens the group on tap', async () => {
    const onOpen = vi.fn();
    await render(
      <FundsTiles boxes={boxes.filter((b) => b.branchId === 'barja')} onOpen={onOpen} />
    );
    const cash = document.querySelector('[data-testid="funds-tile-cash"]')!;
    expect(cash.textContent).toContain('250.50');
    expect(cash.textContent).toContain('4,500,000');
    expect(cash.textContent).toContain('3 boxes');
    expect(document.querySelector('[data-testid="funds-tile-wallet"]')!.textContent).toContain(
      '300.00'
    );
    await act(async () =>
      (document.querySelector('[data-testid="funds-tile-bank"]') as HTMLButtonElement).click()
    );
    expect(onOpen).toHaveBeenCalledWith('bank');
  });
});

describe('unclosed past days (2.10.2)', () => {
  const day = (overrides: Partial<UnclosedDay>): UnclosedDay => ({
    boxId: 'cash-usd',
    boxName: 'Cash USD',
    businessDate: '2026-12-15',
    boxKind: 'BRANCH_CASH',
    currency: 'USD',
    branchId: 'barja',
    branchName: 'Barja',
    ownerName: null,
    openingBalance: '0.00',
    moneyIn: '120.00',
    moneyOut: '20.00',
    expectedBalance: '100.00',
    movements: 3,
    closableNow: true,
    ...overrides,
  });
  const rows = [
    day({ businessDate: '2026-12-16', closableNow: false, expectedBalance: '130.00' }),
    day({}),
    day({ boxId: 'custody', boxName: 'Rami · USD', ownerName: 'Rami', businessDate: '2026-12-17' }),
  ];

  const uncounted = [{ boxId: 'bank', boxName: 'Bank USD', branchName: 'Jadra', ownerName: null }];
  const click = async (label: string, index = 0) => {
    const found = [...document.querySelectorAll('button')].filter((b) =>
      b.textContent?.includes(label)
    );
    await act(async () => found[index]!.click());
  };
  const has = (label: string) =>
    [...document.querySelectorAll('button')].some((b) => b.textContent?.includes(label));

  it('is one short line until it is clicked, then one row per box, then the days of a box', async () => {
    expect(groupUnclosed(rows).map((g) => [g.boxName, g.days.map((d) => d.businessDate)])).toEqual([
      ['Cash USD', ['2026-12-15', '2026-12-16']],
      ['Rami · USD', ['2026-12-17']],
    ]);
    const onClose = vi.fn(),
      onCloseAll = vi.fn(),
      onCount = vi.fn();
    await render(
      <UnclosedDaysPanel
        rows={rows}
        uncounted={uncounted}
        canWrite
        onClose={onClose}
        onCloseAll={onCloseAll}
        onCount={onCount}
      />
    );
    expect(text()).toBe('3 past days not closed in 2 boxes · 1 box to count');
    const line = document.querySelector('[data-testid="unclosed-line"]')!;
    expect(line.getAttribute('aria-expanded')).toBe('false');

    await click('3 past days');
    expect(line.getAttribute('aria-expanded')).toBe('true');
    expect(text()).toContain('2 days · oldest');
    expect(text()).toContain('1 day · oldest');
    expect(has('Close this day')).toBe(false);
    await click('Close all');
    expect(onCloseAll).toHaveBeenCalledWith('cash-usd', '2026-12-16', 2);
    await click('Count this box first');
    expect(onCount).toHaveBeenCalledWith('bank');

    await click('Cash USD');
    expect(text()).toContain('Should hold');
    expect(text()).toContain('Close the earlier day first');
    await click('Close this day');
    expect(onClose).toHaveBeenCalledWith(
      expect.objectContaining({ boxId: 'cash-usd', businessDate: '2026-12-15' })
    );

    await click('3 past days');
    expect(text()).toBe('3 past days not closed in 2 boxes · 1 box to count');
  });

  it('says one day in one box, names the days below zero it covers, and shows nothing when all is closed', async () => {
    const props = { canWrite: true, onClose: vi.fn(), onCloseAll: vi.fn(), onCount: vi.fn() };
    await render(<UnclosedDaysPanel rows={[day({ belowZeroDays: ['2026-12-14'] })]} {...props} />);
    expect(text()).toBe('1 past day not closed in 1 box');
    await click('1 past day');
    await click('Cash USD');
    expect(text()).toContain('(below zero)');
    await render(<UnclosedDaysPanel rows={[]} uncounted={[]} {...props} />);
    expect(text()).toBe('');
  });

  it('All branches is read only: no close or count buttons', async () => {
    await render(
      <UnclosedDaysPanel
        rows={rows}
        uncounted={uncounted}
        canWrite={false}
        onClose={vi.fn()}
        onCloseAll={vi.fn()}
        onCount={vi.fn()}
      />
    );
    await click('3 past days');
    await click('Cash USD');
    expect(text()).toContain('Choose one branch');
    expect(text()).toContain('Count this box first');
    for (const label of ['Close all', 'Close this day', 'Count this box first'])
      expect(has(label)).toBe(false);
  });

  it('a box never counted offers its count instead of Close day', async () => {
    const onAction = vi.fn();
    const card = (b: CashBox) => (
      <BoxCards boxes={[b]} admin canWrite onAction={onAction} onStatement={vi.fn()} />
    );
    await render(card(box({ openedAt: null, notCountedYet: true })));
    expect(text()).toContain('Count this box first');
    expect(has('Close day')).toBe(false);
    await click('Open box');
    expect(onAction).toHaveBeenCalledWith('open', expect.objectContaining({ id: 'b' }));
    await render(card(box({ kind: 'CUSTODY', openedAt: null, balance: '5.00' })));
    expect(has('Close day')).toBe(true);
  });

  it('the close dialog does not send a count for a day below zero', async () => {
    preview.data = {
      box: { ...boxes[0], version: 7 },
      openingBalance: '0.00',
      dayMovement: '-50.00',
      expectedBalance: '-50.00',
      reservedAmount: '0.00',
    };
    await render(
      <MoneyDialog
        target={{ action: 'close', box: boxes[0], businessDate: '2026-12-15' }}
        onClose={vi.fn()}
      />
    );
    await act(async () => (document.querySelector('form') as HTMLFormElement).requestSubmit());
    expect(text()).toContain('The box was below zero that day');
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('the close dialog starts at the expected cash and never asks for a reason, even for a difference', async () => {
    preview.data = {
      box: { ...boxes[0], version: 7 },
      openingBalance: '0.00',
      dayMovement: '100.00',
      expectedBalance: '100.00',
      reservedAmount: '0.00',
    };
    mutateAsync.mockResolvedValue({});
    const onClose = vi.fn();
    await render(
      <MoneyDialog
        target={{ action: 'close', box: boxes[0], businessDate: '2026-12-15' }}
        onClose={onClose}
      />
    );
    const input = document.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
    expect(input.value).toBe('100.00');
    expect(document.querySelector('textarea')).toBeNull();
    expect(text()).toContain('Should be in the box');
    // Count less than expected and close: no reason, the count goes to the PC as typed.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, '90.00');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(text()).toContain('recorded as a shortage');
    await act(async () => (document.querySelector('form') as HTMLFormElement).requestSubmit());
    expect(mutateAsync).toHaveBeenCalledWith({
      path: 'boxes/cash-usd/close',
      body: { businessDate: '2026-12-15', countedBalance: '90.00', expectedVersion: 7 },
    });
    expect(onClose).toHaveBeenCalled();
  });
});
