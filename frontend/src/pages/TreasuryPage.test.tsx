// @vitest-environment jsdom
import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Badges, CashBox, Shortage, Voucher } from '../features/treasury/types';

const { get, write, auth } = vi.hoisted(() => ({
  get: vi.fn(),
  write: vi.fn(),
  auth: { user: { id: 'admin', role: 'ADMIN', fullName: 'Owner' } },
}));
vi.mock('../features/treasury/api', () => ({ treasuryGet: get, treasuryWrite: write }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../features/updates/UpdateBusyContext', () => ({ useBusyLock: () => {} }));

import { BranchScopeContext } from '../features/branches/scope/BranchScopeProvider';
import { BoxSettingsDialog, MoneyDialog } from '../features/treasury/TreasuryDialogs';
import { TreasuryPage } from './TreasuryPage';
import { TreasuryVoucherPage } from './TreasuryVoucherPage';

const branch = (id: string, name: string) => ({ id, name, code: name[0]!, isActive: true });
const box = (overrides: Partial<CashBox>): CashBox => ({
  id: 'cash-usd',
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
  branch: branch('barja', 'Barja'),
  ownerUser: null,
  keepers: [],
  ...overrides,
});
const boxes = [
  box({}),
  box({
    id: 'custody',
    kind: 'CUSTODY',
    name: 'Owner · USD',
    ownerUserId: 'admin',
    balance: '50.00',
    reservedAmount: '20.00',
    spendableBalance: '30.00',
  }),
  box({
    id: 'cash-lbp',
    name: 'Cash LBP',
    currency: 'LBP',
    balance: '4500000.00',
    spendableBalance: '4500000.00',
  }),
];
const badges: Badges = {
  total: 3,
  pendingHandovers: 1,
  unclosedDays: 2,
  unclosed: [
    {
      boxId: 'cash-usd',
      boxName: 'Cash USD',
      businessDate: '2026-12-15',
      currency: 'USD',
      branchName: 'Barja',
      closableNow: true,
    },
    {
      boxId: 'cash-usd',
      boxName: 'Cash USD',
      businessDate: '2026-12-16',
      currency: 'USD',
      branchName: 'Barja',
    },
  ],
};
const shortage: Shortage = {
  id: 's1',
  user: { fullName: 'Rami' },
  branch: { name: 'Barja' },
  currency: 'USD',
  amount: '10.00',
  source: 'DAILY_CLOSE',
  reason: 'Counted less',
  settledAt: null,
  settledVoucherId: null,
  createdAt: '2026-12-20T22:30:00.000Z',
};
const statement = {
  box: boxes[0],
  openingBalance: '80.00',
  closingBalance: '100.00',
  pageOpeningBalance: '80.00',
  total: 1,
  page: 1,
  pageSize: 25,
  entries: [
    {
      id: 'e1',
      businessDate: '2026-12-18',
      amount: '20.00',
      runningBalance: '100.00',
      voucher: {
        id: 'v1',
        number: 'TV-1',
        type: 'RECEIPT',
        status: 'POSTED',
        reason: 'Sale',
        createdBy: { fullName: 'Owner' },
      },
    },
  ],
};

/** A lost connection, as axios reports it. */
const lost = () => Object.assign(new Error('Network Error'), { isAxiosError: true });
let data: Record<string, unknown>;
let failing: Set<string>;
let client: QueryClient;
let root: Root;
let host: HTMLDivElement;
let address = '';

const Probe = () => {
  const location = useLocation();
  useEffect(() => {
    address = `${location.pathname}${location.search}`;
  }, [location]);
  return null;
};
const flush = async () => {
  for (let i = 0; i < 6; i += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
};
async function show(
  node: ReactNode,
  url = '/treasury',
  selection: unknown = { kind: 'branch', branchId: 'barja' }
) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <BranchScopeContext.Provider
          value={{ selection, ready: true, branches: [branch('barja', 'Barja')] } as never}
        >
          <MemoryRouter initialEntries={[url]}>
            <Probe />
            <Routes>
              <Route path="*" element={node} />
            </Routes>
          </MemoryRouter>
        </BranchScopeContext.Provider>
      </QueryClientProvider>
    );
  });
  await flush();
}
const text = () => (document.body.textContent ?? '').replaceAll('\u200E', '');
const buttons = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('button, a, [role="tab"], [role="menuitem"]')].filter(
    (b) => b.textContent?.includes(label)
  );
