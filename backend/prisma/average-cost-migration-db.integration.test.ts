import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanSqlForUnsafeStatements } from '../src/features/maintenance/sql-safety-scanner';
import { splitSqlStatements } from '../src/features/maintenance/sql-statement-splitter';

const directory = join(process.cwd(), 'backend/prisma/migrations');
const names = readdirSync(directory).filter(name => name.includes('average_cost'));
const migration = () => readFileSync(join(directory, names[0], 'migration.sql'), 'utf8');
// The fixture's enclosing transaction supplies the migration's BEGIN/COMMIT.
const statements = () => splitSqlStatements(migration()).filter(statement => !/^\s*(BEGIN|COMMIT)\s*;?\s*$/i.test(statement));

describe('average cost migration safety', () => {
  it('adds the cost backfill without a violation from the unchanged SQL scanner', () => {
    expect(names).toEqual(['20261207090000_average_cost', '20261207090100_average_cost_adjustment_basis', '20261207090200_average_cost_sync_capability']);
    expect(names.every(name => name > '20261205120000_collections_follow_up')).toBe(true);
    for (const name of names) expect(scanSqlForUnsafeStatements(readFileSync(join(directory, name, 'migration.sql'), 'utf8')).violations).toEqual([]);
  });
});

const enabled = process.env.RUN_AVERAGE_COST_DB_TESTS === '1';
describe.runIf(enabled)('average cost migration on old stock', () => {
  async function fixture(withRate: boolean, check: (tx: import('@prisma/client').Prisma.TransactionClient, ids: string[]) => Promise<void>) {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    expect(['/homeconnect_test_phase2b', '/homeconnect_ci_phase4_phase5_phase6']).toContain(url.pathname);
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient();
    const rollback = new Error('only this fixture rolls back');
    try {
      await expect(db.$transaction(async tx => {
        const schema = `cost_${randomUUID().replaceAll('-', '')}`;
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
        await tx.$executeRawUnsafe('CREATE TABLE users (id uuid PRIMARY KEY)');
        await tx.$executeRawUnsafe('CREATE TABLE branches (id uuid PRIMARY KEY)');
        await tx.$executeRawUnsafe('CREATE TABLE products (id uuid PRIMARY KEY, "costPrice" numeric(12,2), "priceCurrency" text, "stockQuantity" integer NOT NULL, "unassignedQuantity" integer DEFAULT 0)');
        await tx.$executeRawUnsafe('CREATE TABLE stock_movements (id uuid PRIMARY KEY, "quantityChange" integer)');
        await tx.$executeRawUnsafe('CREATE TABLE sales_order_stock_fulfillments (id uuid PRIMARY KEY)');
        await tx.$executeRawUnsafe('CREATE TABLE sales_return_items (id uuid PRIMARY KEY, quantity integer)');
        await tx.$executeRawUnsafe('CREATE TABLE exchange_rates (id uuid, "fromCurrency" text, "toCurrency" text, rate numeric(18,6), "effectiveFrom" timestamp, "createdAt" timestamp DEFAULT now())');
        await tx.$executeRawUnsafe('CREATE TABLE stock_transfers (id uuid PRIMARY KEY, status text)');
        await tx.$executeRawUnsafe('CREATE TABLE stock_transfer_lines ("transferId" uuid, "productId" uuid, quantity integer)');
        const ids = Array.from({ length: 8 }, () => randomUUID());
        await tx.$executeRawUnsafe(`INSERT INTO products VALUES ($1::uuid,300,'USD',10,2),($2::uuid,895000,'LBP',2,0),($3::uuid,NULL,'USD',4,4),($4::uuid,200,'USD',0,0),($5::uuid,1000,'LBP',3,0)`, ...ids.slice(0,4), ids[7]);
        await tx.$executeRawUnsafe(`INSERT INTO stock_transfers VALUES ($1::uuid,'SENT')`, ids[4]);
        await tx.$executeRawUnsafe(`INSERT INTO stock_transfer_lines VALUES ($1::uuid,$2::uuid,5)`, ids[4],ids[0]);
        await tx.$executeRawUnsafe('INSERT INTO stock_movements VALUES ($1::uuid,10)', ids[5]);
        await tx.$executeRawUnsafe('INSERT INTO sales_order_stock_fulfillments VALUES ($1::uuid)', ids[5]);
        await tx.$executeRawUnsafe('INSERT INTO sales_return_items VALUES ($1::uuid,1)', ids[5]);
        if (withRate) {
          await tx.$executeRawUnsafe(`INSERT INTO exchange_rates VALUES ($1::uuid,'USD','LBP',89500,'2026-01-01',now()),($2::uuid,'USD','LBP',90000,'2099-01-01',now())`,ids[5],ids[6]);
        }
        await check(tx, ids);
        throw rollback;
      }, { timeout: 30000 })).rejects.toBe(rollback);
    } finally { await db.$disconnect(); }
  }

  it('values USD, LBP, missing cost, unassigned and in-transit units without rewriting history', async () => {
    await fixture(true, async (tx, ids) => {
      for (const statement of statements()) await tx.$executeRawUnsafe(statement);
      const rows = await tx.$queryRawUnsafe<Array<Record<string, any>>>('SELECT * FROM products ORDER BY id');
      const row = (id: string) => rows.find(value => value.id === id)!;
      expect(row(ids[0]).valuedQuantity).toBe(15);
      expect(row(ids[0]).inventoryValueUsd.toFixed(6)).toBe('4500.000000');
      expect(row(ids[0]).averageCostUsd.toFixed(6)).toBe('300.000000');
      expect(row(ids[0]).costBasis).toBe('ESTIMATED');
      expect(row(ids[0]).costStartingValueUsd.toFixed(6)).toBe('4500.000000');
      expect(row(ids[0]).costPrice.toFixed(2)).toBe('300.00');
      expect(row(ids[0]).stockQuantity).toBe(10);
      expect(row(ids[0]).unassignedQuantity).toBe(2);
      expect(row(ids[1]).inventoryValueUsd.toFixed(6)).toBe('20.000000');
      expect(row(ids[1]).averageCostUsd.toFixed(6)).toBe('10.000000');
      expect(row(ids[7]).inventoryValueUsd.toFixed(6)).toBe('0.033520');
      expect(row(ids[7]).averageCostUsd.toFixed(6)).toBe('0.011173');
      expect(row(ids[2]).costBasis).toBe('MISSING');
      expect(row(ids[2]).inventoryValueUsd.toFixed(6)).toBe('0.000000');
      // The owner's later authoritative-value rule applies to missing-cost stock too.
      expect(row(ids[2]).averageCostUsd.toFixed(6)).toBe('0.000000');
      expect(row(ids[3]).averageCostUsd).toBeNull();
      for (const table of ['stock_movements','sales_order_stock_fulfillments','sales_return_items']) {
        const [old] = await tx.$queryRawUnsafe<Array<{unitCostUsd: unknown; costUsd: unknown}>>(`SELECT "unitCostUsd", "costUsd" FROM ${table}`);
        expect(old).toEqual({ unitCostUsd: null, costUsd: null });
      }
      const [history] = await tx.$queryRawUnsafe<Array<{quantityChange: number}>>('SELECT "quantityChange" FROM stock_movements');
      expect(history.quantityChange).toBe(10);
    });
  }, 60000);

  it('fails clearly when LBP stock needs a rate and no prior rate exists', async () => {
    await fixture(false, async tx => {
      await tx.$executeRawUnsafe('SAVEPOINT before_cost_migration');
      await expect((async () => { for (const statement of statements()) await tx.$executeRawUnsafe(statement); })()).rejects.toThrow('LBP inventory costing needs a USD/LBP exchange rate');
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT before_cost_migration');
      const [row] = await tx.$queryRawUnsafe<Array<{count: bigint}>>(`SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'inventoryValueUsd'`);
      expect(Number(row.count)).toBe(0);
    });
  }, 60000);
});
