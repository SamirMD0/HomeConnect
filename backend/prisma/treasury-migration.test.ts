import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanSqlForUnsafeStatements } from '../src/features/maintenance/sql-safety-scanner';
import { PaymentMethod } from '@prisma/client';

describe('treasury migration safety', () => {
  it('adds customer CHECK as an additive enum migration for bank routing', () => {
    expect(Object.values(PaymentMethod)).toContain('CHECK');
    expect(readFileSync(join(process.cwd(), 'backend/prisma/migrations/20261207100100_customer_check_treasury/migration.sql'), 'utf8')).toContain('ADD VALUE');
  });
  it('scans every additive migration after Phase 2 without weakening the SQL scanner', () => {
    const directory = join(process.cwd(), 'backend/prisma/migrations');
    const names = readdirSync(directory).filter(name => /^\d{14}_/.test(name) && name > '20261207090200_average_cost_sync_capability');
    expect(names).toContain('20261207100000_treasury');
    expect(names).toContain('20261207100200_custody_counted_from_creation');
    for (const name of names) {
      const result = scanSqlForUnsafeStatements(readFileSync(join(directory, name, 'migration.sql'), 'utf8'));
      expect(result.violations, name).toEqual([]);
    }
  });
  it('backfills only unopened, non-negative custody boxes, by their owner', () => {
    const sql = readFileSync(join(process.cwd(), 'backend/prisma/migrations/20261207100200_custody_counted_from_creation/migration.sql'), 'utf8');
    expect(sql).toMatch(/SET "openedAt" = "createdAt", "openedById" = "ownerUserId"/);
    expect(sql).toMatch(/WHERE "openedAt" IS NULL AND "openedById" IS NULL AND "kind" = 'CUSTODY'/);
    expect(sql).toMatch(/"balance" >= 0/);
  });
});
