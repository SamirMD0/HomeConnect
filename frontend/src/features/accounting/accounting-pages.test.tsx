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
vi.mock('../branches/branches', async (original) => ({
  ...(await original<object>()),
  branchesApi: { list: vi.fn(async () => [{ id: 'b1', name: 'Saida', code: 'SAIDA', isActive: true }]), accessible: vi.fn(async () => []) },
}));

import { click, findButton, mount, settle, type } from '../customers/test-dom';
import { AccountingPage } from './AccountingPage';

const account = (id: string, code: string, nameEn: string) => ({ id, code, nameEn, nameAr: 'حساب', accountClass: 6, nature: 'DEBIT', isPostable: true, isControl: false, isActive: true });
const line = (code: string, side: string, amount: string) => ({ code, nameEn: side === 'DEBIT' ? 'Rent' : 'Capital', nameAr: 'حساب', side, amountUsd: amount, currency: 'USD', nativeAmount: amount, description: '' });
const manual = { id: 'j1', number: 'JV-000007', entryDate: '2026-12-05', kind: 'MANUAL', memo: 'Manual journal', sourceType: 'MANUAL', reversalOf: null, reversedBy: null, createdBy: 'Demo admin', debitUsd: '40.00', lines: [line('601', 'DEBIT', '40.00'), line('101', 'CREDIT', '40.00')] };
const month = { year: 2026, month: 11, from: '2026-11-01', to: '2026-11-30', status: 'OPEN', closedAt: null, closedBy: null, history: [] };
const detail = { ...month, openingPosted: true, ended: true, entries: 12, debitUsd: '900.00', creditUsd: '900.00', missing: 0, needsReview: 0, uncovered: 0 };
const event = { eventId: 'ev1', sourceType: 'SALE', sourceId: 'abcdefgh-1', businessDate: '2026-12-04', status: 'NEEDS_REVIEW', journals: [], positionChanged: true, diagnostics: ['No cost on the line'], effect: [{ code: '101', nameEn: 'Cash', nameAr: 'صندوق', side: 'DEBIT', amountUsd: '25.00' }] };
const journalPage = (entries: unknown[], total = entries.length) => ({ entries, total, page: 1, pageSize: 10 });
const completeness = { complete: true, counts: {}, uncapturedChanges: [], total: 0, rows: [] };
const preview = { startDate: '2026-12-01', captureLiveDate: '2026-11-30', lbpRate: '89500', posted: false, rows: [], capital: [], totals: { debitUsd: '10.00', creditUsd: '10.00', capitalUsd: '0.00' }, blockers: [], hash: 'h1' };

let data: Record<string, unknown>;
let view: ReturnType<typeof mount>;
let where = '';
const answer = (status: number, message: string) => Object.assign(new Error(message), { response: { status, data: { error: { message } } } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-28T09:00:00Z'));
  auth.user = { id: 'u1', role: 'ADMIN' };
  view = mount();
  data = {
    settings: { startDate: '2026-12-01T00:00:00.000Z', homeBranchId: 'b1', openingEntryId: 'open1', enabledAt: null, captureLiveAt: '2026-11-30T10:00:00.000Z' },
    accounts: [account('a1', '601', 'Rent'), account('a2', '101', 'Capital')],
    'reports/journal': journalPage([manual]),
    'entries/j1': manual,
    periods: { startDate: '2026-12-01', openingPosted: true, periods: [month] },
    'periods/2026/11': detail,
    completeness,
    'events/ev1': event,
    'opening/preview': preview,
  };
  api.get.mockImplementation(async (url: string) => {
    const value = data[url.replace('/accounting/', '')];
    if (value instanceof Error) throw value;
    if (value === undefined) throw answer(404, 'Not found');
    return { data: { data: value } };
  });
  api.request.mockResolvedValue({ data: { data: { id: 'new1', number: 'JV-000009', posted: 0, caughtUp: { posted: 0 } } } });
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); vi.useRealTimers(); });

