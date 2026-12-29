// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), request: vi.fn() },
  auth: { user: { id: 'u1', role: 'ADMIN' } },
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../customers/components/CustomerPicker', () => ({
  CustomerPicker: ({ onSelect }: { onSelect: (customer: unknown) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 'c1', name: 'Rami Haddad', phone: '70123456' })}>pick Rami</button>
  ),
}));
vi.mock('../customer-financial/hooks/useCustomerFinancialSummary', () => ({
  useCustomerFinancialSummary: (id: string | undefined) => ({
    data: id
      ? { debts: [{ id: 'd1', description: 'Fridge', remainingBalance: '300.00', currency: 'USD', calculatedStatus: 'UNPAID' }], installmentPlans: [] }
      : undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

import { branchScope, click, findButton, mount, settle, type, waitFor } from '../customers/test-dom';
import { ExpensesPage } from './ExpensesPage';
import { ExpenseNewPage } from './ExpenseNewPage';
import { ExpenseDetailPage } from './ExpenseDetailPage';
import { ExpenseCategoriesPage } from './ExpenseCategoriesPage';
import { ChequesPage } from './ChequesPage';
import { ChequeNewPage } from './ChequeNewPage';
import { ChequeDetailPage } from './ChequeDetailPage';
import { CurrencyExchangesPage } from './CurrencyExchangesPage';
import { ExchangeNewPage } from './ExchangeNewPage';
import { ExchangeDetailPage } from './ExchangeDetailPage';

const category = { id: 'rent', nameEn: 'Rent', nameAr: 'إيجار', kind: 'EXPENSE', isActive: true };
const box = (id: string, name: string, kind: string, currency: string, balance: string) => ({
  id, name, kind, currency, balance, spendableBalance: balance, reservedAmount: '0', isActive: true, allowNegative: false,
  branchId: 'b1', branch: { id: 'b1', name: 'Saida', code: 'SAIDA' },
});
const boxes = [
  box('cash', 'Cash USD', 'BRANCH_CASH', 'USD', '500.00'),
  box('lbp', 'Cash LBP', 'BRANCH_CASH', 'LBP', '9000000'),
  box('bank', 'Bank USD', 'BANK', 'USD', '1000.00'),
  box('wallet', 'Wallet', 'CHEQUE_WALLET', 'USD', '0.00'),
];
const expense = {
  id: 'e1', businessDate: '2026-12-09', categoryKind: 'EXPENSE', category, amount: '100.00', currency: 'USD', baseUsd: '100.00',
  exchangeRate: '1', payee: 'Power company', note: 'Expense recorded', reference: null, reversedAt: null, reversalReason: null,
  createdBy: { fullName: 'Demo admin' }, branch: { name: 'Saida' }, photo: null, boxId: 'cash',
};
const cheque = {
  id: 'q1', number: '0001', bankName: 'Audi', partyName: 'Rami Haddad', direction: 'IN', status: 'ON_HAND', amount: '75.00',
  currency: 'USD', issueDate: '2026-12-01', dueDate: '2026-12-20', branchId: 'b1', branch: { name: 'Saida' }, bankBoxId: null,
  customer: { name: 'Rami Haddad' }, supplier: null, history: [], photos: [], depositVoucherId: null, clearingVoucherId: null, walletBoxId: 'wallet',
  undo: { owed: [{ label: 'Fridge', amount: '75.00', currency: 'USD' }], deposit: null },
};
const exchange = {
  id: 'x1', businessDate: '2026-12-09', createdBy: { fullName: 'Demo admin' }, fromBox: { name: 'Cash USD' }, toBox: { name: 'Cash LBP' },
  fromBoxId: 'cash', toBoxId: 'lbp',
  fromAmount: '100.00', toAmount: '8900000', fromCurrency: 'USD', toCurrency: 'LBP', rateUsed: '89000', officialRate: '89500',
  gainUsd: '-0.56', reason: 'Currency exchanged', reversedAt: null, reversalReason: null, vouchers: [],
};

const page = (rows: unknown[], total = rows.length) => ({ rows, total, page: 1, pageSize: 10 });
let data: Record<string, unknown>;
let view: ReturnType<typeof mount>;
let where = '';

const answer = (status: number, message: string, code?: string) => Object.assign(new Error(message), { response: { status, data: { error: { message, code } } } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-28T09:00:00Z'));
  auth.user = { id: 'u1', role: 'ADMIN' };
  view = mount();
  data = {
    '/treasury/expenses': page([expense]),
    '/treasury/expenses/e1': expense,
    '/treasury/expense-categories': [category],
    '/treasury/boxes': boxes,
    '/treasury/cheques': page([cheque]),
    '/treasury/cheques/q1': cheque,
    '/treasury/currency-exchanges': page([exchange]),
    '/treasury/currency-exchanges/x1': exchange,
    '/suppliers/s1/summary': { balanceByCurrency: { USD: '400.00', LBP: '0' } },
    '/admin/exchange-rates': [{ id: 'r1', fromCurrency: 'USD', toCurrency: 'LBP', rate: '89500.000000', effectiveFrom: '2026-12-01T00:00:00.000Z' }],
    '/suppliers': [{ id: 's1', name: 'Cool Supplies', phone: '01999999', balanceByCurrency: { USD: '400.00', LBP: '0' } }],
  };
  api.get.mockImplementation(async (url: string) => {
    const value = data[url];
    if (value instanceof Error) throw value;
    if (value === undefined) throw answer(404, 'Not found');
    return { data: { data: value, meta: { pagination: {} } } };
  });
  api.request.mockResolvedValue({ data: { data: { id: 'new1' } } });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); vi.useRealTimers(); });

function Where() {
  const location = useLocation();
  useEffect(() => {
    where = location.pathname + location.search;
  }, [location]);
  return null;
}
async function open(path: string, scope = branchScope()) {
  await view.render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/treasury/expenses" element={<ExpensesPage />} />
        <Route path="/treasury/expenses/new" element={<ExpenseNewPage />} />
        <Route path="/treasury/expenses/categories" element={<ExpenseCategoriesPage />} />
        <Route path="/treasury/expenses/:expenseId" element={<ExpenseDetailPage />} />
        <Route path="/treasury/cheques" element={<ChequesPage />} />
        <Route path="/treasury/cheques/new" element={<ChequeNewPage />} />
        <Route path="/treasury/cheques/:chequeId" element={<ChequeDetailPage />} />
        <Route path="/treasury/exchanges" element={<CurrencyExchangesPage />} />
        <Route path="/treasury/exchanges/new" element={<ExchangeNewPage />} />
        <Route path="/treasury/exchanges/:exchangeId" element={<ExchangeDetailPage />} />
      </Routes>
    </MemoryRouter>,
    scope,
  );
  await settle(20);
}
const field = (label: string) => Array.from(document.querySelectorAll('label')).find((item) => item.textContent?.startsWith(label))
  ?.querySelector<HTMLInputElement>('input, select, textarea') ?? null;
const submit = async () => {
  await act(async () => view.host.querySelector('form')!.requestSubmit());
  await settle(20);
};
const sent = (call = 0) => api.request.mock.calls[call]![0] as { url: string; data: Record<string, unknown> };
const text = () => view.host.textContent ?? '';
const alerts = () => Array.from(document.querySelectorAll('[role="alert"]')).map((node) => node.textContent).join(' ');
const listParams = (url: string) => api.get.mock.calls.filter((call) => call[0] === url).at(-1)![1].params;

const fillExpense = async () => {
  await type(field('Category'), 'rent');
  await type(field('Amount'), '25');
  await type(field('Funds box'), 'cash');
};

/** The server path behind a list page. */
const source = (path: string) => path.replace('/exchanges', '/currency-exchanges');

describe('lists', () => {
  it.each([
    ['/treasury/expenses', 'No expenses this month yet'],
    ['/treasury/cheques', 'No cheques yet'],
    ['/treasury/exchanges', 'No exchange this month yet'],
  ])('%s says what to do when empty', async (path, sentence) => {
    data[source(path)] = page([]);
    await open(path);
    expect(text()).toContain(sentence);
  });

  it.each(['/treasury/expenses', '/treasury/cheques', '/treasury/exchanges'])(
    '%s shows what failed and a retry, never an empty list',
    async (path) => {
      data[source(path)] = answer(500, 'boom');
      await open(path);
      expect(alerts()).toContain('Could not load');
      expect(text()).not.toContain('yet');
      data[source(path)] = page([]);
      await click('Retry / إعادة المحاولة');
      await settle(20);
      expect(text()).toContain('yet');
    },
  );

  it('keeps filters and the page in the address and asks the server for that page', async () => {
    data['/treasury/expenses'] = page([expense], 45);
    await open('/treasury/expenses?category=rent&page=2');
    expect(listParams('/treasury/expenses')).toMatchObject({ categoryId: 'rent', page: 2, pageSize: 10, from: '2026-12-01', to: '2026-12-28' });
    await type(field('From'), '2026-11-01');
    await settle(20);
    expect(where).toContain('from=2026-11-01');
    expect(where).not.toContain('page=2');
  });

  it('narrows a tab by the due view and keeps the old alert link working', async () => {
    await open('/treasury/cheques?view=OVERDUE');
    expect(listParams('/treasury/cheques')).toMatchObject({ view: 'OVERDUE' });
    await click('Received / مقبوضة');
    await settle(20);
    expect(listParams('/treasury/cheques')).toMatchObject({ view: 'OVERDUE', direction: 'IN' });
  });

  it.each([
    ['/treasury/expenses?expense=e1', '/treasury/expenses/e1'],
    ['/treasury/exchanges?exchange=x1', '/treasury/exchanges/x1'],
  ])('sends the old link %s to its page', async (from, to) => {
    await open(from);
    expect(where).toBe(to);
  });

  it('keeps accountants to expenses', async () => {
    auth.user = { id: 'u2', role: 'ACCOUNTANT' };
    await open('/treasury/cheques');
    expect(text()).toContain('No access');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('offers no new record while every branch is selected', async () => {
    await open('/treasury/expenses', branchScope('all'));
    expect(text()).toContain('Select one branch');
    expect(findButton('Record expense / تسجيل مصروف')).toBeUndefined();
  });

  it('names an exchange loss in words', async () => {
    await open('/treasury/exchanges');
    expect(text()).toContain('Loss / خسارة');
  });
});

describe('record an expense', () => {
  it('saves without a note and opens the new record', async () => {
    await open('/treasury/expenses/new');
    await fillExpense();
    expect(text()).toContain('475.00 USD');
    await submit();
    expect(sent()).toMatchObject({ url: '/treasury/expenses', method: 'post' });
    expect(sent().data).toMatchObject({ categoryId: 'rent', boxId: 'cash', amount: '25', note: '', requestId: expect.any(String) });
    expect(where).toBe('/treasury/expenses/new1');
  });

  it('puts the message beside a wrong entry and sends nothing', async () => {
    await open('/treasury/expenses/new');
    await type(field('Amount'), '-3');
    await submit();
    expect(alerts()).toContain('Enter an amount above zero');
    expect(alerts()).toContain('Choose a category');
    expect(alerts()).toContain('Choose a funds box');
    expect(field('Amount')!.value).toBe('-3');
    expect(api.request).not.toHaveBeenCalled();
  });

  it("shows the server's reason and keeps what was typed", async () => {
    api.request.mockRejectedValueOnce(answer(400, 'Not enough money in this box.'));
    await open('/treasury/expenses/new');
    await fillExpense();
    await submit();
    expect(alerts()).toContain('Not enough money in this box.');
    expect(field('Amount')!.value).toBe('25');
    expect(where).toBe('/treasury/expenses/new');
  });

  it('after a lost answer says it may be saved and retries with the same key', async () => {
    api.request.mockRejectedValueOnce(new Error('network'));
    await open('/treasury/expenses/new');
    await fillExpense();
    await submit();
    expect(alerts()).toContain('It may have been saved');
    await submit();
    expect(sent(1).data.requestId).toBe(sent(0).data.requestId);
  });

  it('saves once on a double click', async () => {
    let finish!: (value: unknown) => void;
    api.request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await open('/treasury/expenses/new');
    await fillExpense();
    await act(async () => {
      view.host.querySelector('form')!.requestSubmit();
      view.host.querySelector('form')!.requestSubmit();
    });
    await settle(20);
    expect(api.request).toHaveBeenCalledTimes(1);
    await act(async () => finish({ data: { data: { id: 'new1' } } }));
  });

  it('warns before leaving only once something was entered', async () => {
    await open('/treasury/expenses/new');
    await click('Cancel / إلغاء');
    expect(where).toBe('/treasury/expenses');
    view.unmount();
    view = mount();
    await open('/treasury/expenses/new');
    await type(field('Amount'), '5');
    await click('Cancel / إلغاء');
    expect(document.body.textContent).toContain('Leave this page?');
    expect(where).toBe('/treasury/expenses/new');
  });
});

describe('one record', () => {
  it('reverses with no reason typed', async () => {
    await open('/treasury/expenses/e1?action=reverse');
    await submit();
    expect(sent()).toMatchObject({ url: '/treasury/expenses/e1/reverse', data: { reason: '' } });
  });

  it.each(['/treasury/expenses/nope', '/treasury/cheques/nope', '/treasury/exchanges/nope'])(
    '%s says the record is gone and offers the way back',
    async (path) => {
      await open(path);
      expect(alerts()).toContain('Not found');
      expect(findButton('Retry / إعادة المحاولة')).toBeUndefined();
    },
  );

  it('shows the new state when someone else changed the cheque first', async () => {
    api.request.mockImplementationOnce(async () => {
      data['/treasury/cheques/q1'] = { ...cheque, status: 'CLEARED' };
      throw answer(409, 'The cheque has already changed.', 'CHEQUE_STATE_CONFLICT');
    });
    await open('/treasury/cheques/q1?action=return');
    await submit();
    expect(alerts()).toContain('The cheque has already changed.');
    expect(text()).toContain('Cleared');
    expect(findButton('Return / إعادة')).toBeUndefined();
  });

  it('deposits into the chosen bank box', async () => {
    await open('/treasury/cheques/q1');
    await click('Deposit / إيداع');
    await submit();
    expect(alerts()).toContain('Choose the bank box');
    await type(field('Bank box'), 'bank');
    await submit();
    expect(sent()).toMatchObject({ url: '/treasury/cheques/q1/deposit', data: { businessDate: '2026-12-28', bankBoxId: 'bank' } });
  });

  it('reverses an exchange with no reason typed', async () => {
    await open('/treasury/exchanges/x1?action=reverse');
    await submit();
    expect(sent()).toMatchObject({ url: '/treasury/currency-exchanges/x1/reverse', data: { reason: '' } });
  });
});

describe('add a cheque', () => {
  const fillCheque = async () => {
    await type(field('Amount'), '75');
    await type(field('Cheque number'), '0001');
    await type(field('Bank name'), 'Audi');
  };

  it('records a received cheque against a debt', async () => {
    await open('/treasury/cheques/new?direction=IN');
    await click('pick Rami');
    await act(async () => document.querySelector<HTMLInputElement>('input[name="target"]')!.click());
    await fillCheque();
    await submit();
    expect(sent()).toMatchObject({
      url: '/debts/d1/payments',
      data: {
        amount: '75', currency: 'USD', paymentDate: '2026-12-28', paymentMethod: 'CHECK', idempotencyKey: expect.any(String),
        cheque: { number: '0001', bankName: 'Audi', partyName: 'Rami Haddad' },
      },
    });
    expect(where).toBe('/treasury/cheques');
  });

  it('writes a supplier cheque without a note and names the ledger line', async () => {
    await open('/treasury/cheques/new?direction=OUT');
    await act(async () => Array.from(document.querySelectorAll('button')).find((node) => node.textContent?.startsWith('Cool Supplies'))!.click());
    await fillCheque();
    await submit();
    expect(sent()).toMatchObject({
      url: '/suppliers/s1/transactions',
      data: { type: 'SUPPLIER_PAYMENT', paymentMethod: 'CHEQUE', description: 'Cheque 0001', cheque: { partyName: 'Cool Supplies' } },
    });
  });

  it('asks for a tick, not a reason, to repeat a cheque number', async () => {
    api.request.mockRejectedValueOnce(answer(409, 'This cheque number and bank already exist in this branch.', 'CHEQUE_DUPLICATE_REASON_REQUIRED'));
    await open('/treasury/cheques/new?direction=IN');
    await click('pick Rami');
    await act(async () => document.querySelector<HTMLInputElement>('input[name="target"]')!.click());
    await fillCheque();
    await submit();
    expect(alerts()).toContain('already exist');
    await act(async () => field('Record it even if')!.click());
    await submit();
    expect(sent(1).data.cheque).toMatchObject({ allowDuplicate: true });
  });
});

describe('record an exchange', () => {
  it('shows the rate and balances before saving and needs no note', async () => {
    await open('/treasury/exchanges/new');
    await type(field('From box'), 'cash');
    await type(field('To box'), 'lbp');
    await type(field('Amount paid out'), '100');
    await type(field('Amount received'), '8900000');
    expect(text()).toContain('89,000 LBP / USD');
    expect(text()).toContain('400.00 USD');
    expect(text()).toContain('17,900,000 LBP');
    await submit();
    expect(sent().data).toMatchObject({ fromBoxId: 'cash', toBoxId: 'lbp', reason: '', requestId: expect.any(String) });
    await waitFor(() => expect(where).toBe('/treasury/exchanges/new1'));
  });
});

describe('expense categories', () => {
  it('adds a category with a key that survives a retry', async () => {
    api.request.mockRejectedValueOnce(new Error('network'));
    await open('/treasury/expenses/categories');
    await type(field('English name'), 'Fuel');
    await type(field('Arabic name'), 'وقود');
    await submit();
    await submit();
    expect(sent(1).data.requestId).toBe(sent(0).data.requestId);
    expect(text()).toContain('Category saved');
  });
});

describe('typed work is never dropped without asking', () => {
  const asked = () => document.body.textContent?.includes('Leave this page?');

  it('asks before the other cheque direction clears the form, and does nothing when nothing was typed', async () => {
    await open('/treasury/cheques/new?direction=IN');
    const written = () => document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!;
    await act(async () => written().click());
    expect([where, asked()]).toEqual(['/treasury/cheques/new?direction=OUT', false]);
    await type(field('Amount'), '75');
    await act(async () => document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]!.click());
    expect([where, asked()]).toEqual(['/treasury/cheques/new?direction=OUT', true]);
    expect(field('Amount')!.value).toBe('75');
  });

  it('asks before another category replaces typed names, and not for the one already open', async () => {
    data['/treasury/expense-categories'] = [category, { ...category, id: 'fuel', nameEn: 'Fuel' }];
    await open('/treasury/expenses/categories?category=rent');
    await type(field('English name'), 'Shop rent');
    const row = (name: string) => Array.from(document.querySelectorAll('button')).find((node) => node.textContent?.startsWith(name))!;
    await act(async () => row('Rent').click());
    expect(asked()).toBe(false);
    await act(async () => row('Fuel').click());
    expect(asked()).toBe(true);
    expect(field('English name')!.value).toBe('Shop rent');
  });

  it.each([
    ['/treasury/cheques/q1?action=bounce', 'Back / رجوع'],
    ['/treasury/expenses/e1?action=reverse', 'Cancel / إلغاء'],
    ['/treasury/exchanges/x1?action=reverse', 'Cancel / إلغاء'],
  ])('%s asks before a typed note is dropped', async (path, button) => {
    await open(path);
    await type(field('Note'), 'Customer called');
    const buttons = Array.from(view.host.querySelectorAll('button')).filter((node) => node.textContent?.trim() === button);
    await act(async () => buttons.at(-1)!.click());
    expect(asked()).toBe(true);
    expect(field('Note')!.value).toBe('Customer called');
  });
});

describe('the result is shown before saving', () => {
  it('a bounce says the customer owes again and what leaves the wallet', async () => {
    await open('/treasury/cheques/q1?action=bounce');
    await waitFor(() => expect(text()).toContain('Customer owes again'));
    await waitFor(() => expect(text()).toContain('Fridge'));
    await waitFor(() => expect(text()).toContain('Wallet · after'));
    await waitFor(() => expect(text()).toContain('-75.00 USD'));
  });

  it('a bounced deposit cheque names the deposit it removes', async () => {
    data['/treasury/cheques/q1'] = { ...cheque, undo: { owed: [], deposit: { amount: '75.00', currency: 'USD' } } };
    await open('/treasury/cheques/q1?action=return');
    await waitFor(() => expect(text()).toContain('Deposit removed'));
    expect(text()).not.toContain('Customer owes again');
  });

  it('cancelling a written cheque shows what the shop owes the supplier again', async () => {
    data['/treasury/cheques/q1'] = { ...cheque, direction: 'OUT', status: 'ISSUED', customer: null, supplier: { name: 'Cool Supplies' }, supplierId: 's1', undo: null };
    await open('/treasury/cheques/q1?action=cancel');
    await waitFor(() => expect(text()).toContain('400.00 USD'));
    await waitFor(() => expect(text()).toContain('475.00 USD'));
  });

  it('still allows the action when the supplier figures cannot be read, and says so', async () => {
    data['/treasury/cheques/q1'] = { ...cheque, direction: 'OUT', status: 'ISSUED', customer: null, supplier: { name: 'Cool Supplies' }, supplierId: 's1', undo: null };
    data['/suppliers/s1/summary'] = answer(500, 'boom');
    await open('/treasury/cheques/q1?action=cancel');
    await waitFor(() => expect(alerts()).toContain('Some figures could not be loaded'));
    await submit();
    expect(sent().url).toBe('/treasury/cheques/q1/cancel');
  });

  it('reversing an expense and an exchange shows each box after', async () => {
    await open('/treasury/expenses/e1?action=reverse');
    await waitFor(() => expect(text()).toContain('600.00 USD'));
    view.unmount();
    view = mount();
    await open('/treasury/exchanges/x1?action=reverse');
    await waitFor(() => expect(text()).toContain('600.00 USD'));
    await waitFor(() => expect(text()).toContain('100,000 LBP'));
  });

  it('keeps the refusal on screen when someone else reversed the expense first', async () => {
    api.request.mockImplementationOnce(async () => {
      data['/treasury/expenses/e1'] = { ...expense, reversedAt: '2026-12-28T08:00:00Z', reversalReason: 'Expense reversed' };
      throw answer(409, 'This expense is already reversed.');
    });
    await open('/treasury/expenses/e1?action=reverse');
    await submit();
    await waitFor(() => expect(alerts()).toContain('already reversed'));
  });

  it('counts only money that is not set aside for a handover', async () => {
    data['/treasury/boxes'] = [{ ...boxes[0]!, spendableBalance: '200.00', reservedAmount: '300.00' }];
    await open('/treasury/expenses/new');
    await fillExpense();
    await waitFor(() => expect(text()).toContain('Can be spent after'));
    await waitFor(() => expect(text()).toContain('175.00 USD'));
  });
});

describe('a received cheque against what is owed', () => {
  const start = async (amount: string) => {
    await open('/treasury/cheques/new?direction=IN');
    await click('pick Rami');
    await act(async () => document.querySelector<HTMLInputElement>('input[name="target"]')!.click());
    await type(field('Amount'), amount);
    await type(field('Cheque number'), '0001');
    await type(field('Bank name'), 'Audi');
  };

  it('stops an overpayment beside the amount, and keeps the extra as a deposit once ticked', async () => {
    await start('350');
    expect(alerts()).toContain('More than what is still owed');
    await submit();
    expect(api.request).not.toHaveBeenCalled();
    await act(async () => field('Keep extra')!.click());
    expect(alerts()).not.toContain('More than what is still owed');
    expect(text()).toContain('Kept as a deposit');
    expect(text()).toContain('50.00 USD');
    await submit();
    expect(sent().data).toMatchObject({ amount: '350', keepExtraAsAdvance: true });
  });

  it('counts a cheque in the other currency at the official rate', async () => {
    await start('895000');
    await type(field('Currency'), 'LBP');
    expect(text()).toContain('1 USD = 89,500 LBP');
    expect(text()).toContain('10.00 USD');
    expect(text()).toContain('290.00 USD');
  });

  it('says when there is no rate or it could not be read', async () => {
    data['/admin/exchange-rates'] = [];
    await start('895000');
    await type(field('Currency'), 'LBP');
    expect(alerts()).toContain('No exchange rate is set');
  });
});

it('an expense list whose categories failed is not called old', async () => {
  data['/treasury/expense-categories'] = answer(500, 'boom');
  await open('/treasury/expenses');
  expect(alerts()).toContain('Categories could not be loaded');
  expect(alerts()).not.toContain('Could not load');
  expect(text()).toContain('Power company');
});
