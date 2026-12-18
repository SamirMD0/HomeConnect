import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncWorkerState } from '@prisma/client';
import { figureTasks, pushFigures, pushMoneyFigures, type FigureDependencies } from './worker-figures';
import { PcReadError } from './pc-read';

const own = 'user-own', staff = 'user-staff';
let state: SyncWorkerState;
const deps = { now: () => new Date('2027-01-04T10:00:00Z'), date: () => '2027-01-04', scope: vi.fn(), save: vi.fn(), admin: vi.fn(),
  read: vi.fn(), user: vi.fn(), owners: vi.fn(), figureState: vi.fn() };
const relay = { request: vi.fn() };
const box = (id: string, ownerUserId: string | null, kind = 'CUSTODY', currency = 'USD') => ({ id, name: id, kind, currency, ownerUserId,
  balance: '120.00', reservedAmount: '20.00', spendableBalance: '100.00', notCountedYet: false, isActive: true, ownerUser: ownerUserId ? { fullName: 'Rami' } : null });
const handover = (id: string, fromBoxId: string) => ({ id, number: 'TV-' + id, status: 'PENDING', amount: '20.00', currency: 'USD', businessDate: '2027-01-04',
  createdAt: '2027-01-04T09:00:00Z', reason: null, canDecide: true, fromBoxId, toBoxId: 'main', fromBox: { name: 'Rami', kind: 'CUSTODY' },
  toBox: { name: 'Main cash', kind: 'BRANCH_CASH' }, createdBy: { fullName: 'Rami' }, entries: [], baseUsd: '20.00' });
const records = () => relay.request.mock.calls.filter(([path]) => path === '/records').flatMap(([, body]) => body.records);

beforeEach(() => {
  vi.resetAllMocks();
  state = { lastPushedSeq: '10', figureSnapshots: {}, userRecordsSupported: true,
    openingStart: new Date('1970-01-01T07:00Z'), openingEnd: new Date('1970-01-01T22:00Z') } as SyncWorkerState;
  deps.scope.mockResolvedValue({ branchIds: ['branch'] });
  deps.admin.mockResolvedValue({ id: 'admin', role: 'ADMIN' });
  deps.user.mockImplementation(async (id: string) => ({ id, role: id === own ? 'ACCOUNTANT' : 'EMPLOYEE' }));
  deps.owners.mockResolvedValue([{ userId: own, branchId: 'branch' }, { userId: own, branchId: 'branch' }, { userId: staff, branchId: 'branch' },
    { userId: own, branchId: 'elsewhere' }]);
  deps.save.mockImplementation(async data => { state = { ...state, ...data }; return state; });
  deps.read.mockImplementation(async (path: string, _branch: string, user: { id: string; role: string }) => {
    if (path === '/treasury/boxes') return [box('c-own', own), box('c-staff', staff), box('main', null, 'BRANCH_CASH')].filter(b => user.role === 'ADMIN' || b.ownerUserId === user.id);
    if (path === '/treasury/handovers') return user.role === 'ADMIN' ? [handover('1', 'c-own'), handover('2', 'c-staff')]
      : user.id === own ? [handover('1', 'c-own')]
      // The staff member keeps the receiving box of handover 3; handover 4 is not theirs to decide.
      : [{ ...handover('2', 'c-staff'), canDecide: false }, handover('3', 'c-other'), { ...handover('4', 'c-other'), canDecide: false }];
    if (path === '/treasury/expense-categories') { if (user.role === 'EMPLOYEE') throw new PcReadError(403, 'FORBIDDEN', 'Access denied'); return []; }
    if (path === '/treasury/reports/balances') return { boxes: [box('c-own', own), box('main', null, 'BRANCH_CASH')], nativeTotals: { USD: '240.00', LBP: '0' } };
    if (path === '/sales-returns/counts') return { pendingRequests: 0, awaitingReview: 0, total: 0 };
    if (path === '/treasury/shortages') return [];
    if (path === '/treasury/badges') return { pendingHandovers: 2, unclosedDays: 1, chequesDueSoon: 3 };
    if (path.startsWith('/treasury/cheques')) return [];
    if (path.startsWith('/reports/finance/profit-loss')) return { currency: 'USD', costBasis: 'ACTUAL', summary: { netSales: '0.00', costOfGoods: '0.00', grossProfit: '0.00', expenses: '0.00', netProfit: '0.00' } };
    return { data: {} };
  });
});
const run = () => pushFigures(state, relay, Infinity, deps as unknown as FigureDependencies, false);