function Where() {
  const location = useLocation();
  useEffect(() => { where = location.pathname + location.search; }, [location]);
  return null;
}
async function open(path: string) {
  await view.render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes><Route path="/accounting/*" element={<AccountingPage />} /></Routes>
    </MemoryRouter>,
  );
  await settle(20);
}
const text = () => view.host.textContent ?? '';
const alerts = () => Array.from(document.querySelectorAll('[role="alert"]')).map(node => node.textContent).join(' ');
const field = (label: string, nth = 0) => Array.from(document.querySelectorAll('label')).filter(item => item.textContent?.startsWith(label))[nth]
  ?.querySelector<HTMLInputElement>('input, select, textarea') ?? null;
const submit = async () => {
  await act(async () => view.host.querySelector('form')!.requestSubmit());
  await settle(20);
};
const sent = (call = 0) => api.request.mock.calls[call]![0] as { url: string; data: Record<string, unknown> };
const params = (path: string) => api.get.mock.calls.filter(call => call[0] === `/accounting/${path}`).at(-1)![1].params;
const press = async (label: string) => { await click(label); await settle(20); };

describe('addresses', () => {
  it.each([
    ['/accounting?view=journal&page=2', '/accounting/journal?page=2'],
    ['/accounting?view=months', '/accounting/months'],
    ['/accounting', '/accounting/reconciliation'],
    ['/accounting/nothing', '/accounting/reconciliation'],
  ])('sends %s to %s', async (from, to) => {
    await open(from);
    expect(where).toBe(to);
  });

  it('keeps filters in the address and asks the server for that page', async () => {
    data['reports/journal'] = journalPage([manual], 45);
    await open('/accounting/journal?from=2026-11-01&page=2');
    expect(params('reports/journal')).toMatchObject({ from: '2026-11-01', to: '2026-12-28', page: 2, pageSize: 10 });
    await type(field('To'), '2026-11-30');
    await settle(20);
    expect(where).toContain('to=2026-11-30');
    expect(where).not.toContain('page=2');
  });

  it('pages a long ledger on the server instead of cutting it off', async () => {
    data['reports/ledger'] = { account: account('a1', '601', 'Rent'), openingUsd: '0', openingNative: null, currency: null, closingUsd: '5', total: 1200, rows: [] };
    await open('/accounting/ledger?account=a1&page=3&pageSize=100');
    expect(params('reports/ledger')).toMatchObject({ accountId: 'a1', page: 3, pageSize: 100 });
    expect(findButton('Next page') ?? findButton('Next')).toBeDefined();
  });

  it('says a date range that runs backwards is wrong instead of reading it', async () => {
    await open('/accounting/trial-balance?from=2026-12-20&to=2026-12-01');
    expect(alerts()).toContain('is after');
    expect(api.get.mock.calls.some(call => call[0] === '/accounting/reports/trial-balance')).toBe(false);
  });
});

