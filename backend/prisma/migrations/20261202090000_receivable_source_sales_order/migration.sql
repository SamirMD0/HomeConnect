-- A debt or installment plan created for a sales order now records which
-- order it bills. The order's own debtId / installmentPlanId link can be
-- unlinked; this reference cannot, so a live receivable that its order no
-- longer links to (the trace of an unlink-then-relink, finding #3) is found
-- by reference instead of by its editable description.
--
-- ON DELETE SET NULL: orders are never deleted by the application; test
-- fixtures delete them before their debts.

ALTER TABLE "debts" ADD COLUMN "sourceSalesOrderId" UUID;
ALTER TABLE "installment_plans" ADD COLUMN "sourceSalesOrderId" UUID;

ALTER TABLE "debts" ADD CONSTRAINT "debts_sourceSalesOrderId_fkey"
  FOREIGN KEY ("sourceSalesOrderId") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_sourceSalesOrderId_fkey"
  FOREIGN KEY ("sourceSalesOrderId") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "debts_sourceSalesOrderId_idx" ON "debts"("sourceSalesOrderId");
CREATE INDEX "installment_plans_sourceSalesOrderId_idx" ON "installment_plans"("sourceSalesOrderId");

-- Backfill from the links that exist today. Rows unlinked in the past keep
-- NULL; the integrity check falls back to the description for those.
UPDATE "debts" d SET "sourceSalesOrderId" = o."id"
FROM "sales_orders" o WHERE o."debtId" = d."id";
UPDATE "installment_plans" p SET "sourceSalesOrderId" = o."id"
FROM "sales_orders" o WHERE o."installmentPlanId" = p."id";