describe('funds box figures', () => {
  it('adds an admin summary per branch and one my-cash figure per paired user and branch in scope', () => {
    const tasks = figureTasks(['branch'], false, [{ userId: own, branchId: 'branch' }, { userId: own, branchId: 'branch' }, { userId: own, branchId: 'elsewhere' }]);
    expect(tasks.filter(task => task.entity === 'treasury_summary')).toEqual([{ entity: 'treasury_summary', branchId: 'branch' }]);
    expect(tasks.filter(task => task.entity === 'my_cash')).toEqual([{ entity: 'my_cash', branchId: 'branch', userId: own }]);
  });

  it('adds no funds box figures while the relay cannot keep user records apart', async () => {
    expect(figureTasks(['branch'], false, null).map(task => task.entity)).not.toContain('my_cash');
    state.userRecordsSupported = false;
    await run();
    expect(deps.owners).not.toHaveBeenCalled();
    expect(records().map(record => record.entity)).not.toContain('treasury_summary');
  });

  it('reads my cash as its own user and marks the record as theirs', async () => {
    await run();
    const mine = records().find(record => record.entity === 'my_cash' && record.userId === own);
    expect(mine).toMatchObject({ branchId: 'branch', minRole: null, userId: own, data: { userId: own, updatedAt: '2027-01-04T10:00:00.000Z' } });
    expect(mine.data.response.boxes.map((b: { id: string }) => b.id)).toEqual(['c-own']);
    expect(mine.data.response.pendingHandovers.map((h: { id: string }) => h.id)).toEqual(['1']);
    expect(mine.data.response.canRecordExpense).toBe(true);
    expect(deps.read).toHaveBeenCalledWith('/treasury/boxes', 'branch', { id: own, role: 'ACCOUNTANT' }, Infinity);
    const theirs = records().find(record => record.entity === 'my_cash' && record.userId === staff);
    expect(theirs.data.response.canRecordExpense).toBe(false);
    // Pairing hides an accountant behind EMPLOYEE, so each user's own figure carries the PC role.
    expect([mine.data.userRole, theirs.data.userRole]).toEqual(['ACCOUNTANT', 'EMPLOYEE']);
    expect(JSON.stringify(theirs)).not.toContain('c-own');
  });

  it('keeps the branch summary for admins, from the balances report, badges and handovers', async () => {
    await run();
    const summary = records().find(record => record.entity === 'treasury_summary');
    expect(summary).toMatchObject({ minRole: 'ADMIN', branchId: 'branch' });
    expect(summary).not.toHaveProperty('userId');
    expect(summary.data.response).toMatchObject({ pendingHandovers: 2, unclosedDays: 1, nativeTotals: { USD: '240.00' } });
    expect(summary.data.response.waiting.map((h: { id: string; senderName: string }) => [h.id, h.senderName])).toEqual([['1', 'Rami'], ['2', 'Rami']]);
    expect(summary.data.response).not.toHaveProperty('chequesDueSoon');
    expect(JSON.stringify(summary)).not.toContain('baseUsd');
  });

  it('skips a figure whose user is no longer active', async () => {
    deps.user.mockResolvedValue(null);
    await run();
    expect(records().some(record => record.entity === 'my_cash')).toBe(false);
  });
});

describe('handovers a non-admin may decide', () => {
  it('puts in my cash the handovers this user may decide, never their own', async () => {
    await run();
    const theirs = records().find(record => record.entity === 'my_cash' && record.userId === staff);
    expect(theirs.data.response.toDecide.map((h: { id: string; canDecide: boolean }) => [h.id, h.canDecide])).toEqual([['3', true]]);
    expect(theirs.data.response.pendingHandovers.map((h: { id: string }) => h.id)).toEqual(['2']);
    const mine = records().find(record => record.entity === 'my_cash' && record.userId === own);
    expect(mine.data.response.toDecide).toEqual([]);
  });
});

describe('funds box figures right after a phone money action (2.10.2)', () => {
  const now = (touched = [{ userId: staff, branchId: 'branch' }]) =>
    pushMoneyFigures(state, relay, touched, Infinity, deps as unknown as FigureDependencies);

  it("sends the taker's own cash and the branch summary at once, without waiting for the 15-minute pass", async () => {
    // The full pass ran a minute ago: pushFigures itself would skip now.
    state = { ...state, figureSnapshots: { hashes: {}, lastAt: '2027-01-04T09:59:00Z', lastSeq: '10', lastDate: '2027-01-04' } } as never;
    deps.figureState.mockResolvedValue(state.figureSnapshots);
    await now([{ userId: staff, branchId: 'branch' }, { userId: staff, branchId: 'branch' }]);
    expect(records().map(record => [record.entity, record.userId ?? null])).toEqual([['my_cash', staff], ['treasury_summary', null]]);
    expect(records()[0].data.response.boxes.map((b: { id: string }) => b.id)).toEqual(['c-staff']);
    expect(records()[1].minRole).toBe('ADMIN');
    // The hashes are saved, so the next full pass does not send the same figures again.
    const saved = deps.save.mock.calls.at(-1)![0].figureSnapshots;
    expect(Object.keys(saved.hashes).sort()).toEqual(['my_cash|branch|user-staff', 'treasury_summary|branch']);
    expect(saved.lastAt).toBe('2027-01-04T09:59:00Z');
  });

  it('sends nothing when the figures did not change, and nothing on an old relay', async () => {
    deps.figureState.mockImplementation(async () => state.figureSnapshots);
    await now();
    relay.request.mockClear();
    await now();
    expect(records()).toEqual([]);
    state = { ...state, userRecordsSupported: false } as SyncWorkerState;
    await pushMoneyFigures(state, relay, [{ userId: own, branchId: 'branch' }], Infinity, deps as unknown as FigureDependencies);
    expect(relay.request).not.toHaveBeenCalled();
  });
});
