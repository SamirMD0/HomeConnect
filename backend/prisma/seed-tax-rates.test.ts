import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Finding #16: re-running the seed reset LB_STANDARD to 11% through the
 * upsert's update branch. Tax rates and profiles are create-only now, so a
 * rate or default profile an admin changed survives every re-run.
 * (Verified against a database: seed, set 12.5%, seed again -> still 12.5%.)
 */
describe('seed tax rates', () => {
  const seed = readFileSync(join(__dirname, 'seed.ts'), 'utf8');

  it.each(['taxRate', 'taxProfile'])('never updates an existing %s', (model) => {
    const upserts = seed.split(`prisma.${model}.upsert(`).slice(1);
    expect(upserts.length).toBeGreaterThanOrEqual(2);
    for (const call of upserts) {
      const update = call.slice(call.indexOf('update:'), call.indexOf('});'));
      expect(update.replace(/\s+/g, '')).toBe('update:{},');
    }
  });
});