const click = async (label: string) => {
  const found = buttons(label)[0];
  if (!found) throw new Error(`No control "${label}"`);
  await act(async () => found.click());
  await flush();
};
const type = async (element: Element, value: string) => {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement
        : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
};
const amountInput = () => document.querySelector('input[inputmode="decimal"]')!;
const submit = async (times = 1) => {
  const form = document.querySelector('form')!;
  await act(async () => {
    for (let i = 0; i < times; i += 1) form.requestSubmit();
  });
  await flush();
};
const escape = async () => {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
};

beforeEach(() => {
  auth.user = { id: 'admin', role: 'ADMIN', fullName: 'Owner' };
  data = {
    boxes,
    badges,
    handovers: [],
    shortages: [shortage],
    'reports/closes': [],
    'keeper-candidates': [{ id: 'u2', fullName: 'Sara' }],
    destinations: [
      {
        id: 'cash-usd',
        name: 'Cash USD',
        kind: 'BRANCH_CASH',
        currency: 'USD',
        branchId: 'barja',
        ownerUserId: null,
      },
    ],
    'boxes/cash-usd/statement': statement,
  };
  failing = new Set();
  get.mockReset();
  get.mockImplementation(async (path: string) => {
    if (failing.has(path)) throw lost();
    return data[path];
  });
  write.mockReset();
  write.mockResolvedValue({});
  client = new QueryClient();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  sessionStorage.clear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('custody, balances and close counts agree per currency and branch', () => {
  it('adds each currency on its own and counts what waits on each tab', async () => {
    await show(<TreasuryPage />);
    const cash = document.querySelector('[data-testid="funds-tile-cash"]')!.textContent;
    expect(cash).toContain('150.00 USD');
    expect(cash).toContain('4,500,000 LBP');
    expect(text()).toContain('Boxes / الصناديق (2 to do)');
    expect(text()).toContain('2 past days not closed in 1 box');
    expect(text()).toContain('Handovers / التسليمات (1)');
    expect(text()).toContain('Staff shortages / عجز الموظفين (1)');
  });

  it('shows no count before it has loaded', async () => {
    get.mockImplementation(async (path: string) =>
      path === 'boxes' ? boxes : new Promise(() => {})
    );
    await show(<TreasuryPage />);
    expect(text()).not.toContain('(0)');
    expect(text()).not.toContain('not closed');
  });
});

describe('roles', () => {
  it('an admin opens on boxes with every record link and Create box', async () => {
    await show(<TreasuryPage />);
    expect(document.querySelector('[data-testid="funds-tile-cash"]')).not.toBeNull();
    for (const label of [
      'Create box',
      'Expenses',
      'Cheques',
      'Currency exchange',
      'Profit and loss',
    ])
      expect(buttons(label).length).toBeGreaterThan(0);
  });
  it.each([
    ['EMPLOYEE', false],
    ['ACCOUNTANT', true],
  ])('%s opens on My cash without admin controls', async (role, expenses) => {
    auth.user = { id: 'admin', role, fullName: 'Staff' };
    await show(<TreasuryPage />);
    expect(text()).toContain('Owner · USD');
    expect(document.querySelector('[data-testid="funds-tile-cash"]')).toBeNull();
    expect(buttons('Expenses').length > 0).toBe(expenses);
    for (const label of ['Create box', 'Cheques', 'Staff shortages', 'Adjustment', 'Settings'])
      expect(buttons(label)).toHaveLength(0);
    expect(get).not.toHaveBeenCalledWith('shortages', expect.anything());
  });
  it('All branches is read only', async () => {
    await show(<TreasuryPage />, '/treasury?tab=my-cash', { kind: 'all' });
    expect(text()).toContain('All branches is read-only');
    for (const label of ['Create box', 'Close day', 'Hand over', 'Settings'])
      expect(buttons(label)).toHaveLength(0);
  });
});

describe('waiting handovers', () => {
  it.each([true, false])(
    'offers the receiver decisions only when the server allows (%s)',
    async (canDecide) => {
      data.handovers = [
        {
          id: 'v',
          number: 'TV-7',
          status: 'PENDING',
          createdBy: { fullName: 'Employee' },
          toBox: { name: 'Branch cash' },
          amount: '100',
          currency: 'USD',
          businessDate: '2026-12-07',
          canDecide,
        } as Voucher,
      ];
      await show(<TreasuryPage />, '/treasury?tab=handovers');
      await act(async () =>
        document.querySelector<HTMLElement>('[aria-label="Actions for TV-7"]')!.click()
      );
      await flush();
      expect(buttons('Confirm received').length > 0).toBe(canDecide);
      expect(buttons('Reject').length > 0).toBe(canDecide);
      expect(buttons('Print voucher').length).toBeGreaterThan(0);
    }
  );
});

describe('links into the page', () => {
  it('opens a box from ?boxId= and keeps the statement when a refresh fails', async () => {
    await show(<TreasuryPage />, '/treasury?boxId=cash-usd');
    expect(text()).toContain('TV-1');
    failing = new Set(['boxes', 'boxes/cash-usd/statement', 'badges']);
    await act(async () => {
      await client.invalidateQueries();
    });
    await flush();
    expect(text()).toContain('TV-1');
    expect(text()).toContain('Could not refresh');
  });
  it('follows includeSettled from the address and writes it back', async () => {
    await show(<TreasuryPage />, '/treasury?tab=shortages&includeSettled=true');
    const tick = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(tick.checked).toBe(true);
    expect(get).toHaveBeenCalledWith('shortages', { includeSettled: true });
    await act(async () => tick.click());
    await flush();
    expect(address).toBe('/treasury?tab=shortages');
  });
  it('dates a shortage by the shop day, not the UTC day', async () => {
    await show(<TreasuryPage />, '/treasury?tab=shortages');
    // 22:30 UTC on the 20th is the 21st in Beirut.
    expect(text()).toContain('21/12/2026');
    expect(text()).not.toContain('20/12/2026');
  });
});

describe('statement and voucher', () => {
  it('goes back to the same group of the same branch', async () => {
    await show(<TreasuryPage />, '/treasury?tab=boxes&branch=barja&group=cash&boxId=cash-usd');
    await click('Back');
    expect(address).toBe('/treasury?tab=boxes&branch=barja&group=cash');
    expect(text()).toContain('All funds');
  });
  it('names the source and who rejected, goes back to the statement, and survives a failed refresh', async () => {
    data['vouchers/v1'] = {
      id: 'v1',
      number: 'TV-1',
      type: 'PAYMENT',
      status: 'REJECTED',
      businessDate: '2026-12-18',
      currency: 'USD',
      amount: '20.00',
      baseUsd: '20.00',
      exchangeRate: '1.000000',
      branch: { name: 'Barja', code: 'B' },
      createdBy: { fullName: 'Owner' },
      confirmedBy: null,
      rejectedBy: { fullName: 'Sara' },
      reason: null,
      rejectReason: 'Short',
      sourceType: 'EXPENSE',
      sourceId: 'x1',
      fromBox: { name: 'Cash USD' },
      toBox: null,
    };
    await show(
      <Routes>
        <Route path="/treasury" element={<TreasuryPage />} />
        <Route path="/treasury/vouchers/:voucherId/print" element={<TreasuryVoucherPage />} />
      </Routes>,
      '/treasury?boxId=cash-usd'
    );
    await click('TV-1');
    expect(text()).toContain('Rejected by');
    expect(text()).toContain('Sara');
    expect(document.querySelector('a[href="/treasury/expenses?expense=x1"]')).not.toBeNull();
    expect(document.querySelector('a[href="/treasury?boxId=cash-usd"]')).not.toBeNull();
    failing = new Set(['vouchers/v1']);
    await act(async () => {
      await client.invalidateQueries();
    });
    await flush();
    expect(text()).toContain('Sara');
    expect(text()).toContain('Could not refresh');
  });
});

describe('money dialogs', () => {
  it('shows no limit for a bank that may overdraw', async () => {
    const bank = box({ id: 'bank', kind: 'BANK', allowNegative: true, spendableBalance: '-10.00' });
    await show(<MoneyDialog target={{ action: 'transfer', box: bank }} onClose={() => {}} />);
    expect(text()).not.toContain('Can leave this box now');
  });

  const handover = () => (
    <MoneyDialog target={{ action: 'handover', box: boxes[1]! }} onClose={() => {}} />
  );
  const fill = async (amount: string) => {
    await type(amountInput(), amount);
    await type(document.querySelector('select')!, 'cash-usd');
  };

  it('asks before Escape throws away a typed amount', async () => {
    const onClose = vi.fn();
    await show(<MoneyDialog target={{ action: 'adjust', box: boxes[0]! }} onClose={onClose} />);
    await type(amountInput(), '5');
    await escape();
    expect(onClose).not.toHaveBeenCalled();
    expect(text()).toContain('Discard what you entered?');
  });

  it('names the box, its branch and currency', async () => {
    await show(handover());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Owner · USD · Barja · USD'
    );
  });

  it('sends one handover for a double submit and keeps the key on retry', async () => {
    write.mockRejectedValueOnce(lost());
    await show(handover());
    await fill('10');
    await submit(2);
    expect(write).toHaveBeenCalledTimes(1);
    expect(text()).toContain('may have been saved');
    await submit();
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]![1]).toEqual(write.mock.calls[0]![1]);
  });

  it('stops more than is free to hand over, and a date the box has closed', async () => {
    await show(handover());
    await fill('40');
    await submit();
    expect(text()).toContain('30.00 USD can leave this box');
    await show(
      <MoneyDialog
        key="closed"
        target={{ action: 'adjust', box: { ...boxes[0]!, closedThrough: '2099-01-01' } }}
        onClose={() => {}}
      />
    );
    await type(amountInput(), '5');
    await submit();
    expect(text()).toContain('closed up to');
    expect(write).not.toHaveBeenCalled();
  });

  it('keeps the server’s own refusal', async () => {
    write.mockRejectedValue(
      Object.assign(new Error('403'), {
        isAxiosError: true,
        response: {
          status: 403,
          data: { error: { message: 'Only the custody owner may hand over their cash' } },
        },
      })
    );
    await show(handover());
    await fill('10');
    await submit();
    expect(text()).toContain('Only the custody owner may hand over their cash');
  });

  it('keeps a typed box name when a keeper is added', async () => {
    const onClose = vi.fn();
    await show(<BoxSettingsDialog box={boxes[0]} onClose={onClose} />);
    await type(document.querySelector('input[maxlength="160"]')!, 'Front drawer');
    await type(document.querySelector('select')!, 'u2');
    await click('Add keeper');
    expect(write).toHaveBeenCalledWith('boxes/cash-usd/keepers', { userId: 'u2' }, 'post');
    expect(onClose).not.toHaveBeenCalled();
  });
});

