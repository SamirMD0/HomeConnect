import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanSqlForUnsafeStatements } from '../src/features/maintenance/sql-safety-scanner';

describe('treasury migration safety', () => {
  it('scans every additive migration after Phase 2 without weakening the SQL scanner', () => {
    const directory = join(process.cwd(), 'backend/prisma/migrations');
    const names = readdirSync(directory).filter(name => /^\d{14}_/.test(name) && name > '20261207090200_average_cost_sync_capability');
    expect(names).toContain('20261207100000_treasury');
    for (const name of names) {
      const result = scanSqlForUnsafeStatements(readFileSync(join(directory, name, 'migration.sql'), 'utf8'));
      expect(result.violations, name).toEqual([]);
    }
  });
});