describe('reads', () => {
  it('starts on setup until the opening entry is posted', async () => {
    data.settings = { ...(data.settings as object), openingEntryId: null };
    await open('/accounting');
    expect(where).toBe('/accounting/setup');
    expect(text()).toContain('Books setup / إعداد الدفاتر');
  });

  it.each([
    ['/accounting/reconciliation', 'reconciliation'],
    ['/accounting/journal', 'reports/journal'],
    ['/accounting/ledger?account=a1', 'reports/ledger'],
    ['/accounting/trial-balance', 'reports/trial-balance'],
    ['/accounting/profit-and-loss', 'reports/profit-and-loss'],
    ['/accounting/balance-sheet', 'reports/balance-sheet'],
    ['/accounting/statements?partyId=c1', 'reports/statements/customer/c1'],
    ['/accounting/months', 'periods'],
    ['/accounting/setup', 'completeness'],
    ['/accounting/manual', 'accounts'],
    ['/accounting/journal/j1', 'entries/j1'],
    ['/accounting/months/2026-11/close', 'periods/2026/11'],
    ['/accounting/setup/review/ev1', 'events/ev1'],
    ['/accounting/setup/opening', 'opening/preview'],
  ])('%s shows loading, then what failed with a retry', async (path, source) => {
    if (source === 'opening/preview') data.settings = { ...(data.settings as object), openingEntryId: null };
    data[source] = answer(500, 'boom');
    await open(path);
    expect(alerts()).toContain('Could not load');
    const reads = () => api.get.mock.calls.filter(call => call[0] === `/accounting/${source}`).length;
    const before = reads();
    await press('Retry / إعادة المحاولة');
    expect(reads()).toBe(before + 1);
  });

  it.each([
    ['/accounting/journal', 'reports/journal', journalPage([]), 'No entries'],
    ['/accounting/trial-balance', 'reports/trial-balance', { rows: [], totals: {}, balanced: true }, 'No balances'],
    ['/accounting/months', 'periods', { openingPosted: true, periods: [] }, 'No months yet'],
    ['/accounting/setup', 'completeness', completeness, 'No events yet'],
    ['/accounting/statements?partyId=c1', 'reports/statements/customer/c1', { name: 'Rami', currencies: [] }, 'No movements'],
    ['/accounting/ledger?account=a1', 'reports/ledger', { account: account('a1', '601', 'Rent'), openingUsd: '0', openingNative: null, currency: null, closingUsd: '0', total: 0, rows: [] }, 'No movements'],
  ])('%s says when there is nothing', async (path, source, value, sentence) => {
    data[source] = value;
    await open(path);
    expect(text()).toContain(sentence);
  });

  it.each(['/accounting/journal/zz', '/accounting/journal/zz/reverse', '/accounting/setup/review/zz', '/accounting/months/2030-01/close'])(
    '%s says the record is gone and offers a way back', async path => {
      await open(path);
      expect(alerts()).toContain('no longer there');
      expect(view.host.querySelector('[role="alert"] a')).not.toBeNull();
      expect(findButton('Retry / إعادة المحاولة')).toBeUndefined();
    });

  it('says when the server does not allow it, and refuses other roles without reading', async () => {
    data['reports/journal'] = answer(403, 'Admins only');
    await open('/accounting/journal');
    expect(alerts()).toContain('No access');
    view.unmount(); view = mount(); api.get.mockClear();
    auth.user = { id: 'u2', role: 'ACCOUNTANT' };
    await open('/accounting/months/2026-11/close');
    expect(text()).toContain('Only an admin');
    expect(api.get).not.toHaveBeenCalled();
  });
});

async function fillJournal() {
  await type(field('Account', 0), 'a1'); await type(field('Account', 1), 'a2');
  await type(field('Branch', 0), 'b1'); await type(field('Branch', 1), 'b1');
  await type(field('Amount', 0), '40'); await type(field('Amount', 1), '40');
}

describe('manual journal', () => {
  it('shows what is wrong beside the field and sends nothing', async () => {
    await open('/accounting/manual');
    await submit();
    expect(alerts()).toContain('Choose an account');
    expect(alerts()).toContain('Debits and credits must be equal');
    expect(api.request).not.toHaveBeenCalled();
  });

  it('shows debit, credit and difference before posting, and posts with no typed note', async () => {
    await open('/accounting/manual');
    await fillJournal();
    await type(field('Amount', 1), '15');
    expect(text()).toContain('Not balanced yet');
    expect(text()).toContain('25.00');
    await type(field('Amount', 1), '40');
    expect(text()).toContain('Balanced / متوازن');
    await submit();
    expect(sent()).toMatchObject({ url: '/accounting/manual-journals', data: { reason: '', entryDate: '2026-12-28' } });
    expect(where).toBe('/accounting/journal?from=2026-12-28&to=2026-12-28');
    expect(text()).toContain('JV-000009');
  });

  it('keeps the typed lines and the same key when the answer is lost, then when refused', async () => {
    api.request.mockRejectedValueOnce(new Error('Network Error')).mockRejectedValueOnce(answer(409, 'This month is closed / الشهر مقفل'));
    await open('/accounting/manual');
    await fillJournal();
    await submit();
    expect(alerts()).toContain('It may have been done');
    await submit();
    expect(alerts()).toContain('This month is closed');
    expect(field('Amount')!.value).toBe('40');
    expect(sent(1).data.requestId).toBe(sent(0).data.requestId);
  });

  it('posts once on a double click', async () => {
    api.request.mockReturnValue(new Promise(() => undefined));
    await open('/accounting/manual');
    await fillJournal();
    await act(async () => { view.host.querySelector('form')!.requestSubmit(); view.host.querySelector('form')!.requestSubmit(); });
    expect(api.request).toHaveBeenCalledTimes(1);
  });

  it('asks before a tab drops what was typed', async () => {
    await open('/accounting/manual');
    await type(field('Note'), 'half typed');
    await act(async () => view.host.querySelector<HTMLAnchorElement>('a[href="/accounting/journal"]')!.click());
    expect(text() + document.body.textContent).toContain('Leave this page?');
    expect(where).toBe('/accounting/manual');
  });
});

