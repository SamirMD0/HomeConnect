import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { assertSqlIsSafe, scanSqlForUnsafeStatements } from './sql-safety-scanner';

const REPAIR_DIR = path.join(__dirname, '../../../prisma/repair');
const MIGRATIONS_DIR = path.join(__dirname, '../../../prisma/migrations');

describe('Phase 3B additive migrations', () => {
  it.each([
    '20261208100000_cheque_wallet_enum',
    '20261208100100_treasury_extras',
    '20261208100200_advance_application_reversals',
    '20261209100000_staff_shortage_write_offs',
    '20261209100100_customer_advance_sync',
  ])('accepts %s without replacing existing constraints or indexes', name => {
    const result = scanSqlForUnsafeStatements(fs.readFileSync(path.join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8'));
    expect(result.violations).toEqual([]);
    expect(result.statementCount).toBeGreaterThan(0);
  });
});

describe('sql safety scanner — rejects destructive SQL', () => {
  it('rejects DROP TABLE', () => {
    const result = scanSqlForUnsafeStatements('DROP TABLE "customers";');
    expect(result.safe).toBe(false);
    expect(result.violations[0].code).toBe('DROP_STATEMENT');
  });

  it('rejects TRUNCATE and DELETE', () => {
    expect(scanSqlForUnsafeStatements('TRUNCATE "payments";').violations[0].code).toBe('TRUNCATE_STATEMENT');
    expect(scanSqlForUnsafeStatements('DELETE FROM "payments";').violations[0].code).toBe('DELETE_STATEMENT');
  });

  it('rejects dropping a column or a constraint', () => {
    expect(scanSqlForUnsafeStatements('ALTER TABLE "products" DROP COLUMN "sku";').violations[0].code).toBe('DROP_COLUMN');
    expect(scanSqlForUnsafeStatements('ALTER TABLE "products" DROP CONSTRAINT "fk";').violations[0].code).toBe('DROP_CONSTRAINT');
  });

  it('rejects a column type change, in both spellings', () => {
    expect(scanSqlForUnsafeStatements('ALTER TABLE "t" ALTER COLUMN "c" TYPE TEXT;').violations[0].code).toBe('COLUMN_TYPE_CHANGE');
    expect(scanSqlForUnsafeStatements('ALTER TABLE "t" ALTER COLUMN "c" SET DATA TYPE TEXT;').violations[0].code).toBe('COLUMN_TYPE_CHANGE');
  });

  it('finds destructive SQL hidden inside a DO block, past its control flow', () => {
    expect(scanSqlForUnsafeStatements('DO $$ BEGIN DROP TABLE "x"; END $$;').safe).toBe(false);
    expect(scanSqlForUnsafeStatements(`DO $$ BEGIN IF EXISTS (SELECT 1) THEN TRUNCATE "payments"; END IF; END $$;`).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(`DO $$ BEGIN DELETE FROM "debts"; END $$;`).safe).toBe(false);
  });

  it('reports every violation in one pass', () => {
    const result = scanSqlForUnsafeStatements('DROP TABLE a; TRUNCATE b; DELETE FROM c;');
    expect(result.violations.map((violation) => violation.statementIndex)).toEqual([1, 2, 3]);
  });

  it('throws a message naming the file and each problem', () => {
    expect(() => assertSqlIsSafe('DROP TABLE a;', 'bad.sql')).toThrow(/bad\.sql/);
  });
});

describe('sql safety scanner — allows legitimate repair SQL', () => {
  it('allows additive DDL', () => {
    expect(scanSqlForUnsafeStatements('ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "sku" TEXT;').safe).toBe(true);
    expect(scanSqlForUnsafeStatements('CREATE TABLE IF NOT EXISTS "t" ("id" UUID);').safe).toBe(true);
    expect(scanSqlForUnsafeStatements('CREATE INDEX IF NOT EXISTS "i" ON "t" ("id");').safe).toBe(true);
    expect(scanSqlForUnsafeStatements('CREATE EXTENSION IF NOT EXISTS pg_trgm;').safe).toBe(true);
  });

  it('allows ON DELETE referential actions, which are not DELETE statements', () => {
    const sql = 'ALTER TABLE "a" ADD CONSTRAINT "fk" FOREIGN KEY ("b") REFERENCES "c"("id") ON DELETE RESTRICT ON UPDATE CASCADE;';
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
  });

  it('allows an enum value that merely contains the word DROP', () => {
    expect(scanSqlForUnsafeStatements(`CREATE TYPE "k" AS ENUM ('WORKSHOP_DROP_OFF');`).safe).toBe(true);
  });

  it('allows DROP NOT NULL and DROP DEFAULT, which destroy nothing', () => {
    expect(scanSqlForUnsafeStatements('ALTER TABLE "sales_orders" ALTER COLUMN "customerId" DROP NOT NULL;').safe).toBe(true);
    expect(scanSqlForUnsafeStatements('ALTER TABLE "t" ALTER COLUMN "c" DROP DEFAULT;').safe).toBe(true);
  });

  it('allows SET NOT NULL and SET DEFAULT', () => {
    expect(scanSqlForUnsafeStatements('ALTER TABLE "t" ALTER COLUMN "c" SET NOT NULL;').safe).toBe(true);
    expect(scanSqlForUnsafeStatements(`ALTER TABLE "t" ALTER COLUMN "c" SET DEFAULT 'X';`).safe).toBe(true);
  });

  it('is not fooled by a header comment that lists the banned keywords', () => {
    const sql = '--   - No DROP, TRUNCATE, DELETE, or financial amount changes.\nSELECT 1;';
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
  });

  it('allows a NULL backfill for a newly added column', () => {
    // The real 1.0.7 / 1.1.2 pattern: only rows with no value yet are touched.
    const sql = `UPDATE "debts" SET "kind" = 'STANDARD' WHERE "kind" IS NULL;`;
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
  });

  it('allows migration bookkeeping on _prisma_migrations', () => {
    const sql = `UPDATE "_prisma_migrations" SET "rolled_back_at" = now() WHERE "migration_name" = 'x';`;
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
  });

  it('allows only the reviewed product label AUTO preference flip', () => {
    const safe = `UPDATE products SET "labelBarcodeSource" = 'AUTO' WHERE "labelBarcodeSource" = 'SKU' AND barcode IS NOT NULL;`;
    expect(scanSqlForUnsafeStatements(safe).safe).toBe(true);
    expect(scanSqlForUnsafeStatements(`UPDATE products SET "labelBarcodeSource" = 'AUTO' WHERE "labelBarcodeSource" = 'SKU';`).safe).toBe(false);
  });

  it('allows only the cloud worker snapshot bookmark reset', () => {
    expect(scanSqlForUnsafeStatements(`UPDATE sync_worker_state SET snapshot_done = false, snapshot_progress = NULL WHERE id = 1;`).safe).toBe(true);
    expect(scanSqlForUnsafeStatements(`UPDATE sync_worker_state SET snapshot_done=false,snapshot_progress=NULL;`).safe).toBe(true);
    expect(scanSqlForUnsafeStatements(`UPDATE sync_worker_state SET snapshot_done = false, last_pushed_seq = 0;`).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(`UPDATE customers SET snapshot_done = false, snapshot_progress = NULL;`).safe).toBe(false);
  });

  it('allows only the reviewed product VAT presentation preference flip', () => {
    const safe = `UPDATE "products" SET "priceIncludesVat" = true WHERE "priceIncludesVat" = false;`;
    expect(scanSqlForUnsafeStatements(safe).safe).toBe(true);
    expect(scanSqlForUnsafeStatements(`UPDATE "products" SET "priceIncludesVat" = true;`).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(`UPDATE "sales_order_lines" SET "priceIncludesVat" = true WHERE "priceIncludesVat" = false;`).safe).toBe(false);
  });

  it('allows only the reviewed legacy template appearance parity update', () => {
    const safe = `UPDATE "pricing_card_templates" SET "config" = jsonb_set(jsonb_set("config", '{appearance,borderPx}', '1'::jsonb, false), '{appearance,sectionDividers}', 'true'::jsonb, false) WHERE "id" IN ('20000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004');`;
    expect(scanSqlForUnsafeStatements(safe).safe).toBe(true);
    // Unscoped, it would rewrite every operator-authored template.
    expect(scanSqlForUnsafeStatements(safe.replace(/ WHERE[\s\S]+?(?=;)/, '')).safe).toBe(false);
    // A different id set is a different review.
    expect(scanSqlForUnsafeStatements(safe.replace('000000000004', '000000000009')).safe).toBe(false);
    // Only the two appearance keys are reviewed; anything else is a fresh write.
    expect(scanSqlForUnsafeStatements(safe.replace('{appearance,sectionDividers}', '{appearance,fontScale}')).safe).toBe(false);
    // The same shape against another table is not covered.
    expect(scanSqlForUnsafeStatements(safe.replace('"pricing_card_templates"', '"products"')).safe).toBe(false);
  });

  it('allows the reviewed feature icon and layout refresh migration only at its pinned scope', () => {
    const file = path.join(MIGRATIONS_DIR, '20260920220000_refresh_pricing_card_feature_icons', 'migration.sql');
    const sql = fs.readFileSync(file, 'utf8');
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
    expect(scanSqlForUnsafeStatements(sql.replace("('qled', '<svg", "('other', '<svg")).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace('000000000002', '000000000009')).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace('SET "svg"', 'SET "label"')).safe).toBe(false);
  });

  it('allows the reviewed price prominence migration only at its pinned scope', () => {
    const file = path.join(MIGRATIONS_DIR, '20260920230000_set_pricing_card_price_prominence', 'migration.sql');
    const sql = fs.readFileSync(file, 'utf8');
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
    // A different id set is a different review.
    expect(scanSqlForUnsafeStatements(sql.replace('000000000002', '000000000009')).safe).toBe(false);
    // Only the two reviewed price keys are covered.
    expect(scanSqlForUnsafeStatements(sql.replace('{price,fontScale}', '{price,weight}')).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace("'\"hero\"'::jsonb", "'\"large\"'::jsonb")).safe).toBe(false);
    // Without a guard either statement could overwrite a template already tuned.
    expect(scanSqlForUnsafeStatements(sql.replace(/\s*AND "config" #>>[\s\S]+?(?=;)/, '')).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace(/\s*AND \("config" #>>[\s\S]+?(?=;)/, '')).safe).toBe(false);
    // Header marks may only move to the two sizes §5 and §6 name.
    expect(scanSqlForUnsafeStatements(sql.replace('{header,brand,sizeMm}', '{header,brand,display}')).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace("'8'::jsonb", "'20'::jsonb")).safe).toBe(false);
    // The same shape against another table is not covered.
    expect(scanSqlForUnsafeStatements(sql.replace(/"pricing_card_templates"/g, '"products"')).safe).toBe(false);
  });

  it('allows the thermal template refinement only at its pinned scope', () => {
    const file = path.join(MIGRATIONS_DIR, '20260924110000_refine_appliance_shelf_thermal_template', 'migration.sql');
    const sql = fs.readFileSync(file, 'utf8');
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
    expect(scanSqlForUnsafeStatements(sql.replace('000000000005', '000000000009')).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace('"cardWidthMm" = 76', '"cardWidthMm" = 80')).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace("'{appearance,layout}' = 'centered'", "'{appearance,layout}' = 'stack'")).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(sql.replace('"targetWidthMm":50', '"targetWidthMm":70')).safe).toBe(false);
  });

  it('allows only the exact reviewed thermal forward reconciliation DO block', () => {
    const file = path.join(MIGRATIONS_DIR, '20260928010000_reconcile_thermal_template_variants', 'migration.sql');
    const sql = fs.readFileSync(file, 'utf8');
    expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);

    // Its procedural guard is part of the review: modifying even one clause
    // must expose the UPDATE to the ordinary destructive-write rule again.
    const mutations = [
      sql.replace("target_id UUID := '20000000-0000-4000-8000-000000000005'", "target_id UUID := '20000000-0000-4000-8000-000000000009'"),
      sql.replace('IF matches_a OR matches_b THEN', 'IF TRUE THEN'),
      sql.replace('AND row_snapshot.config = variant_a_config;', 'AND TRUE;'),
      sql.replace('"cardHeightMm" = 80,', '"cardHeightMm" = 100,'),
      sql.replace('UPDATE pricing_card_templates SET', 'UPDATE products SET'),
      sql.replace('WHERE id = target_id FOR UPDATE;', 'WHERE id = target_id;'),
    ];
    for (const changed of mutations) {
      expect(changed).not.toBe(sql);
      expect(scanSqlForUnsafeStatements(changed).violations.map(({ code }) => code)).toContain('UPDATE_STATEMENT');
    }
    expect(scanSqlForUnsafeStatements(`${sql}\nDELETE FROM products;`).violations.map(({ code }) => code)).toContain('DELETE_STATEMENT');
  });

  it('still rejects an UPDATE that could overwrite existing values', () => {
    expect(scanSqlForUnsafeStatements(`UPDATE "debts" SET "amount" = 0;`).safe).toBe(false);
    expect(scanSqlForUnsafeStatements(`UPDATE "debts" SET "amount" = 0 WHERE "id" = 'x';`).safe).toBe(false);
    // Setting two columns but only guarding one is not a backfill.
    expect(scanSqlForUnsafeStatements(`UPDATE "d" SET "a" = 1, "b" = 2 WHERE "a" IS NULL;`).safe).toBe(false);
  });
});

