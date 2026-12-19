import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../lib/prisma';
import { isIsolatedTestDatabase } from '../../test/database';
import { splitSqlStatements } from '../maintenance/sql-statement-splitter';
import { seedDefaultCategories } from './category-defaults';

const enabled = process.env.RUN_INVENTORY_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL);
const file = path.resolve('backend/prisma/migrations/20261224100000_catalog_families_and_brands/migration.sql');
const family = 'Small Appliances';

(enabled ? describe : describe.skip)('catalogue families and brands migration, on an isolated database', () => {
  it('keeps the ID and products of a category the shop already had, adds nothing twice, and survives the startup seed', async () => {
    const rollback = new Error('rollback');
    await expect(prisma.$transaction(async (tx) => {
      const statements = splitSqlStatements(readFileSync(file, 'utf8'));
      expect(statements).toHaveLength(2);
      const run = async () => { for (const statement of statements) await tx.$executeRawUnsafe(statement); };
      const counts = async () => [await tx.category.count(), await tx.brandLogo.count(), await tx.product.count()];
      await run();

      // Put one category back where the app's own defaults keep it.
      const small = await tx.category.findFirstOrThrow({ where: { name: family, parentId: null } });
      const blenders = await tx.category.findFirstOrThrow({ where: { name: 'Blenders', parent: { name: 'Food Preparation', parentId: small.id } } });
      await tx.category.update({ where: { id: blenders.id }, data: { parentId: small.id } });
      const before = await counts();
      await run();
      expect(await counts()).toEqual(before);
      expect(await tx.category.findUniqueOrThrow({ where: { id: blenders.id }, include: { parent: true } })).toMatchObject({ parent: { name: 'Food Preparation', parentId: small.id } });

      const client = { $transaction: (work: (inner: typeof tx) => unknown) => work(tx) } as unknown as typeof prisma;
      await seedDefaultCategories(client);
      expect(await tx.category.count({ where: { name: 'Blenders' } })).toBe(1);
      expect(await tx.category.count({ where: { name: 'Lighting', parentId: null } })).toBe(1);
      expect(await seedDefaultCategories(client)).toEqual([]);
      throw rollback;
    }, { timeout: 60_000 })).rejects.toBe(rollback);
  }, 90_000);
});
