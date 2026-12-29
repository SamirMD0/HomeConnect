import { describe, expect, it } from 'vitest';
import {
  buildExpensePayload, buildHandoverPayloads, handoversToDecide, nextSubmission, cashHeld, cleanAmount, expenseCategories, recentVouchers, receivingBoxes,
  rejectPayload, voucherStatus, type MyCash, type TreasuryBox, type Voucher,
} from './funds-model';

const branchId = 'branch', userId = 'me';
const box = (id: string, kind: string, currency: 'USD' | 'LBP', ownerUserId: string | null = null, extra: Partial<TreasuryBox> = {}): TreasuryBox =>
  ({ id, branchId, name: id, currency, kind, ownerUserId, isActive: true, keepers: [], ...extra });
const boxes = [box('me-usd', 'CUSTODY', 'USD', userId), box('me-lbp', 'CUSTODY', 'LBP', userId), box('other-usd', 'CUSTODY', 'USD', 'other'),
  box('bank', 'BANK', 'USD'), box('main-usd', 'BRANCH_CASH', 'USD'), box('main-lbp', 'BRANCH_CASH', 'LBP'),
  box('closed', 'BRANCH_CASH', 'USD', null, { isActive: false }), box('wallet', 'CHEQUE_WALLET', 'USD'),
  box('elsewhere', 'BRANCH_CASH', 'USD', null, { branchId: 'other-branch' })];
const context = { boxes, branchId, userId };

describe('my cash balances', () => {
  it('shows the PC balance per currency as sent, USD first, and nothing it did not send', () => {
    const figure: MyCash = { canRecordExpense: false, pendingHandovers: [], boxes: [
      { id: 'me-lbp', name: 'Me', kind: 'CUSTODY', currency: 'LBP', isActive: true, balance: '4500000.00', reservedAmount: '0.00', spendableBalance: '4500000.00', notCountedYet: false, ownerName: 'Me' },
    ] };
    expect(cashHeld(figure).map(({ currency, balance }) => [currency, balance])).toEqual([['USD', null], ['LBP', '4500000.00']]);
    expect(cashHeld(null).every((item) => item.balance === null)).toBe(true);
  });

  it('keeps 30 days of my vouchers, newest first, and labels handover status', () => {
    const now = new Date('2027-02-01T12:00:00Z');
    const voucher = (id: string, createdAt: string) => ({ id, createdAt }) as Voucher;
    expect(recentVouchers([voucher('old', '2026-12-31T00:00:00Z'), voucher('a', '2027-01-20T00:00:00Z'), voucher('b', '2027-01-30T00:00:00Z')], now)
      .map((item) => item.id)).toEqual(['b', 'a']);
    expect(voucherStatus('PENDING')).toEqual({ label: 'Pending', tone: 'warning' });
    expect(voucherStatus('POSTED')).toEqual({ label: 'Confirmed', tone: 'success' });
    expect(voucherStatus('REJECTED')).toEqual({ label: 'Rejected', tone: 'danger' });
  });
});

describe('hand over form', () => {
  it('offers only the branch\'s open cash boxes of the currency, never a bank', () => {
    expect(receivingBoxes(boxes, branchId, 'USD').map((item) => item.id)).toEqual(['main-usd']);
    expect(receivingBoxes(boxes, branchId, 'LBP').map((item) => item.id)).toEqual(['main-lbp']);
  });

  it('builds one handover per currency from my own custody box', () => {
    expect(buildHandoverPayloads({ amounts: { USD: '1,250.50', LBP: '900000' }, toBoxIds: { USD: 'main-usd', LBP: 'main-lbp' }, note: ' end of day ' }, context)).toEqual([
      { currency: 'USD', payload: { fromBoxId: 'me-usd', toBoxId: 'main-usd', amount: '1250.50', reason: 'end of day' } },
      { currency: 'LBP', payload: { fromBoxId: 'me-lbp', toBoxId: 'main-lbp', amount: '900000', reason: 'end of day' } },
    ]);
    expect(buildHandoverPayloads({ amounts: { USD: '20', LBP: '' }, toBoxIds: { USD: 'main-usd' }, note: '' }, context)).toHaveLength(1);
    expect(() => buildHandoverPayloads({ amounts: { USD: '20', LBP: '' }, toBoxIds: { USD: 'bank' }, note: '' }, context)).toThrow(/Choose the box/);
  });

  it.each([
    [{ amounts: {}, toBoxIds: {} }, /amount to hand over/],
    [{ amounts: { USD: '0' }, toBoxIds: { USD: 'main-usd' } }, /above zero/],
    [{ amounts: { USD: '1.005' }, toBoxIds: { USD: 'main-usd' } }, /2 decimals/],
    [{ amounts: { USD: '-4' }, toBoxIds: { USD: 'main-usd' } }, /above zero/],
    [{ amounts: { USD: '5' }, toBoxIds: { USD: 'other-usd' } }, /receives the USD/],
    [{ amounts: { USD: '5' }, toBoxIds: { USD: 'elsewhere' } }, /receives the USD/],
    [{ amounts: { USD: '5' }, toBoxIds: { USD: 'closed' } }, /receives the USD/],
  ])('refuses %j', (form, message) => {
    expect(() => buildHandoverPayloads({ note: '', ...form } as never, context)).toThrow(message);
  });

  it('needs my custody box of that currency', () => {
    expect(() => buildHandoverPayloads({ amounts: { LBP: '5' }, toBoxIds: { LBP: 'main-lbp' }, note: '' }, { ...context, userId: 'new-staff' }))
      .toThrow(/no LBP cash box/);
  });
});

