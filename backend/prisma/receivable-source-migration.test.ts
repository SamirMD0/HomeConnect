import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(join(__dirname, 'migrations/20261202090000_receivable_source_sales_order/migration.sql'), 'utf8');

describe('receivable source sales-order migration', () => {
  it('adds a nullable reference on debts and plans and backfills it from the live links', () => {
    expect(sql).toContain('ALTER TABLE "debts" ADD COLUMN "sourceSalesOrderId" UUID;');
    expect(sql).toContain('ALTER TABLE "installment_plans" ADD COLUMN "sourceSalesOrderId" UUID;');
    expect(sql).toMatch(/UPDATE "debts" d SET "sourceSalesOrderId" = o\."id"\s+FROM "sales_orders" o WHERE o\."debtId" = d\."id";/);
    expect(sql).toMatch(/UPDATE "installment_plans" p SET "sourceSalesOrderId" = o\."id"\s+FROM "sales_orders" o WHERE o\."installmentPlanId" = p\."id";/);
    expect(sql).not.toMatch(/\bDROP\b/);
  });
});
