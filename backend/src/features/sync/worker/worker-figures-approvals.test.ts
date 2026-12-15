import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncWorkerState } from '@prisma/client';
import { figureTasks, pushFigures, type FigureDependencies } from './worker-figures';

let state: SyncWorkerState;
const deps = { now: () => new Date('2027-01-04T10:00:00Z'), date: () => '2027-01-04', scope: vi.fn(), save: vi.fn(), admin: vi.fn(),
  read: vi.fn(), user: vi.fn(), owners: vi.fn() };
const relay = { request: vi.fn() };
const records = () => relay.request.mock.calls.filter(([path]) => path === '/records').flatMap(([, body]) => body.records);

beforeEach(() => {
  vi.resetAllMocks();
  state = { lastPushedSeq: '10', figureSnapshots: {}, userRecordsSupported: true,
    openingStart: new Date('1970-01-01T07:00Z'), openingEnd: new Date('1970-01-01T22:00Z') } as SyncWorkerState;
  deps.scope.mockResolvedValue({ branchIds: ['branch'] });
  deps.admin.mockResolvedValue({ id: 'admin', role: 'ADMIN' });
  deps.user.mockImplementation(async (id: string) => ({ id, role: 'EMPLOYEE' }));
  deps.owners.mockResolvedValue([]);
  deps.save.mockImplementation(async (data) => { state = { ...state, ...data }; return state; });
  deps.read.mockImplementation(async (path: string) => {
    if (path === '/sales-returns/counts') return { pendingRequests: 2, awaitingReview: 1, total: 9, secret: 'x' };
    if (path === '/treasury/shortages') return [{ id: 's1', user: { fullName: 'Rami' }, branch: { name: 'Main' }, currency: 'USD', amount: '5.00',
      source: 'CLOSING', reason: 'Counted short', createdAt: '2027-01-03T18:00:00Z', unitCost: '1' }];
    if (path === '/treasury/reports/balances') return { boxes: [], nativeTotals: {} };
    if (path === '/treasury/badges') return { pendingHandovers: 0, unclosedDays: 0, chequesDueSoon: 0 };
    if (path === '/treasury/handovers' || path.startsWith('/treasury/cheques') || path === '/treasury/expense-categories') return [];
    if (path.startsWith('/reports/finance/profit-loss')) return { currency: 'USD', costBasis: 'ACTUAL', summary: { netSales: '0.00', costOfGoods: '0.00', grossProfit: '0.00', expenses: '0.00', netProfit: '0.00' } };
    return { data: {} };
  });
});
const run = () => pushFigures(state, relay, Infinity, deps as unknown as FigureDependencies, false);

describe('approvals figure', () => {
  it('is an admin-only figure per branch', async () => {
    expect(figureTasks(['branch'], false, []).filter((task) => task.entity === 'approvals')).toEqual([{ entity: 'approvals', branchId: 'branch' }]);
    await run();
    const figure = records().find((record) => record.entity === 'approvals');
    expect(figure).toMatchObject({ branchId: 'branch', minRole: 'ADMIN' });
    expect(figure).not.toHaveProperty('userId');
  });

  it('carries the PC return counts and the open shortages, read-only, and nothing else', async () => {
    await run();
    const { response } = records().find((record) => record.entity === 'approvals').data;
    expect(response.returns).toEqual({ pendingRequests: 2, awaitingReview: 1, total: 9 });
    expect(response.shortages).toEqual([{ id: 's1', userName: 'Rami', branchName: 'Main', currency: 'USD', amount: '5.00', source: 'CLOSING', reason: 'Counted short', createdAt: '2027-01-03T18:00:00Z' }]);
    expect(JSON.stringify(response)).not.toMatch(/secret|unitCost/);
  });

  it('is read as the admin, never as a staff user', async () => {
    await run();
    const readers = deps.read.mock.calls.filter(([path]) => path === '/sales-returns/counts' || path === '/treasury/shortages').map(([, , user]) => user.role);
    expect(readers.length).toBeGreaterThan(0);
    expect(new Set(readers)).toEqual(new Set(['ADMIN']));
  });
});