describe('expense form', () => {
  const categories = [
    { id: 'rent', nameEn: 'Rent', nameAr: 'إيجار', kind: 'EXPENSE', isActive: true },
    { id: 'old', nameEn: 'Old', nameAr: 'قديم', kind: 'EXPENSE', isActive: false },
    { id: 'draw', nameEn: 'Owner draw', nameAr: 'سحب', kind: 'OWNER_WITHDRAWAL', isActive: true },
  ];
  it('lists only active ordinary expense categories', () => {
    expect(expenseCategories(categories).map((item) => item.id)).toEqual(['rent']);
  });
  it('pays from my own box of the chosen currency', () => {
    expect(buildExpensePayload({ categoryId: 'rent', amount: '75', currency: 'LBP', note: ' Generator ', payee: '' }, { ...context, categories }))
      .toEqual({ categoryId: 'rent', boxId: 'me-lbp', amount: '75', currency: 'LBP', note: 'Generator' });
    expect(buildExpensePayload({ categoryId: 'rent', amount: '75', currency: 'LBP', note: '  ', payee: '' }, { ...context, categories }))
      .toEqual({ categoryId: 'rent', boxId: 'me-lbp', amount: '75', currency: 'LBP' });
    expect(buildExpensePayload({ categoryId: 'rent', amount: '75', currency: 'USD', note: 'x', payee: ' Abu Ali ' }, { ...context, categories }))
      .toMatchObject({ boxId: 'me-usd', payee: 'Abu Ali' });
  });
  it.each([
    [{ categoryId: 'draw' }, /category/],
    [{ categoryId: 'old' }, /category/],
    [{ amount: '' }, /amount/],
    [{ amount: 'abc' }, /above zero/],
  ])('refuses %j', (change, message) => {
    expect(() => buildExpensePayload({ categoryId: 'rent', amount: '5', currency: 'USD', note: 'n', payee: '', ...change }, { ...context, categories })).toThrow(message);
  });
});

describe('decisions', () => {
  it('needs no reason to reject', () => {
    expect(rejectPayload('v', ' short ')).toEqual({ voucherId: 'v', reason: 'short' });
    expect(rejectPayload('v', ' ')).toEqual({ voucherId: 'v' });
    expect(cleanAmount('')).toBeNull();
  });
});

describe('submission key', () => {
  const key = (() => { let n = 0; return () => `k${++n}`; })();
  it('is reused for an identical retry and replaced when the form changed', () => {
    const first = nextSubmission(null, [{ amount: '50' }], key);
    expect(nextSubmission(first, [{ amount: '50' }], key)).toBe(first);
    const edited = nextSubmission(first, [{ amount: '40' }], key);
    expect(edited.key).not.toBe(first.key);
    expect(nextSubmission(edited, [{ amount: '50' }], key).key).not.toBe(first.key);
  });
});

describe('handovers waiting for me', () => {
  const waiting = (id: string, createdAt: string) => ({ id, number: id, status: 'PENDING', amount: '10.00', currency: 'USD' as const, businessDate: '2027-01-04',
    createdAt, reason: null, fromBoxName: 'Rami', toBoxName: 'Main', toBoxId: 'main', senderName: 'Rami', canDecide: true });
  const cash = (toDecide?: ReturnType<typeof waiting>[]) => ({ response: { boxes: [], pendingHandovers: [], canRecordExpense: false, ...(toDecide ? { toDecide } : {}) }, updatedAt: '2027-01-04T10:00:00Z' });

  it('lists a keeper\'s own decisions from my cash, without an admin summary', () => {
    expect(handoversToDecide(cash([waiting('3', '2027-01-04T09:00:00Z')]), null)).toEqual({ list: [waiting('3', '2027-01-04T09:00:00Z')], updatedAt: '2027-01-04T10:00:00Z', known: true });
    expect(handoversToDecide(cash(), null).list).toEqual([]);
    expect(handoversToDecide(null, null)).toEqual({ list: [], updatedAt: undefined, known: false });
  });

  it('merges an admin\'s summary with my cash once per handover, oldest first', () => {
    const summary = { response: { boxes: [], nativeTotals: {}, pendingHandovers: 2, unclosedDays: 0,
      waiting: [waiting('2', '2027-01-04T09:30:00Z'), waiting('1', '2027-01-04T08:00:00Z')] }, updatedAt: '2027-01-04T10:05:00Z' };
    const result = handoversToDecide(cash([waiting('2', '2027-01-04T09:30:00Z')]), summary);
    expect(result.list.map((item) => item.id)).toEqual(['1', '2']);
    expect(result.updatedAt).toBe('2027-01-04T10:05:00Z');
  });
});