/**
 * The regression guard that matters: every repair file the shop has actually run
 * must pass. If a future tightening of the rules breaks one of these, it breaks
 * the ability to recover a business PC.
 */
describe('sql safety scanner — real bundled files', () => {
  const repairFiles = fs.readdirSync(REPAIR_DIR).filter((name) => name.endsWith('.sql'));

  it('finds all 22 repair files', () => {
    expect(repairFiles).toHaveLength(22);
  });

  it.each(repairFiles)('accepts %s', (name) => {
    const sql = fs.readFileSync(path.join(REPAIR_DIR, name), 'utf8');
    const result = scanSqlForUnsafeStatements(sql);
    expect(result.violations).toEqual([]);
    expect(result.statementCount).toBeGreaterThan(0);
  });

  const reviewedDestructiveMigration = '20260830183000_remove_legacy_transactions';
  const migrationDirs = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d{14}_/.test(name) && name !== reviewedDestructiveMigration);

  it.each(migrationDirs)('accepts migration %s', (name) => {
    const file = path.join(MIGRATIONS_DIR, name, 'migration.sql');
    if (!fs.existsSync(file)) return;
    expect(scanSqlForUnsafeStatements(fs.readFileSync(file, 'utf8')).violations).toEqual([]);
  });

  it('recognizes the reviewed legacy transaction removal as destructive', () => {
    const sql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, reviewedDestructiveMigration, 'migration.sql'),
      'utf8'
    );
    const result = scanSqlForUnsafeStatements(sql);

    expect(result.violations.map((violation) => violation.code)).toEqual([
      'DROP_STATEMENT',
      'DROP_STATEMENT',
      'DROP_STATEMENT',
    ]);
    expect(sql).toContain('DROP TABLE "transactions"');
    expect(sql).toContain('DROP TYPE IF EXISTS "TransactionStatus"');
    expect(sql).toContain('DROP TYPE "TransactionType"');
  });
});

