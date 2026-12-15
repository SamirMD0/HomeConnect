import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: {
    $transaction: vi.fn(), $executeRaw: vi.fn(),
    syncChange: { findMany: vi.fn(), findFirst: vi.fn() },
    treasuryVoucher: { findFirst: vi.fn() }, cashBox: { findFirst: vi.fn() }, expenseCategory: { findUnique: vi.fn() },
  },
  voucherDetail: vi.fn(),
}));
vi.mock('../../lib/prisma', () => ({ prisma: mocks.db }));
vi.mock('../treasury/treasury-reads', () => ({ voucherDetail: mocks.voucherDetail }));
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

import { buildSyncRecord, readChanges } from './sync-feed.service';
import { NotFoundError } from '../../lib/errors';

const scope = { mode: 'all' as const, branchIds: ['branch-a'] };
const owner = 'user-own', other = 'user-other';
const change = (seq: number, entity: string, entityId: string, branchId: string | null = 'branch-a') => ({
  seq: BigInt(seq), entity, entityId, branchId, op: 'upsert', changedAt: new Date(),
});
const detail = (id: string) => ({ id, branchId: 'branch-a', number: 'TV-1', type: 'TRANSFER', status: 'PENDING', sourceType: 'HANDOVER',
  businessDate: '2027-01-02', amount: '50.00', currency: 'USD', fromBox: { id: 'c', name: 'Me', kind: 'CUSTODY', currency: 'USD' },
  toBox: { id: null, name: 'Main cash', kind: 'BRANCH_CASH', currency: 'USD' }, reason: null, rejectReason: null, createdById: owner,
  createdAt: new Date(), confirmedAt: null, rejectedAt: null, entries: [{ boxId: 'c', amount: '-50.00' }], baseUsd: '50.00', details: { secret: true } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.$transaction.mockImplementation(async (operation: (tx: unknown) => unknown) => operation(mocks.db));
  mocks.db.syncChange.findFirst.mockResolvedValue(null);
  mocks.db.treasuryVoucher.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) =>
    ({ createdById: where.id === 'v-other' ? other : owner, createdAt: new Date() }));
  mocks.voucherDetail.mockImplementation(async (_tx: unknown, _user: string, _scope: unknown, id: string) => detail(id));
});

describe('user-scoped vouchers', () => {
  it('builds a voucher as its creator sees it, owned by the creator, without entries or details', async () => {
    const record = await buildSyncRecord(change(1, 'treasury_voucher', 'v-own'), scope);
    expect(mocks.voucherDetail).toHaveBeenCalledWith(mocks.db, owner, scope, 'v-own');
    expect(record).toMatchObject({ entity: 'treasury_voucher', userId: owner, branchId: 'branch-a', minRole: null, op: 'upsert' });
    expect(record && 'data' in record && record.data).not.toHaveProperty('entries');
    expect(record && 'data' in record && record.data).not.toHaveProperty('details');
  });

  it('drops vouchers older than 30 days and ones the creator can no longer see', async () => {
    mocks.db.treasuryVoucher.findFirst.mockResolvedValueOnce({ createdById: owner, createdAt: new Date(Date.now() - 31 * 86400000) });
    expect(await buildSyncRecord(change(1, 'treasury_voucher', 'v-old'), scope)).toBeNull();
    mocks.voucherDetail.mockRejectedValueOnce(new NotFoundError('Treasury voucher not found'));
    expect(await buildSyncRecord(change(2, 'treasury_voucher', 'v-hidden'), scope)).toBeNull();
  });

  it('leaves vouchers out entirely when the relay cannot keep them to their user', async () => {
    mocks.db.syncChange.findMany.mockResolvedValue([change(1, 'treasury_voucher', 'v-own')]);
    const feed = await readChanges(0, 500, scope, { system: true });
    expect(feed.records).toEqual([]);
    expect(mocks.voucherDetail).not.toHaveBeenCalled();
  });

  it('sends every voucher with its owner to a capable relay', async () => {
    mocks.db.syncChange.findMany.mockResolvedValue([change(1, 'treasury_voucher', 'v-own'), change(2, 'treasury_voucher', 'v-other')]);
    const feed = await readChanges(0, 500, scope, { system: true, userRecords: 'all' });
    expect(feed.records.map(record => [record.id, record.userId])).toEqual([['v-own', owner], ['v-other', other]]);
  });

  it("never gives a phone on the shop Wi-Fi another user's voucher data", async () => {
    mocks.db.syncChange.findMany.mockResolvedValue([change(1, 'treasury_voucher', 'v-own'), change(2, 'treasury_voucher', 'v-other')]);
    const feed = await readChanges(0, 500, scope, { userRecords: { userId: owner } });
    const own = feed.records.find(record => record.id === 'v-own');
    const foreign = feed.records.find(record => record.id === 'v-other');
    expect(own).toMatchObject({ op: 'upsert', userId: owner });
    expect(foreign).toEqual(expect.objectContaining({ op: 'delete' }));
    expect(foreign).not.toHaveProperty('data');
  });
});

describe('funds box picker records', () => {
  it('sends boxes without balances, keepers by name', async () => {
    mocks.db.cashBox.findFirst.mockResolvedValue({ id: 'box', branchId: 'branch-a', name: 'Main cash', currency: 'USD', kind: 'BRANCH_CASH',
      ownerUserId: null, isActive: true, keepers: [{ userId: owner, user: { fullName: 'Rami' } }] });
    const record = await buildSyncRecord(change(1, 'treasury_box', 'box'), scope);
    expect(record).toMatchObject({ branchId: 'branch-a', minRole: null, data: { keepers: [{ userId: owner, name: 'Rami' }] } });
    expect(record && 'data' in record && record.data).not.toHaveProperty('balance');
    expect(mocks.db.cashBox.findFirst.mock.calls[0][0].select).not.toHaveProperty('balance');
  });

  it('keeps owner-money categories for admins only', async () => {
    mocks.db.expenseCategory.findUnique.mockResolvedValueOnce({ id: 'c1', nameEn: 'Rent', nameAr: 'إيجار', kind: 'EXPENSE', isActive: true });
    expect(await buildSyncRecord(change(1, 'expense_category', 'c1', null), scope)).toMatchObject({ branchId: null, minRole: null });
    mocks.db.expenseCategory.findUnique.mockResolvedValueOnce({ id: 'c2', nameEn: 'Owner draw', nameAr: 'سحب', kind: 'OWNER_WITHDRAWAL', isActive: true });
    expect(await buildSyncRecord(change(2, 'expense_category', 'c2', null), scope)).toMatchObject({ minRole: 'ADMIN' });
  });
});
