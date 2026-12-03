import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scanSqlForUnsafeStatements } from '../src/features/maintenance/sql-safety-scanner';
import { splitSqlStatements } from '../src/features/maintenance/sql-statement-splitter';

const names = readdirSync(join(process.cwd(), 'backend/prisma/migrations')).filter((name) => name.startsWith('20261203')).sort();
const sql = (name: string) => readFileSync(join(process.cwd(), 'backend/prisma/migrations', name, 'migration.sql'), 'utf8');
const authorized = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1';
const database = authorized ? describe : describe.skip;
const client = new PrismaClient();
afterAll(() => client.$disconnect());

describe('branch stock migration safety', () => {
  it.each(names)('keeps %s acceptable to the unchanged scanner', (name) => {
    expect(scanSqlForUnsafeStatements(sql(name)).violations).toEqual([]);
  });
});

database('branch stock migration preserves physical totals and history', () => {
  it.each([0, 1, 3])('migrates %i branches without guessing ownership', async (branchCount) => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    expect(url.pathname).toBe('/homeconnect_test_phase2a');
    const rollback = new Error('fixture rollback');
    await expect(client.$transaction(async (tx) => {
      const schema = `phase2a_${randomUUID().replaceAll('-', '')}`;
      await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      await tx.$executeRawUnsafe(`CREATE TYPE "StockMovementType" AS ENUM ('OPENING_BALANCE', 'MANUAL_ADD')`);
      await tx.$executeRawUnsafe('CREATE TABLE "users" ("id" uuid PRIMARY KEY)');
      await tx.$executeRawUnsafe('CREATE TABLE "branches" ("id" uuid PRIMARY KEY, "isActive" boolean NOT NULL DEFAULT true)');
      await tx.$executeRawUnsafe('CREATE TABLE "products" ("id" uuid PRIMARY KEY, "stockQuantity" integer NOT NULL, "trackStock" boolean NOT NULL DEFAULT true)');
      await tx.$executeRawUnsafe('CREATE TABLE "stock_movements" ("id" uuid PRIMARY KEY, "productId" uuid NOT NULL, "movementType" "StockMovementType" NOT NULL, "quantityChange" integer NOT NULL, "quantityBefore" integer NOT NULL, "quantityAfter" integer NOT NULL, "createdAt" timestamp NOT NULL)');
      const product = randomUUID();
      const empty = randomUUID();
      const unopened = randomUUID();
      const movement = randomUUID();
      await tx.$executeRawUnsafe('INSERT INTO "products" VALUES ($1::uuid, 14, true), ($2::uuid, 0, true), ($3::uuid, 5, true)', product, empty, unopened);
      await tx.$executeRawUnsafe(`INSERT INTO "stock_movements" VALUES ($1::uuid, $2::uuid, 'OPENING_BALANCE', 14, 0, 14, '2026-01-01')`, movement, product);
      for (let index = 0; index < branchCount; index++) await tx.$executeRawUnsafe('INSERT INTO "branches" VALUES ($1::uuid, false)', randomUUID());
      const before = await tx.$queryRawUnsafe('SELECT "id", "productId", "movementType"::text AS "movementType", "quantityChange", "quantityBefore", "quantityAfter", "createdAt" FROM "stock_movements" ORDER BY "id"');
      for (const statement of splitSqlStatements(sql(names[1]))) await tx.$executeRawUnsafe(statement);
      const products = await tx.$queryRawUnsafe<Array<{ id: string; stockQuantity: number; unassignedQuantity: number; unassignedStartingQuantity: number }>>('SELECT * FROM "products" ORDER BY "id"');
      expect(products.find((row) => row.id === product)?.stockQuantity).toBe(14);
      expect(products.find((row) => row.id === unopened)?.stockQuantity).toBe(5);
      expect(products.find((row) => row.id === product)?.unassignedQuantity).toBe(branchCount === 1 ? 0 : 14);
      expect(products.find((row) => row.id === product)?.unassignedStartingQuantity).toBe(branchCount === 1 ? 0 : 14);
      const rows = await tx.$queryRawUnsafe<Array<{ productId: string; quantity: number; startingQuantity: number; openedAt: Date | null; openedById: string | null }>>('SELECT * FROM "product_branch_stock"');
      expect(rows).toHaveLength(branchCount === 1 ? 3 : 0);
      if (branchCount === 1) {
        expect(rows.find((row) => row.productId === product)).toMatchObject({ quantity: 14, startingQuantity: 14, openedAt: new Date('2026-01-01T00:00:00Z'), openedById: null });
        expect(rows.find((row) => row.productId === unopened)?.openedAt).toBeNull();
      }
      const after = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>('SELECT "id", "productId", "movementType"::text AS "movementType", "quantityChange", "quantityBefore", "quantityAfter", "createdAt", "branchId" FROM "stock_movements" ORDER BY "id"');
      expect(after.map(({ branchId, ...old }) => old)).toEqual(before);
      expect(after.every((row) => row.branchId === null)).toBe(true);
      throw rollback;
    }, { timeout: 30_000 })).rejects.toBe(rollback);
  });
});
