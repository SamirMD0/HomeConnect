import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, type Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { splitSqlStatements } from '../src/features/maintenance/sql-statement-splitter';

const enabled = process.env.RUN_TREASURY_DB_TESTS === '1';
type Tx = Prisma.TransactionClient;

describe.runIf(enabled)('treasury migration on historical data', () => {
  async function fixture(check: (tx: Tx, branch: string, actor: string) => Promise<void>) {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    expect(['/homeconnect_test_phase3a', '/homeconnect_ci_phase4_phase5_phase6']).toContain(url.pathname);
    const db = new PrismaClient();
    const rollback = new Error('rollback only this treasury fixture');
    try {
      await db.$transaction(async tx => {
        const schema = `treasury_${randomUUID().replaceAll('-', '')}`;
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
        await tx.$executeRawUnsafe(`CREATE TYPE "Currency" AS ENUM ('USD','LBP')`);
        for (const table of ['users', 'branches', 'payments', 'cash_refunds', 'supplier_transactions']) {
          await tx.$executeRawUnsafe(`CREATE TABLE "${table}" (id uuid PRIMARY KEY)`);
        }
        const branch = randomUUID(), actor = randomUUID();
        await tx.$executeRawUnsafe('INSERT INTO branches VALUES ($1::uuid)', branch);
        await tx.$executeRawUnsafe('INSERT INTO users VALUES ($1::uuid)', actor);
        for (const table of ['payments', 'cash_refunds', 'supplier_transactions']) {
          await tx.$executeRawUnsafe(`INSERT INTO "${table}" VALUES ($1::uuid)`, randomUUID());
        }
        const sql = readFileSync(join(process.cwd(), 'backend/prisma/migrations/20261207100000_treasury/migration.sql'), 'utf8');
        for (const statement of splitSqlStatements(sql).filter(statement => !/^\s*(BEGIN|COMMIT)\s*;?\s*$/i.test(statement))) {
          await tx.$executeRawUnsafe(statement);
        }
        await check(tx, branch, actor);
        throw rollback;
      }, { isolationLevel: 'Serializable', timeout: 60000 }).catch(error => { if (error !== rollback) throw error; });
    } finally { await db.$disconnect(); }
  }

  it('creates three unopened branch boxes, excludes old sources and creates no historical vouchers', async () => {
    await fixture(async tx => {
      const boxes = await tx.$queryRawUnsafe<Array<{name: string; currency: string; openedAt: null; balance: Prisma.Decimal}>>('SELECT * FROM cash_boxes ORDER BY name');
      expect(boxes.map(box => [box.name, box.currency, box.openedAt, box.balance.toFixed(2)])).toEqual([
        ['Bank USD', 'USD', null, '0.00'], ['Cash LBP', 'LBP', null, '0.00'], ['Cash USD', 'USD', null, '0.00'],
      ]);
      for (const table of ['payments', 'cash_refunds', 'supplier_transactions']) {
        const [row] = await tx.$queryRawUnsafe<Array<{treasuryExcludedReason: string}>>(`SELECT "treasuryExcludedReason" FROM "${table}"`);
        expect(row.treasuryExcludedReason).toBe('HISTORICAL');
      }
      const [row] = await tx.$queryRawUnsafe<Array<{count: bigint}>>('SELECT count(*) FROM treasury_vouchers');
      expect(Number(row.count)).toBe(0);
    });
  }, 60000);

  it('requires a custody owner and permits exactly one custody per user, branch and currency', async () => {
    await fixture(async (tx, branch, actor) => {
      const insert = (owner: string | null) => tx.$executeRawUnsafe(`INSERT INTO cash_boxes (id,"branchId",name,kind,currency,"ownerUserId","updatedAt") VALUES ($1::uuid,$2::uuid,'My cash','CUSTODY','USD',$3::uuid,now())`, randomUUID(), branch, owner);
      await refused(tx, () => insert(null));
      await insert(actor);
      await refused(tx, () => insert(actor));
    });
  }, 60000);

  it('enforces whole LBP and blocks opened negatives except explicitly allowed banks', async () => {
    await fixture(async (tx, branch, actor) => {
      const insert = (kind: string, currency: string, amount: string, opened: boolean, allow: boolean) => tx.$executeRawUnsafe(`INSERT INTO cash_boxes (id,"branchId",name,kind,currency,balance,"openedAt","openedById","allowNegative","updatedAt") VALUES ($1::uuid,$2::uuid,'Counted',$3::"CashBoxKind",$4::"Currency",$5::numeric,CASE WHEN $6 THEN now() ELSE NULL END,CASE WHEN $6 THEN $7::uuid ELSE NULL END,$8,now())`, randomUUID(), branch, kind, currency, amount, opened, actor, allow);
      await insert('BRANCH_CASH', 'USD', '-10', false, false);
      await refused(tx, () => insert('BRANCH_CASH', 'USD', '-10', true, false));
      await refused(tx, () => insert('BRANCH_CASH', 'USD', '-10', true, true));
      await refused(tx, () => insert('BANK', 'USD', '-10', true, false));
      await insert('BANK', 'USD', '-10', true, true);
      await refused(tx, () => insert('BRANCH_CASH', 'LBP', '100.50', false, false));
    });
  }, 60000);

  it('allows zero only for OPENING vouchers and rejects duplicate source events', async () => {
    await fixture(async (tx, branch, actor) => {
      const [box] = await tx.$queryRawUnsafe<Array<{id: string}>>(`SELECT id FROM cash_boxes WHERE currency='USD' AND kind='BRANCH_CASH'`);
      const source = randomUUID();
      let sequence = 0;
      const insert = (type: string, amount: string, sourceId = randomUUID()) => tx.$executeRawUnsafe(`INSERT INTO treasury_vouchers (id,"branchId",number,year,sequence,type,"businessDate",amount,currency,"baseUsd","toBoxId","sourceType","sourceId","sourceDirection","sourceFingerprint","createdById") VALUES ($1::uuid,$2::uuid,$3,2026,1,$4::"TreasuryVoucherType",'2026-12-07',$5::numeric,'USD',$5::numeric,$6::uuid,'MIGRATION_TEST',$7,'IN',$8,$9::uuid)`, randomUUID(), branch, `${type === 'OPENING' ? 'AV' : 'RV'}-2026-${String(++sequence).padStart(6, '0')}`, type, amount, box.id, sourceId, '0'.repeat(64), actor);
      await refused(tx, () => insert('RECEIPT', '0'));
      await insert('OPENING', '0');
      await insert('RECEIPT', '1', source);
      await refused(tx, () => insert('RECEIPT', '1', source));
    });
  }, 60000);
});

async function refused(tx: Tx, operation: () => Promise<unknown>) {
  await tx.$executeRawUnsafe('SAVEPOINT treasury_invalid');
  await expect(operation()).rejects.toThrow();
  await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT treasury_invalid');
}
