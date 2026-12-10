import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { ledgerAccountId } from '../features/accounting/chart-seed';
import {retrySerializableTransaction} from '../features/financial/infrastructure/transaction';

export const accountingDbEnabled = process.env.RUN_ACCOUNTING_DB_TESTS === '1' || process.env.RUN_TREASURY_DB_TESTS === '1';
export async function withAccountingFixture(check: (tx: Prisma.TransactionClient, f: { actorId: string; branchId: string; cashUsdId: string; cashLbpId: string }) => Promise<void>, enable = false) {
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || url.port !== '55432' || url.pathname !== '/homeconnect_ci_phase4_phase5_phase6') throw new Error('Accounting fixtures require the disposable phase4 database');
  const db = new PrismaClient();
  const rollback = new Error('rollback accounting fixture');
  try {
    await retrySerializableTransaction(()=>db.$transaction(async tx => {
      const user = await tx.user.create({ data: { username: `accounting_${randomUUID()}`, password: 'unused synthetic account', fullName: 'Accounting admin', role: 'ADMIN' } });
      const branch = await tx.branch.create({ data: { code: `AC_${randomUUID()}`, name: 'Accounting fixture', createdById: user.id } });
      const cashUsd = await tx.cashBox.create({ data: { branchId: branch.id, name: 'USD', kind: 'BRANCH_CASH', currency: 'USD' } });
      const cashLbp = await tx.cashBox.create({ data: { branchId: branch.id, name: 'LBP', kind: 'BRANCH_CASH', currency: 'LBP' } });
      // Valuation pools are shop-wide cursors; other suites may have advanced them
      // in this shared database. Reseed them from current state inside this
      // rolled-back transaction so cent allocations are deterministic.
      await tx.accountingValuationPool.deleteMany({});
      if (enable) {
        const opening = await tx.journalEntry.create({ data: { number: 'JV-2027-000001', entryDate: new Date('2027-01-01T00:00:00Z'), sourceType: 'OPENING', sourceId: '1', sourceEvent: 'POST', kind: 'OPENING', memo: 'Synthetic opening / افتتاحي تجريبي', createdById: user.id,
          lines: { create: [
            { accountId: ledgerAccountId('101401'), branchId: branch.id, side: 'DEBIT', amountUsd: '1', currency: 'USD', nativeAmount: '1', exchangeRate: '1', description: 'Synthetic / تجريبي' },
            { accountId: ledgerAccountId('101301'), branchId: branch.id, side: 'CREDIT', amountUsd: '1', currency: 'USD', nativeAmount: '1', exchangeRate: '1', description: 'Synthetic / تجريبي' },
          ] } } });
        await tx.accountingSettings.update({ where: { id: 1 }, data: { homeBranchId: branch.id, openingEntryId: opening.id, enabledAt: new Date() } });
        await tx.journalSequence.create({ data: { year: 2027, lastNumber: 1 } });
      }
      await check(tx,{ actorId: user.id, branchId: branch.id, cashUsdId: cashUsd.id, cashLbpId: cashLbp.id });
      await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
      throw rollback;
    }, { isolationLevel: 'Serializable', timeout: 60000 }).catch(error => { if (error !== rollback) throw error; }),{maxRetries:8});
  } finally { await db.$disconnect(); }
}
