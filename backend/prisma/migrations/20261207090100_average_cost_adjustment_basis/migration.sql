BEGIN;

ALTER TABLE "inventory_cost_adjustments" ADD COLUMN "costBasis" TEXT;
UPDATE "inventory_cost_adjustments" SET "costBasis" = 'ESTIMATED' WHERE "costBasis" IS NULL;
ALTER TABLE "inventory_cost_adjustments" ALTER COLUMN "costBasis" SET DEFAULT 'ESTIMATED';
ALTER TABLE "inventory_cost_adjustments" ALTER COLUMN "costBasis" SET NOT NULL;
ALTER TABLE "inventory_cost_adjustments" ADD CONSTRAINT "inventory_cost_adjustments_costBasis_check"
  CHECK ("costBasis" IN ('ACTUAL', 'ESTIMATED', 'MISSING'));

COMMIT;