describe('reversal', () => {
  it('shows the flipped lines, takes no reason, and returns to the list with its filters', async () => {
    await open('/accounting/journal?from=2026-12-01');
    await act(async () => view.host.querySelector<HTMLAnchorElement>('a[href="/accounting/journal/j1/reverse"]')!.click());
    await settle(20);
    const first = view.host.querySelector('tbody tr')!.querySelectorAll('td');
    // The line that was a debit is now a credit.
    expect(first[1]!.textContent).toBe('');
    expect(first[2]!.textContent).toBe('40.00');
    await submit();
    expect(sent()).toMatchObject({ url: '/accounting/manual-journals/j1/reverse', data: { reason: '', entryDate: '2026-12-28' } });
    expect(where).toBe('/accounting/journal?from=2026-12-01');
  });

  it('refuses a date before the original beside the field', async () => {
    await open('/accounting/journal/j1/reverse');
    await type(field('Reversal date'), '2026-12-01');
    await submit();
    expect(alerts()).toContain('before the original');
    expect(api.request).not.toHaveBeenCalled();
  });

  it('reads the journal again when someone else reversed it first', async () => {
    api.request.mockImplementation(async () => {
      data['entries/j1'] = { ...manual, reversedBy: 'JV-000008' };
      throw answer(409, 'Already reversed / معكوس');
    });
    await open('/accounting/journal/j1/reverse');
    await submit();
    expect(text()).toContain('already reversed by');
    expect(text()).toContain('JV-000008');
  });

  it('keeps the form after a lost answer and posts once on a double click', async () => {
    api.request.mockRejectedValue(new Error('Network Error'));
    await open('/accounting/journal/j1/reverse');
    await act(async () => { view.host.querySelector('form')!.requestSubmit(); view.host.querySelector('form')!.requestSubmit(); });
    await settle(20);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(alerts()).toContain('It may have been done');
    expect(field('Reversal date')).not.toBeNull();
  });
});

describe('months', () => {
  it('shows what closing will lock and why it is blocked', async () => {
    data['periods/2026/11'] = { ...detail, needsReview: 2 };
    await open('/accounting/months/2026-11/close');
    expect(text()).toContain('12');
    expect(text()).toContain('900.00');
    expect(text()).toContain('cannot be closed yet');
    expect((findButton('Close month / إقفال الشهر') as HTMLButtonElement).disabled).toBe(true);
  });

  it('closes, returns to the months and says so', async () => {
    await open('/accounting/months/2026-11/close');
    await submit();
    expect(sent()).toMatchObject({ url: '/accounting/periods/close', data: { year: 2026, month: 11 } });
    expect(where).toBe('/accounting/months');
    expect(text()).toContain('Month closed');
  });

  it('reopens with no typed note', async () => {
    data['periods/2026/11'] = { ...detail, status: 'CLOSED' };
    await open('/accounting/months/2026-11/reopen');
    await submit();
    expect(sent()).toMatchObject({ url: '/accounting/periods/reopen', data: { reason: '' } });
  });

  it('shows a refusal under the action it belongs to, once per double click', async () => {
    api.request.mockRejectedValue(answer(409, 'Another month must close first / أقفل الشهر السابق'));
    await open('/accounting/months/2026-11/close');
    await act(async () => { view.host.querySelector('form')!.requestSubmit(); view.host.querySelector('form')!.requestSubmit(); });
    await settle(20);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(alerts()).toContain('Could not close the month');
    expect(alerts()).toContain('Another month must close first');
  });

  it('says when someone else already closed it', async () => {
    data['periods/2026/11'] = { ...detail, status: 'CLOSED' };
    await open('/accounting/months/2026-11/close');
    expect(text()).toContain('already closed');
    expect(findButton('Close month / إقفال الشهر')).toBeUndefined();
  });
});