/** Stage A: the server gets exactly what the old screens sent. */
describe('request bodies', () => {
  const date = '2026-12-18';
  const day = async () => type(document.querySelector('input[type="date"]')!, date);
  const uuid = expect.any(String);
  const voucher = { id: 'v9', number: 'TV-9', amount: '10.00', currency: 'USD' } as Voucher;
  const run = async (node: ReactNode, fill: () => Promise<void>) => {
    await show(node);
    await fill();
    await submit();
    return write.mock.calls[0]!.slice(0, 2);
  };
  const dialog = (target: Parameters<typeof MoneyDialog>[0]['target']) => (
    <MoneyDialog target={target} onClose={() => {}} />
  );
  const reason = async () => type(document.querySelector('textarea')!, 'why');

  it('confirm', async () => {
    expect(await run(dialog({ action: 'confirm', voucher }), async () => {})).toEqual([
      'handovers/v9/confirm',
      {},
    ]);
  });
  it('reject', async () => {
    expect(await run(dialog({ action: 'reject', voucher }), reason)).toEqual([
      'handovers/v9/reject',
      { reason: 'why' },
    ]);
  });
  it('handover', async () => {
    expect(
      await run(dialog({ action: 'handover', box: boxes[1]! }), async () => {
        await day();
        await type(amountInput(), '5');
        await type(document.querySelector('select')!, 'cash-usd');
        await reason();
      })
    ).toEqual([
      'handovers',
      {
        fromBoxId: 'custody',
        toBoxId: 'cash-usd',
        amount: '5',
        businessDate: date,
        requestId: uuid,
        reason: 'why',
      },
    ]);
  });
  it('transfer', async () => {
    data.destinations = [
      {
        id: 'cash-2',
        name: 'Bank',
        kind: 'BANK',
        currency: 'USD',
        branchId: 'barja',
        ownerUserId: null,
      },
    ];
    expect(
      await run(dialog({ action: 'transfer', box: boxes[0]! }), async () => {
        await day();
        await type(amountInput(), '5');
        await type(document.querySelector('select')!, 'cash-2');
      })
    ).toEqual([
      'transfers',
      {
        fromBoxId: 'cash-usd',
        toBoxId: 'cash-2',
        amount: '5',
        businessDate: date,
        requestId: uuid,
      },
    ]);
  });
  it('adjustment', async () => {
    expect(
      await run(dialog({ action: 'adjust', box: boxes[0]! }), async () => {
        await day();
        await type(amountInput(), '-5');
        await reason();
      })
    ).toEqual([
      'boxes/cash-usd/adjustments',
      { businessDate: date, reason: 'why', amount: '-5', requestId: uuid },
    ]);
  });
  it('opening count', async () => {
    expect(
      await run(dialog({ action: 'open', box: boxes[0]! }), async () => {
        await day();
        await type(amountInput(), '100');
      })
    ).toEqual([
      'boxes/cash-usd/open',
      { businessDate: date, countedBalance: '100', expectedVersion: 3 },
    ]);
  });
  it('settlement', async () => {
    expect(await run(dialog({ action: 'settle', shortage }), day)).toEqual([
      'shortages/s1/settle',
      { businessDate: date, method: 'CASH' },
    ]);
  });
  it('write off', async () => {
    expect(
      await run(dialog({ action: 'write-off', shortage }), async () => {
        await type(document.querySelector('input[type="date"]')!, '2026-12-22');
        await reason();
      })
    ).toEqual(['shortages/s1/write-off', { businessDate: '2026-12-22', reason: 'why' }]);
  });
  it('box settings and a new box', async () => {
    await show(<BoxSettingsDialog box={boxes[0]} onClose={() => {}} />);
    await submit();
    expect(write).toHaveBeenLastCalledWith(
      'boxes/cash-usd',
      { name: 'Cash USD', isActive: true },
      'patch'
    );
    await show(<BoxSettingsDialog key="new" onClose={() => {}} />);
    await type(document.querySelector('input[maxlength="160"]')!, 'New box');
    await submit();
    expect(write).toHaveBeenLastCalledWith(
      'boxes',
      { name: 'New box', kind: 'BRANCH_CASH', currency: 'USD', allowNegative: false },
      'post'
    );
  });
  it('close all days, once for a double click', async () => {
    write.mockImplementation(() => new Promise(() => {}));
    await show(<TreasuryPage />);
    await act(async () =>
      document.querySelector<HTMLElement>('[data-testid="unclosed-line"]')!.click()
    );
    await click('Close all');
    const confirm = buttons('Close 2 days')[0]!;
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]!.slice(0, 2)).toEqual([
      'boxes/cash-usd/close-days',
      { through: '2026-12-16' },
    ]);
  });
});

