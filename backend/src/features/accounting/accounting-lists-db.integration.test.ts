import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';

/** The fixture's client counts its statements, so "no query per row" is measured. */
const counted = vi.hoisted(() => ({ queries: [] as string[] }));
vi.mock('@prisma/client', async original => {
  const actual = await original<typeof import('@prisma/client')>();
  class Counting extends actual.PrismaClient {
    constructor() {
      super({ log: [{ emit: 'event', level: 'query' }] });
      (this as unknown as { $on(name: 'query', run: (event: { query: string }) => void): void }).$on('query', event => { counted.queries.push(event.query); });
    }
  }
  return { ...actual, PrismaClient: Counting };
});

import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { recordExpense } from '../treasury/expenses';
import { captureAccountingTransaction } from './capture-transaction';
import { ledgerAccountId } from './chart-seed';
import { completeness } from './opening.service';
import { listPeriods, periodDetail } from './period-close.service';
import { journalReport, ledgerReport, partyStatement, trialBalance } from './reports.service';

type Tx = Prisma.TransactionClient;

describe.runIf(accountingDbEnabled)('accounting lists', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2032-03-15T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('takes the same number of queries for 1 row and 50 rows', async () => {
    await withAccountingFixture(async (tx: Tx, f) => {
      await tx.$executeRaw`UPDATE accounting_settings SET "startDate"='2032-01-01', "enabledAt"=COALESCE((SELECT max("capturedAt") FROM accounting_events),'1970-01-01'::timestamp) WHERE id=1`;
      const category = await tx.expenseCategory.create({ data: { nameEn: 'Capital', nameAr: 'رأس المال', kind: 'CAPITAL_IN' } });
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Count customer', phone: randomUUID(), createdBy: f.actorId } });
      const add = async () => {
        await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: category.id, businessDate: '2032-03-05', amount: '1', currency: 'USD', note: '', requestId: randomUUID() });
        await tx.debt.create({ data: { branchId: f.branchId, customerId: customer.id, description: 'Count', originalAmount: '1', baseOriginalAmount: '1', recognitionDate: new Date('2032-03-05'), dueDate: new Date('2032-06-01'), createdById: f.actorId } });
        await captureAccountingTransaction(tx);
      };
      const filter = { from: '2032-03-01', to: '2032-03-31', branchId: f.branchId };
      const reads = {
        journal: async () => (await journalReport(tx, { ...filter, pageSize: 50 })).entries.length,
        ledger: async () => (await ledgerReport(tx, { ...filter, accountId: ledgerAccountId('530010'), pageSize: 50 })).rows.length,
        trialBalance: async () => (await trialBalance(tx, filter)).rows.length,
        statement: async () => (await partyStatement(tx, { party: 'CUSTOMER', partyId: customer.id, pageSize: 50 })).currencies[0].rows.length,
        completeness: async () => (await completeness(tx, { from: filter.from, pageSize: 50 })).rows.length,
        months: async () => (await listPeriods(tx)).periods.length,
        month: async () => (await periodDetail(tx, { year: 2032, month: 2 })).entries,
      };
      const measure = async () => {
        const result: Record<string, { queries: number; rows: number }> = {};
        for (const [name, read] of Object.entries(reads)) {
          await new Promise(resolve => setImmediate(resolve));
          counted.queries.length = 0;
          const rows = await read();
          await new Promise(resolve => setImmediate(resolve));
          result[name] = { queries: counted.queries.length, rows };
        }
        return result;
      };
      await add();
      const one = await measure();
      for (let row = 1; row < 50; row += 1) await add();
      const fifty = await measure();
      expect([one.journal.rows, fifty.journal.rows, one.ledger.rows, fifty.ledger.rows, one.statement.rows, fifty.statement.rows]).toEqual([2, 50, 1, 50, 1, 50]);
      for (const name of Object.keys(reads)) {
        expect(one[name].queries, name).toBeGreaterThan(0);
        expect(fifty[name].queries, name).toBe(one[name].queries);
      }
      console.info('queries per read', Object.fromEntries(Object.entries(fifty).map(([name, value]) => [name, value.queries])));
    }, true);
  }, 90_000);
});
