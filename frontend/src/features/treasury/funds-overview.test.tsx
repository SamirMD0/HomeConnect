// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashBox, UnclosedDay } from './types';

const { mutateAsync, preview } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  preview: { data: undefined as unknown, isPending: false, isError: false, isFetching: false, refetch: vi.fn() },
}));
vi.mock('./hooks', async (original) => ({
  ...(await original<typeof import('./hooks')>()),
  useTreasuryMutation: () => ({ mutateAsync, isPending: false }),
  useTreasuryQuery: (path: string) =>
    path.endsWith('close-preview') ? preview : { data: [], isPending: false, isError: false, isFetching: false, refetch: vi.fn() },
}));
vi.mock('../updates/UpdateBusyContext', () => ({ useBusyLock: () => {} }));

import { addMoney, branchesOf, FundsTiles, groupOf, groupTotals, groupUnclosed, UnclosedDaysPanel } from './FundsOverview';
import { MoneyDialog } from './TreasuryDialogs';

const box = (overrides: Partial<CashBox>): CashBox => ({
  id: 'b', name: 'Cash USD', kind: 'BRANCH_CASH', currency: 'USD', branchId: 'barja', ownerUserId: null, isActive: true,
  allowNegative: false, openedAt: '2026-12-01', closedThrough: null, version: 3, balance: '100.00', reservedAmount: '0.00',
  spendableBalance: '100.00', notCountedYet: false, branch: { id: 'barja', name: 'Barja', code: 'B' }, ownerUser: null, keepers: [],
  ...overrides,
});
const boxes = [
  box({ id: 'cash-usd', balance: '100.00' }),
  box({ id: 'custody', kind: 'CUSTODY', name: 'Rami · USD', ownerUserId: 'rami', balance: '150.50' }),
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
    root.render(<MemoryRouter>{node}</MemoryRouter>);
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
    expect(groupTotals(boxes.filter((b) => b.branchId === 'barja' && groupOf(b) === 'cash'))).toEqual({ USD: '250.50', LBP: '4500000.00' });
    // An inactive box is listed but not counted.
    expect(groupTotals(boxes.filter((b) => groupOf(b) === 'bank'))).toEqual({ USD: '-20.00' });
    expect(branchesOf(boxes)).toEqual([{ id: 'barja', name: 'Barja' }, { id: 'jadra', name: 'Jadra' }]);
  });

  it('shows one tile per group with its balances and opens the group on tap', async () => {
    const onOpen = vi.fn();
    await render(<FundsTiles boxes={boxes.filter((b) => b.branchId === 'barja')} onOpen={onOpen} />);
    const cash = document.querySelector('[data-testid="funds-tile-cash"]')!;
    expect(cash.textContent).toContain('250.50');
    expect(cash.textContent).toContain('4,500,000');
    expect(cash.textContent).toContain('3 boxes');
    expect(document.querySelector('[data-testid="funds-tile-wallet"]')!.textContent).toContain('300.00');
    await act(async () => (document.querySelector('[data-testid="funds-tile-bank"]') as HTMLButtonElement).click());
    expect(onOpen).toHaveBeenCalledWith('bank');
  });
});

describe('unclosed past days (2.10.2)', () => {
  const day = (overrides: Partial<UnclosedDay>): UnclosedDay => ({
    boxId: 'cash-usd', boxName: 'Cash USD', businessDate: '2026-12-15', boxKind: 'BRANCH_CASH', currency: 'USD', branchId: 'barja',
    branchName: 'Barja', ownerName: null, openingBalance: '0.00', moneyIn: '120.00', moneyOut: '20.00', expectedBalance: '100.00',
    movements: 3, closableNow: true, ...overrides,
  });
  const rows = [
    day({ businessDate: '2026-12-16', closableNow: false, expectedBalance: '130.00' }),
    day({}),
    day({ boxId: 'custody', boxName: 'Rami · USD', ownerName: 'Rami', businessDate: '2026-12-17' }),
  ];

  it('groups days per box, oldest first, says why they matter and offers one action each', async () => {
    expect(groupUnclosed(rows).map((g) => [g.boxName, g.days.map((d) => d.businessDate)])).toEqual([
      ['Cash USD', ['2026-12-15', '2026-12-16']],
      ['Rami · USD', ['2026-12-17']],
    ]);
    const onClose = vi.fn(), onCloseAll = vi.fn();
    await render(<UnclosedDaysPanel rows={rows} canWrite onClose={onClose} onCloseAll={onCloseAll} />);
    expect(text()).toContain('3 past days are not closed');
    expect(text()).toContain('nobody counted them');
    expect(text()).toContain('held by Rami');
    expect(text()).toContain('Close the earlier day first');
    const buttons = [...document.querySelectorAll('button')];
    const closeButtons = buttons.filter((b) => b.textContent?.startsWith('Close this day'));
    expect(closeButtons).toHaveLength(2);
    await act(async () => closeButtons[0].click());
    expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ boxId: 'cash-usd', businessDate: '2026-12-15' }));
    await act(async () => buttons.find((b) => b.textContent?.startsWith('Close all 2 days'))!.click());
    expect(onCloseAll).toHaveBeenCalledWith('cash-usd', '2026-12-16', 2);
  });

  it('All branches is read only: no close buttons', async () => {
    await render(<UnclosedDaysPanel rows={rows} canWrite={false} onClose={vi.fn()} onCloseAll={vi.fn()} />);
    expect(text()).toContain('Choose one branch');
    expect([...document.querySelectorAll('button')].some((b) => b.textContent?.startsWith('Close'))).toBe(false);
  });

  it('the close dialog starts at the expected cash and never asks for a reason, even for a difference', async () => {
    preview.data = { box: { ...boxes[0], version: 7 }, openingBalance: '0.00', dayMovement: '100.00', expectedBalance: '100.00', reservedAmount: '0.00' };
    mutateAsync.mockResolvedValue({});
    const onClose = vi.fn();
    await render(<MoneyDialog target={{ action: 'close', box: boxes[0], businessDate: '2026-12-15' }} onClose={onClose} />);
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