describe('A14 review', () => {
  const params = (path: string) => get.mock.calls.filter((call) => call[0] === path).at(-1)?.[1];
  const refused = () =>
    Object.assign(new Error('x'), { isAxiosError: true, response: { status: 404 } });
  const refetch = async () => {
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['treasury'] });
    });
    await flush();
  };
  const pages = (
    <Routes>
      <Route path="/treasury" element={<TreasuryPage />} />
      <Route path="/treasury/vouchers/:voucherId/print" element={<TreasuryVoucherPage />} />
    </Routes>
  );

  it('keeps To on the shop day when only From was picked', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T10:00:00Z'));
    await show(<TreasuryPage />, '/treasury?tab=closes');
    await type(document.querySelector('[aria-label="From date"]')!, '2026-12-05');
    await flush();
    vi.setSystemTime(new Date('2026-12-16T10:00:00Z'));
    await act(async () => root.unmount());
    client.clear();
    root = createRoot(host);
    await show(<TreasuryPage />, '/treasury?boxId=cash-usd');
    expect(params('boxes/cash-usd/statement')).toMatchObject({
      from: '2026-12-05',
      to: '2026-12-16',
    });
    await type(document.querySelector('[aria-label="To date"]')!, '2026-12-10');
    await flush();
    expect(params('boxes/cash-usd/statement')).toMatchObject({
      from: '2026-12-05',
      to: '2026-12-10',
    });
  });

  it.each(['', '&group=cash'])('shows days not closed above the money (%s)', async (group) => {
    await show(<TreasuryPage />, `/treasury?tab=boxes&branch=barja${group}`);
    const line = document.querySelector('[data-testid="unclosed-line"]')!;
    const money = group
      ? document.querySelector('#funds-group-title')!
      : document.querySelector('[data-testid="funds-tile-cash"]')!;
    expect(line.compareDocumentPosition(money) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('asks for a note only where it is saved', async () => {
    const voucher = { id: 'v', number: 'TV-7', amount: '5', currency: 'USD' } as Voucher;
    await show(<MoneyDialog target={{ action: 'confirm', voucher }} onClose={() => {}} />);
    expect(document.querySelector('textarea')).toBeNull();
    await show(<MoneyDialog key="s" target={{ action: 'settle', shortage }} onClose={() => {}} />);
    expect(document.querySelector('textarea')).toBeNull();
    await show(
      <MoneyDialog key="r" target={{ action: 'reject', voucher }} onClose={() => {}} />
    );
    expect(document.querySelector('textarea')).not.toBeNull();
    await show(
      <MoneyDialog key="h" target={{ action: 'handover', box: boxes[1]! }} onClose={() => {}} />
    );
    expect(document.querySelector('textarea')).not.toBeNull();
  });

  it('leaves the statement when the new branch does not have its box', async () => {
    await show(<TreasuryPage />, '/treasury?tab=boxes&boxId=cash-usd&branch=barja&group=cash');
    data.boxes = [box({ id: 'other', branchId: 'jadra', branch: branch('jadra', 'Jadra') })];
    await show(<TreasuryPage />, address, { kind: 'branch', branchId: 'jadra' });
    expect(address).toBe('/treasury?tab=boxes');
    expect(document.querySelector('[data-testid="funds-tile-cash"]')).not.toBeNull();
  });
  it('stays on the statement when the new view still has its box', async () => {
    await show(<TreasuryPage />, '/treasury?boxId=cash-usd');
    await show(<TreasuryPage />, address, { kind: 'all' });
    expect(address).toBe('/treasury?boxId=cash-usd');
    expect(text()).toContain('TV-1');
  });
  it('shows nothing of a box the server no longer gives', async () => {
    await show(<TreasuryPage />, '/treasury?boxId=cash-usd');
    get.mockImplementation(async (path: string) => {
      if (path.includes('statement')) throw refused();
      return data[path];
    });
    await refetch();
    expect(text()).toContain('This box is not available here');
    expect(text()).not.toContain('Cash USD');
    expect(text()).not.toContain('100.00');
    expect(text()).not.toContain('entries');
  });

  it('keeps the opening count consistent when money moves, and lets it be counted again', async () => {
    data.boxes = [box({ openedAt: null })];
    await show(<TreasuryPage />, '/treasury?tab=boxes&branch=barja&group=cash');
    await click('Open box');
    await type(amountInput(), '100');
    data.boxes = [box({ openedAt: null, balance: '150.00', version: 4 })];
    await refetch();
    const form = () => document.querySelector('form')!.textContent!;
    expect(form()).toContain('المتوقع قبل الافتتاح: 100.00 USD');
    expect(form()).toContain('Money moved in this box');
    await click('Refresh and recount');
    expect(form()).toContain('المتوقع قبل الافتتاح: 150.00 USD');
    expect(form()).not.toContain('Money moved in this box');
    await type(amountInput(), '150');
    await submit();
    expect(write.mock.calls[0]![1]).toMatchObject({ countedBalance: '150', expectedVersion: 4 });
  });

  it.each([
    ['/treasury?tab=handovers', 'Actions for TV-9'],
    ['/treasury?tab=shortages&includeSettled=true', 'Actions for Rami'],
  ])('Print voucher goes back to %s', async (from, menu) => {
    const voucher = {
      id: 'v9',
      number: 'TV-9',
      type: 'TRANSFER',
      status: 'PENDING',
      businessDate: '2026-12-18',
      currency: 'USD',
      amount: '5.00',
      baseUsd: '5.00',
      exchangeRate: '1.000000',
      branch: { name: 'Barja', code: 'B' },
      createdBy: { fullName: 'Sara' },
      sourceType: 'BOX_TRANSFER',
      sourceId: 'q',
      toBox: { name: 'Cash USD' },
      canDecide: true,
    };
    data.handovers = [voucher];
    data.shortages = [{ ...shortage, settledAt: '2026-12-21', settledVoucherId: 'v9' }];
    data['vouchers/v9'] = voucher;
    await show(pages, from);
    await act(async () =>
      document.querySelector<HTMLElement>(`[aria-label="${menu}"]`)!.click()
    );
    await flush();
    await click('Print voucher');
    expect(address).toBe('/treasury/vouchers/v9/print');
    await click('Back');
    expect(address).toBe(from);
  });
});