describe('ownership migration fingerprint',()=>{
 const sql=fs.readFileSync(path.join(MIGRATIONS_DIR,'20261027120000_add_branch_ownership/migration.sql'),'utf8');
 it('accepts only the exact guarded migration, across checkout line endings',()=>{
  expect(scanSqlForUnsafeStatements(sql).safe).toBe(true);
  expect(scanSqlForUnsafeStatements(sql.replaceAll('\r\n','\n').replaceAll('\n','\r\n')).safe).toBe(true);
 });
 it('rejects edits to money columns, guard conditions, or dropped-column targets',()=>{
  for(const altered of [sql.replace('SET "branchId" = historical_branch','SET "baseOriginalAmount" = 0'),sql.replace('active_count > 1','active_count > 2'),sql.replace("employee.\"role\" = 'EMPLOYEE'","employee.\"role\" = 'ADMIN'"),sql.replace('"users" DROP COLUMN "branchId"','"users" DROP COLUMN "password"')]) {
   expect(scanSqlForUnsafeStatements(altered).safe).toBe(false);
  }
 });
});

describe('return reversal check fingerprint', () => {
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, '20261202120000_sales_return_reversals/migration.sql'), 'utf8');
  it('accepts only the exact reviewed block, across checkout line endings', () => {
    expect(scanSqlForUnsafeStatements(sql.replaceAll('\r\n', '\n')).safe).toBe(true);
    expect(scanSqlForUnsafeStatements(sql.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')).safe).toBe(true);
  });
  it('rejects a weakened check, another dropped constraint, or a drop outside the block', () => {
    for (const altered of [
      sql.replace('"reversesReturnId" IS NULL AND LEAST', '"reversesReturnId" IS NULL OR LEAST'),
      sql.replace('DROP CONSTRAINT "sales_return_items_quantity_check"', 'DROP CONSTRAINT "sales_return_items_pkey"'),
      `${sql}\nALTER TABLE "payments" DROP CONSTRAINT "payments_counter_snapshot_check";`,
    ]) {
      expect(altered).not.toBe(sql);
      expect(scanSqlForUnsafeStatements(altered).safe).toBe(false);
    }
  });
});
