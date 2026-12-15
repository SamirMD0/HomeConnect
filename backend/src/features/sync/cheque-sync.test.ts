import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncWorkerState } from '@prisma/client';

const mocks = vi.hoisted(() => ({
  db: {
    $transaction: vi.fn(), $executeRaw: vi.fn(),
    syncChange: { findMany: vi.fn(), findFirst: vi.fn() },
    cheque: { findFirst: vi.fn() },
  },
}));
vi.mock('../../lib/prisma', () => ({ prisma: mocks.db }));
vi.mock('../treasury/treasury-reads', () => ({ voucherDetail: vi.fn() }));
vi.mock('../service/products/products.service', () => ({ ProductsService: {} }));
vi.mock('../../services/customers.service', () => ({ CustomersService: {} }));
vi.mock('../sales/sales-orders/sales-orders.service', () => ({ SalesOrdersService: {} }));
vi.mock('../suppliers/suppliers/suppliers.service', () => ({ SuppliersService: {} }));
vi.mock('../suppliers/purchases/supplier-purchases.service', () => ({ SupplierPurchasesService: {} }));
vi.mock('../suppliers/transactions/supplier-transactions.service', () => ({ SupplierTransactionsService: {} }));
vi.mock('../suppliers/receipts/receipts.service', () => ({ getUnlinkedBill: vi.fn() }));
vi.mock('../categories/categories.service', () => ({ CategoriesService: {} }));
vi.mock('../inventory/inventory.service', () => ({ InventoryService: {} }));
vi.mock('../financial/customer-summary/customer-financial-summary.service', () => ({ CustomerFinancialSummaryService: {} }));

import { Prisma } from '@prisma/client';
import { buildSyncRecord, readChanges } from './sync-feed.service';
import { figureTasks, pushFigures, type FigureDependencies } from './worker/worker-figures';

const scope = { mode: 'all' as const, branchIds: ['branch-a'] };
const change = (seq: number, entity: string, entityId: string, op = 'upsert') => ({
  seq: BigInt(seq), entity, entityId, branchId: 'branch-a', op, changedAt: new Date(),
});
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const row = {
  id: 'cheque-1', branchId: 'branch-a', branch: { name: 'Main' }, direction: 'IN', number: '000123', bankName: 'Synthetic Bank',
  partyName: 'Drawer', issueDate: date('2027-01-04'), dueDate: date('2027-01-08'), amount: new Prisma.Decimal('250'), currency: 'USD',
  status: 'ON_HAND', customer: { id: 'cust-1', name: 'Customer One' }, supplier: null, paymentId: 'pay-1', bankBoxId: null,
  photos: [{ side: 'FRONT' }], createdBy: { fullName: 'Rami' }, createdAt: new Date('2027-01-04T09:00:00Z'),
  history: [{ toStatus: 'ON_HAND', businessDate: date('2027-01-04'), reason: null }],
  duplicateKey: 'synthetic bank\n000123', walletBoxId: 'wallet', depositVoucherId: null, createdById: 'staff',
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.$transaction.mockImplementation(async (operation: (tx: unknown) => unknown) => operation(mocks.db));
  mocks.db.syncChange.findFirst.mockResolvedValue(null);
  mocks.db.cheque.findFirst.mockResolvedValue(row);
});

describe('cheque records', () => {
  it('copies a cheque for admins only, with its party, dates, amount, status and which photo sides exist', async () => {
    const record = await buildSyncRecord(change(1, 'cheque', 'cheque-1'), scope);
    expect(mocks.db.cheque.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'cheque-1', branchId: { in: ['branch-a'] } } }));
    expect(record).toMatchObject({ entity: 'cheque', branchId: 'branch-a', minRole: 'ADMIN', op: 'upsert', data: {
      number: '000123', bankName: 'Synthetic Bank', dueDate: '2027-01-08', issueDate: '2027-01-04', amount: '250.00', currency: 'USD',
      status: 'ON_HAND', direction: 'IN', customer: { id: 'cust-1', name: 'Customer One' }, photos: { front: true, back: false },
      lastChange: { status: 'ON_HAND', businessDate: '2027-01-04' } } });
    expect(record).not.toHaveProperty('userId');
    const data = JSON.stringify(record);
    for (const hidden of ['duplicateKey', 'walletBoxId', 'createdById', 'filename', 'profit']) expect(data).not.toContain(hidden);
  });

  it('marks a removed or out-of-scope cheque tombstone admin only too', async () => {
    mocks.db.syncChange.findMany.mockResolvedValue([change(1, 'cheque', 'cheque-1', 'delete'), change(2, 'cheque', 'cheque-2')]);
    mocks.db.cheque.findFirst.mockResolvedValueOnce(null);
    const feed = await readChanges(0, 500, scope, { system: true });
    expect(feed.records).toEqual([
      { entity: 'cheque', id: 'cheque-1', branchId: 'branch-a', minRole: 'ADMIN', op: 'delete' },
      { entity: 'cheque', id: 'cheque-2', branchId: 'branch-a', minRole: 'ADMIN', op: 'delete' },
    ]);
  });
});

