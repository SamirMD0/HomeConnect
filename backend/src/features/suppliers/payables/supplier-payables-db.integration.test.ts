import { branchFixture } from "../../../test/branch-fixture";
import { isIsolatedTestDatabase } from '../../../test/database';
import { Prisma, PrismaClient } from '@prisma/client';
import { SupplierStatementService } from '../statement/supplier-statement.service';
import { SupplierTransactionsService } from '../transactions/supplier-transactions.service';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { SupplierPayablesService } from './supplier-payables.service';
import { SupplierPurchasesService } from '../purchases/supplier-purchases.service';
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { deleteTreasuryRowsFor, fundTestCustody } from '../../../test/treasury-cleanup';
const phase3bScope = async () => ({ mode: 'single' as const, branchIds: [await branchFixture(db)] });



const describeDb = process.env.RUN_SUPPLIER_PURCHASE_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const db = new PrismaClient();

describeDb('supplier payable database invariants', () => {
  afterAll(() => db.$disconnect());
  it('derives partial FIFO payment/credit settlement while leaving source transactions byte-for-byte unchanged', async () => {
    const userId = randomUUID();
    const supplierId = randomUUID();
    await db.user.create({ data: { id: userId, username: `aging-${userId}`, fullName: 'Aging Admin', role: 'ADMIN', password: 'unused-test-password-hash' } });
    await db.supplier.create({ data: { branchId: await branchFixture(db), id: supplierId, name: 'Aging Test Supplier', phone: `aging-${supplierId}`, createdById: userId } });
    try {
      for (const [amount, dueDate, type, direction] of [
        ['100', '2026-08-01', 'SUPPLIER_DEBT', 'INCREASE_OWED'], ['100', '2026-09-20', 'SUPPLIER_DEBT', 'INCREASE_OWED'],
        ['40', null, 'SUPPLIER_DEBT', 'INCREASE_OWED'], ['60', null, 'SUPPLIER_PAYMENT', 'DECREASE_OWED'],
        ['70', null, 'SUPPLIER_CREDIT', 'DECREASE_OWED'],
      ] as const) await db.supplierTransaction.create({ data: { branchId: await branchFixture(db), supplierId, amount, baseAmount: amount, type, direction,
        transactionDate: businessDateToPrisma('2026-08-01'), dueDate: dueDate ? businessDateToPrisma(dueDate) : null,
        description: 'FIFO fixture', createdById: userId,
      } });
      const before = await db.supplierTransaction.findMany({ where: { supplierId }, orderBy: { id: 'asc' } });
      const report = await SupplierPayablesService.get('2026-09-14', await phase3bScope());
      const position = report.suppliers.find((s) => s.supplier.id === supplierId);
      expect(position).toMatchObject({ totalPayables: '110.00', ledgerBalance: '110.00', independentlyComputedLedgerBalance: '110.00', difference: '0.00' });
      expect(report.rows.filter((r) => r.supplier.id === supplierId).map((r) => [r.status, r.remainingAmount])).toEqual([['DUE_SOON', '70.00'], ['UNSCHEDULED', '40.00']]);
      expect(await db.supplierTransaction.findMany({ where: { supplierId }, orderBy: { id: 'asc' } })).toEqual(before);
      await db.supplierTransaction.update({ where: { id: before.find((r) => r.type === 'SUPPLIER_CREDIT')!.id }, data: { status: 'REMOVED', removedAt: new Date(), removedById: userId, removedReason: 'Test removal' } });
      expect((await SupplierPayablesService.get('2026-09-14', await phase3bScope())).suppliers.find((s) => s.supplier.id === supplierId)?.ledgerBalance).toBe('180.00');
    } finally {
      await db.supplierTransaction.deleteMany({ where: { supplierId } });
      await db.supplier.delete({ where: { id: supplierId } });
      await db.user.delete({ where: { id: userId } });
    }
  }, 30_000);

  it('persists purchase due dates and protects them in idempotent replay without changing payment amounts', async () => {
    const userId = randomUUID();
    const supplierId = randomUUID();
    const taxRateId = randomUUID();
    const taxProfileId = randomUUID();
    await db.user.create({ data: { id: userId, username: `due-${userId}`, fullName: 'Due Admin', role: 'ADMIN', password: 'unused-test-password-hash' } });
    const branchId = await branchFixture(db);
    await db.supplier.create({ data: { branchId, id: supplierId, name: 'Due Test Supplier', phone: `due-${supplierId}`, createdById: userId } });
    try {
      await db.taxRate.create({ data: { id: taxRateId, code: `DUE_ZERO_${taxRateId}`, name: 'Due date test zero rate', nameAr: 'اختبار', ratePercent: '0.000', effectiveFrom: new Date('2020-01-01T00:00:00.000Z'), createdById: userId } });
      await db.taxProfile.create({ data: { id: taxProfileId, code: `DUE_ZERO_${taxProfileId}`, name: 'Due date test zero profile', nameAr: 'اختبار', taxRateId } });
      const input = { idempotencyKey: randomUUID(), transactionDate: todayInBusinessTimezone(), dueDate: '2030-01-01',
        description: 'Scheduled supplier purchase', receiveStock: false, paidAmount: '50.00',
        lines: [{ kind: 'MANUAL' as const, description: 'Supplier service', amount: '100.00', taxProfileId }],
      };
      await fundTestCustody({ branchId, userId, amount: '50' });
      const first = await SupplierPurchasesService.create(supplierId, input, { userId, role: 'ADMIN' }, {}, await phase3bScope());
      expect(first.dueDate).toBe('2030-01-01');
      const replay = await SupplierPurchasesService.create(supplierId, input, { userId, role: 'ADMIN' }, {}, await phase3bScope());
      expect(replay.id).toBe(first.id);
      await expect(SupplierPurchasesService.create(supplierId, { ...input, dueDate: '2030-01-02' }, { userId, role: 'ADMIN' }, {}, await phase3bScope())).rejects.toThrow();
      const payment = await db.supplierTransaction.findFirstOrThrow({ where: { supplierId, type: 'SUPPLIER_PAYMENT' } });
      expect(payment.amount.toFixed(2)).toBe('50.00');
      expect(payment.dueDate).toBeNull();
      expect(await db.supplierTransaction.count({ where: { supplierId } })).toBe(2);
    } finally {
      await db.supplierAudit.deleteMany({ where: { supplierId } });
      await db.supplierPurchaseLine.deleteMany({ where: { supplierTransaction: { supplierId } } });
      await db.supplierTransaction.deleteMany({ where: { supplierId } });
      await db.supplier.delete({ where: { id: supplierId } });
      await db.taxProfile.delete({ where: { id: taxProfileId } });
      await db.taxRate.delete({ where: { id: taxRateId } });
      await deleteTreasuryRowsFor(db, { userIds: [userId] });
      await db.adminVerificationLog.deleteMany({ where: { userId } });
      await db.user.delete({ where: { id: userId } });
    }
  }, 30_000);
});

