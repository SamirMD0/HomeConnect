import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { ledgerAccountId } from '../src/features/accounting/chart-seed';

const enabled = process.env.RUN_ACCOUNTING_DB_TESTS === '1' || process.env.RUN_TREASURY_DB_TESTS === '1';
type Tx = Prisma.TransactionClient;
async function fixture(check: (tx: Tx, actor: string, branch: string) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || url.port !== '55432' || url.pathname !== '/homeconnect_ci_phase4_phase5_phase6') throw new Error('Accounting tests require their disposable loopback database');
  const db = new PrismaClient();
  const rollback = new Error('rollback accounting fixture');
  try {
    await db.$transaction(async tx => {
      const user = await tx.user.create({ data: { username: `accounting_${randomUUID()}`, password: 'unused synthetic account', fullName: 'Accounting test admin', role: 'ADMIN' } });
      const branch = await tx.branch.create({ data: { code: `AC_${randomUUID()}`, name: 'Accounting test', createdById: user.id } });
      await check(tx, user.id, branch.id);
      await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
      throw rollback;
    }, { isolationLevel: 'Serializable', timeout: 60000 }).catch(error => { if (error !== rollback) throw error; });
  } finally { await db.$disconnect(); }
}
async function refused(tx: Tx, operation: () => Promise<unknown>) {
  await tx.$executeRawUnsafe('SAVEPOINT accounting_refused');
  await expect(operation()).rejects.toThrow();
  await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT accounting_refused');
}
async function opening(tx: Tx, actor: string) {
  const id = randomUUID();
  await tx.$executeRawUnsafe(`INSERT INTO journal_entries (id,number,"entryDate","sourceType","sourceId","sourceEvent",kind,memo,"createdById") VALUES ($1::uuid,$2,'2027-01-01','SCHEMA_TEST',$1,'OPENING','OPENING','Opening / افتتاحي',$3::uuid)`, id, `JV-2027-${randomUUID().slice(0,8)}`, actor);
  return id;
}
async function line(tx: Tx, entry: string, branch: string, side: string, amountUsd: string, nativeAmount: string, account: string, currency = 'USD', rate = '1') {
  return tx.$executeRawUnsafe(`INSERT INTO journal_lines (id,"entryId","accountId","branchId",side,"amountUsd",currency,"nativeAmount","exchangeRate",description) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::numeric,$7::"Currency",$8::numeric,$9::numeric,'Schema line / قيد اختبار')`, randomUUID(), entry, ledgerAccountId(account), branch, side, amountUsd, currency, nativeAmount, rate);
}

describe.runIf(enabled)('accounting database invariants', () => {
  it('installs one disabled settings row, capture timestamp, periods and the approved chart', async () => {
    await fixture(async tx => {
      const settings = await tx.accountingSettings.findMany();
      expect(settings).toHaveLength(1);
      expect(settings[0]).toMatchObject({ id: 1, reportCurrency: 'USD', openingEntryId: null, enabledAt: null });
      expect(settings[0].captureLiveAt).toBeInstanceOf(Date);
      expect(await tx.accountingPeriod.count({ where: { year: 2027, status: 'OPEN' } })).toBe(12);
      const cash = await tx.ledgerAccount.findUniqueOrThrow({ where: { code: '530010' }, include: { parent: true } });
      expect(cash).toMatchObject({ origin: 'SHOP_SUBACCOUNT', parent: { code: '5300' }, isControl: true });
      await refused(tx, () => tx.accountingSettings.create({ data: { id: 2 } }));
      await refused(tx, () => tx.postingRule.create({ data: { systemKey: 'INVALID_PARENT', accountId: cash.parentId! } }));
    });
  });

  it('preserves one-LBP native money even when both journal sides are zero USD', async () => {
    await fixture(async (tx, actor, branch) => {
      const id = await opening(tx, actor);
      await line(tx,id,branch,'DEBIT','0','1','530011','LBP','90000');
      await line(tx,id,branch,'CREDIT','0','1','419101','LBP','90000');
      await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
      expect(await tx.journalLine.count({ where: { entryId: id } })).toBe(2);
      await refused(tx, () => line(tx,id,branch,'DEBIT','1','0','530011','LBP','90000'));
      await refused(tx, () => tx.journalEntry.update({ where: { id }, data: { memo: 'rewrite' } }));
      await refused(tx, () => tx.journalLine.deleteMany({ where: { entryId: id } }));
    });
  });

  it('refuses unbalanced commits and a second opening', async () => {
    await fixture(async (tx, actor, branch) => {
      const id = await opening(tx, actor);
      await line(tx,id,branch,'DEBIT','10','10','530010');
      await line(tx,id,branch,'CREDIT','10','10','101301');
      await refused(tx, () => opening(tx,actor));
      await refused(tx, async () => {
        await line(tx,id,branch,'DEBIT','0.01','0.01','530010');
        await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
      });
    });
  });

  it('captures source row snapshots transactionally while accounting is OFF and refuses rewriting evidence', async () => {
    await fixture(async (tx, actor, branch) => {
      const customer = await tx.customer.create({ data: { name: 'Captured customer', phone: randomUUID(), branchId: branch, createdBy: actor } });
      const debt = await tx.debt.create({ data: { customerId: customer.id, branchId: branch, description: 'Captured bill', originalAmount: '100', baseOriginalAmount: '100', dueDate: new Date('2027-02-01T00:00:00Z'), createdById: actor } });
      const changes = await tx.accountingSourceChange.findMany({ where: { sourceType: 'debts', sourceId: debt.id } });
      expect(changes).toHaveLength(1);
      expect(changes[0].operation).toBe('INSERT');
      expect(changes[0].before).toBeNull();
        expect(changes[0].after).toMatchObject({ id: debt.id, originalAmount: '100.00' });
      expect(debt.recognitionDate).toBeInstanceOf(Date);
      await refused(tx, () => tx.accountingSourceChange.delete({ where: { id: changes[0].id } }));
      expect(await tx.journalEntry.count()).toBe(0);
    });
  });
});