describe('cheque sync migration', () => {
  const sql = fs.readFileSync(path.resolve('backend/prisma/migrations/20261215100000_cheque_photos_mobile_sync/migration.sql'), 'utf8');
  const body = (name: string) => sql.split(`CREATE FUNCTION ${name}()`)[1].split('$$;')[0];
  it('logs every cheque insert, update and delete as a cheque change in its branch', () => {
    expect(sql).toContain('AFTER INSERT OR UPDATE OR DELETE ON cheques FOR EACH ROW EXECUTE FUNCTION sync_capture_cheques()');
    const capture = body('sync_capture_cheques');
    expect(capture.indexOf('pg_advisory_xact_lock_shared(74103, 1)')).toBeLessThan(capture.indexOf('INSERT INTO sync_changes'));
    expect(capture).toContain("VALUES ('cheque', r.\"id\", r.\"branchId\"");
  });
  it('re-sends a cheque when one of its photos is added or removed, and keeps business data untouched', () => {
    expect(sql).toContain('AFTER INSERT OR DELETE ON cheque_photos FOR EACH ROW EXECUTE FUNCTION sync_capture_cheque_photos()');
    const capture = body('sync_capture_cheque_photos');
    expect(capture).toContain("SELECT 'cheque', c.id, c.\"branchId\", 'upsert' FROM cheques c WHERE c.id = cheque_id");
    expect(sql.replace(/--[^\n]*/g, '')).not.toMatch(/\b(?:DROP|RENAME|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i);
    expect(sql).toContain('CREATE UNIQUE INDEX "cheque_photos_chequeId_side_key"');
  });
  it("re-sends a party's open cheques when the customer or supplier is renamed, and only then", () => {
    for (const table of ['customers', 'suppliers'])
      expect(sql).toMatch(new RegExp(`AFTER UPDATE OF name ON ${table}\\s+FOR EACH ROW WHEN \\(OLD\\.name IS DISTINCT FROM NEW\\.name\\) EXECUTE FUNCTION sync_capture_cheque_party_rename\\(\\)`));
    const capture = body('sync_capture_cheque_party_rename');
    expect(capture.indexOf('pg_advisory_xact_lock_shared(74103, 1)')).toBeLessThan(capture.indexOf('INSERT INTO sync_changes'));
    expect(capture).toContain(`(CASE WHEN TG_TABLE_NAME = 'customers' THEN c."customerId" ELSE c."supplierId" END) = NEW.id`);
    expect(capture).toContain("c.status IN ('ON_HAND', 'DEPOSITED', 'ISSUED')");
  });
});

describe('owner money view figures', () => {
  let state: SyncWorkerState;
  const deps = { now: () => new Date('2027-01-04T10:00:00Z'), date: () => '2027-01-04', scope: vi.fn(), save: vi.fn(), admin: vi.fn(),
    read: vi.fn(), user: vi.fn(), owners: vi.fn() };
  const relay = { request: vi.fn() };
  const records = () => relay.request.mock.calls.filter(([p]) => p === '/records').flatMap(([, b]) => b.records);
  const box = (id: string, kind: string, balance: string, owner: string | null) => ({ id, name: id, kind, currency: 'USD', ownerUserId: owner, balance,
    reservedAmount: '0.00', spendableBalance: balance, notCountedYet: false, isActive: true, ownerUser: owner ? { fullName: owner } : null });
  const cheque = (id: string, dueDate: string) => ({ id, direction: 'IN', number: id, bankName: 'Bank', partyName: 'Drawer', dueDate: `${dueDate}T00:00:00.000Z`,
    amount: '250.00', currency: 'USD', status: 'ON_HAND', customer: { name: 'Customer One' }, supplier: null, history: [], branch: { name: 'Main' } });
  beforeEach(() => {
    state = { lastPushedSeq: '10', figureSnapshots: {}, userRecordsSupported: true,
      openingStart: new Date('1970-01-01T07:00Z'), openingEnd: new Date('1970-01-01T22:00Z') } as SyncWorkerState;
    deps.scope.mockResolvedValue({ branchIds: ['branch'] });
    deps.admin.mockResolvedValue({ id: 'admin', role: 'ADMIN' });
    deps.user.mockImplementation(async (id: string) => ({ id, role: 'EMPLOYEE' }));
    deps.owners.mockResolvedValue([{ userId: 'staff', branchId: 'branch' }]);
    deps.save.mockImplementation(async data => { state = { ...state, ...data }; return state; });
    deps.read.mockImplementation(async (url: string, _branch: string, user: { role: string }) => {
      const admin = user.role === 'ADMIN';
      if (url === '/treasury/reports/balances') return { boxes: [box('Rami', 'CUSTODY', '75.00', 'Rami'), box('Nour', 'CUSTODY', '0.00', 'Nour'),
        box('main', 'BRANCH_CASH', '900.00', null)], nativeTotals: { USD: '975.00' } };
      if (url === '/sales-returns/counts') return { pendingRequests: 0, awaitingReview: 0, total: 0 };
      if (url === '/treasury/shortages') return [];
      if (url === '/treasury/badges') return { pendingHandovers: 0, unclosedDays: 0 };
      if (url === '/treasury/handovers') return [];
      if (url === '/treasury/boxes') return admin ? [] : [box('mine', 'CUSTODY', '10.00', 'staff')];
      if (url === '/treasury/expense-categories') return [];
      if (url === '/treasury/cheques?view=DUE_WEEK') { if (!admin) throw new Error('admin only'); return [cheque('due', '2027-01-08')]; }
      if (url === '/treasury/cheques?view=OVERDUE') { if (!admin) throw new Error('admin only'); return [cheque('late', '2027-01-01')]; }
      if (url === '/reports/finance/profit-loss?period=today') { if (!admin) throw new Error('admin only');
        return { currency: 'USD', costBasis: 'ACTUAL', summary: { netSales: '1200.00', costOfGoods: '800.00', grossProfit: '400.00', expenses: '50.00', netProfit: '350.00' },
          rows: [{ key: 'grossProfit' }], details: [{ id: 'secret-line' }] }; }
      return { data: {} };
    });
  });
  const run = () => pushFigures(state, relay, Infinity, deps as unknown as FigureDependencies, false);

  it('adds one owner_today figure per branch, only with the relay the funds box needs', () => {
    expect(figureTasks(['a', 'b'], false, []).filter(task => task.entity === 'owner_today')).toEqual([
      { entity: 'owner_today', branchId: 'a' }, { entity: 'owner_today', branchId: 'b' }]);
    expect(figureTasks(['a'], false, null).map(task => task.entity)).not.toContain('owner_today');
  });

  it('sends cheques due and overdue, and staff holding cash, in the admin-only branch summary', async () => {
    await run();
    const summary = records().find(record => record.entity === 'treasury_summary');
    expect(summary.minRole).toBe('ADMIN');
    expect(summary.data.response.chequesDueWeek).toEqual([{ id: 'due', direction: 'IN', number: 'due', bankName: 'Bank', partyName: 'Customer One',
      dueDate: '2027-01-08', amount: '250.00', currency: 'USD', status: 'ON_HAND' }]);
    expect(summary.data.response.chequesOverdue.map((c: { id: string }) => c.id)).toEqual(['late']);
    expect(summary.data.response.cashHolders).toEqual([{ boxId: 'Rami', userName: 'Rami', currency: 'USD', balance: '75.00' }]);
    expect(deps.read).toHaveBeenCalledWith('/treasury/cheques?view=DUE_WEEK', 'branch', { id: 'admin', role: 'ADMIN' }, Infinity);
  });

  it("takes today's sales and profit from the PC's management P&L summary, for admins only", async () => {
    await run();
    const today = records().find(record => record.entity === 'owner_today');
    expect(today).toMatchObject({ minRole: 'ADMIN', branchId: 'branch' });
    expect(today).not.toHaveProperty('userId');
    expect(today.data.response).toEqual({ currency: 'USD', netSales: '1200.00', costOfGoods: '800.00', grossProfit: '400.00', expenses: '50.00',
      netProfit: '350.00', estimated: false });
    expect(JSON.stringify(today)).not.toContain('secret-line');
  });

  it('never puts a cheque, cash holder or profit into a record a staff phone may receive', async () => {
    await run();
    const open = records().filter(record => record.minRole !== 'ADMIN');
    expect(open.map(record => record.entity).sort()).toEqual(['dashboard', 'dashboard', 'dashboard', 'my_cash', 'receivables_summary']);
    const text = JSON.stringify(open);
    for (const hidden of ['rofit', 'chequesDue', 'cashHolders', 'Customer One', 'netSales']) expect(text).not.toContain(hidden);
  });
});