describeDb('supplier statement against the ledger registers', () => {
  const statementDb = new PrismaClient();
  afterAll(() => statementDb.$disconnect());
  it('closes on the same figures as the bills and payments filtered to the same supplier and dates', async () => {
    const userId = randomUUID();
    const supplierId = randomUUID();
    const branchId = await branchFixture(statementDb);
    await statementDb.user.create({ data: { id: userId, username: `statement-${userId}`, fullName: 'Statement Admin', role: 'ADMIN', password: 'unused-test-password-hash' } });
    await statementDb.supplier.create({ data: { branchId, id: supplierId, name: 'Statement Test Supplier', phone: `stm-${supplierId}`, createdById: userId } });
    try {
      // Twelve bills, so the register has more than one page of ten.
      const entries = [
        ...Array.from({ length: 12 }, () => ['10.00', '2026-08-10', 'SUPPLIER_DEBT'] as const),
        ['25.00', '2026-08-11', 'SUPPLIER_PAYMENT'] as const, ['5.00', '2026-08-12', 'SUPPLIER_CREDIT'] as const,
        ['40.00', '2026-07-01', 'SUPPLIER_DEBT'] as const, ['15.00', '2026-07-02', 'SUPPLIER_PAYMENT'] as const,
      ];
      for (const [amount, day, type] of entries) await statementDb.supplierTransaction.create({ data: {
        branchId, supplierId, amount, baseAmount: amount, type, direction: type === 'SUPPLIER_DEBT' ? 'INCREASE_OWED' : 'DECREASE_OWED',
        transactionDate: businessDateToPrisma(day), description: 'Statement fixture', createdById: userId,
      } });
      const scope = { mode: 'single' as const, branchIds: [branchId] };
      const range = { from: '2026-08-01', to: '2026-08-31' };
      const statement = await SupplierStatementService.get(supplierId, range, scope);
      const register = (type?: 'SUPPLIER_DEBT' | 'SUPPLIER_PAYMENT') => SupplierTransactionsService.ledger(
        { supplierId, type, dateFrom: range.from, dateTo: range.to, includeRemoved: false, page: 1, pageSize: 10, sortBy: 'transactionDate', sortOrder: 'desc' }, scope);
      const [bills, payments, all] = [await register('SUPPLIER_DEBT'), await register('SUPPLIER_PAYMENT'), await register()];

      const moved = (type: string) => statement.entries.filter((entry) => entry.type === type)
        .reduce((sum, entry) => sum.plus(entry.balanceEffect), new Prisma.Decimal(0)).abs().toFixed(2);
      expect(bills.pagination).toMatchObject({ total: 12, totalPages: 2 });
      expect(bills.summary.totalOwed).toBe('120.00');
      expect(moved('SUPPLIER_DEBT')).toBe(bills.summary.totalOwed);
      expect(payments.summary.totalPaid).toBe('25.00');
      expect(moved('SUPPLIER_PAYMENT')).toBe(payments.summary.totalPaid);
      expect(all.summary.balance).toBe('90.00');
      expect(statement.openingBalance).toBe('25.00');
      // Removed entries can be listed, in either currency, but no total counts them.
      for (const [type, amount, currency] of [['SUPPLIER_PAYMENT', '7.00', 'USD'], ['SUPPLIER_CREDIT', '3.00', 'USD'], ['SUPPLIER_DEBT', '900000', 'LBP']] as const) {
        await statementDb.supplierTransaction.create({ data: {
          branchId, supplierId, amount, baseAmount: '7.00', currency, type, status: 'REMOVED', direction: type === 'SUPPLIER_DEBT' ? 'INCREASE_OWED' : 'DECREASE_OWED',
          transactionDate: businessDateToPrisma('2026-08-13'), description: 'Removed fixture', createdById: userId,
        } });
      }
      const withRemoved = await SupplierTransactionsService.ledger(
        { supplierId, dateFrom: range.from, dateTo: range.to, includeRemoved: true, page: 1, pageSize: 100, sortBy: 'transactionDate', sortOrder: 'desc' }, scope);
      expect(withRemoved.items).toHaveLength(17);
      expect(withRemoved.summary).toEqual(all.summary);
      expect(new Prisma.Decimal(statement.closingBalance).minus(statement.openingBalance).toFixed(2)).toBe(all.summary.balance);
    } finally {
      await statementDb.supplierTransaction.deleteMany({ where: { supplierId } });
      await statementDb.supplier.delete({ where: { id: supplierId } });
      await statementDb.user.delete({ where: { id: userId } });
    }
  }, 30_000);
});
