import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanSqlForUnsafeStatements } from '../src/features/maintenance/sql-safety-scanner';
import { splitSqlStatements } from '../src/features/maintenance/sql-statement-splitter';

const migration = join(process.cwd(), 'backend/prisma/migrations/20261209110000_accounting/migration.sql');
describe('accounting additive migration', () => {
  it('ships safe SQL that can be applied by the transactional in-app migration runner', () => {
    expect(existsSync(migration), 'accounting migration must be bundled').toBe(true);
    const sql = readFileSync(migration, 'utf8');
    expect(scanSqlForUnsafeStatements(sql)).toMatchObject({ safe: true, violations: [] });
    expect(splitSqlStatements(sql).some(statement => /^\s*(BEGIN|COMMIT)\s*;/i.test(statement))).toBe(false);
  });
});