describe('setup and opening', () => {
  const unposted = () => { data.settings = { ...(data.settings as object), openingEntryId: null }; };

  it('saves settings, and keeps the choice when the save is refused or lost', async () => {
    unposted();
    api.request.mockRejectedValueOnce(new Error('Network Error'));
    await open('/accounting/setup');
    await type(field('Start date'), '2026-11-01');
    await submit();
    expect(alerts()).toContain('It may have been done');
    expect(field('Start date')!.value).toBe('2026-11-01');
    await submit();
    expect(sent(1)).toMatchObject({ url: '/accounting/settings', data: { startDate: '2026-11-01', homeBranchId: 'b1' } });
  });

  it('keeps the completeness status in the address and names a failed action', async () => {
    api.request.mockRejectedValue(answer(409, 'Busy / مشغول'));
    await open('/accounting/setup?status=MISSING');
    expect(params('completeness')).toMatchObject({ status: 'MISSING', page: 1, pageSize: 10 });
    await press('Catch up now / تحديث الترحيل');
    expect(alerts()).toContain('Could not catch up');
  });

  it('asks yes or no before posting the opening, then reports it', async () => {
    unposted();
    await open('/accounting/setup/opening');
    await press('Post opening entry / ترحيل القيد الافتتاحي');
    expect(api.request).not.toHaveBeenCalled();
    await press('Confirm');
    expect(sent()).toMatchObject({ url: '/accounting/opening', data: { startDate: '2026-12-01', hash: 'h1' } });
    expect(where).toBe('/accounting/setup');
    expect(text()).toContain('Opening entry posted');
  });

  it('stays on the preview when the figures changed meanwhile', async () => {
    unposted();
    api.request.mockRejectedValue(answer(409, 'The balances changed; review again / تغيّرت الأرصدة'));
    await open('/accounting/setup/opening');
    await press('Post opening entry / ترحيل القيد الافتتاحي');
    await press('Confirm');
    expect(alerts()).toContain('The balances changed');
    expect(where).toBe('/accounting/setup/opening');
  });

  it('cannot post while something blocks it', async () => {
    unposted();
    data['opening/preview'] = { ...preview, blockers: [{ code: 'X', message: 'Fix this', messageAr: 'أصلح' }] };
    await open('/accounting/setup/opening');
    expect((findButton('Post opening entry / ترحيل القيد الافتتاحي') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('review', () => {
  it('asks for the tick beside the box it offers, and takes no note', async () => {
    await open('/accounting/setup/review/ev1');
    expect(text()).toContain('25.00');
    await submit();
    expect(view.host.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(alerts()).toContain('Tick the box above');
    expect(api.request).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await submit();
    expect(sent()).toMatchObject({ url: '/accounting/events/ev1/accept', data: { reason: '', confirmed: true } });
    expect(where).toBe('/accounting/setup');
  });

  it('names the action that failed and rebuilds once per double click', async () => {
    api.request.mockRejectedValue(answer(409, 'The record changed / تغيّر السجل'));
    await open('/accounting/setup/review/ev1');
    await act(async () => { const button = findButton('Rebuild and post / إعادة البناء والترحيل')!; button.click(); button.click(); });
    await settle(20);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(alerts()).toContain('Could not rebuild');
    expect(alerts()).toContain('The record changed');
  });

  it('offers no answer once someone else gave one', async () => {
    data['events/ev1'] = { ...event, status: 'RESOLVED' };
    await open('/accounting/setup/review/ev1');
    expect(text()).toContain('no longer needs an answer');
    expect(findButton('Accept / قبول')).toBeUndefined();
  });
});
