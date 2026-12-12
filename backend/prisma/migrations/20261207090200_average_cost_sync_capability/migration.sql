BEGIN;

ALTER TABLE "sync_worker_state" ADD COLUMN "inventory_cost_supported" BOOLEAN;
UPDATE "sync_worker_state" SET "inventory_cost_supported" = false WHERE "inventory_cost_supported" IS NULL;
ALTER TABLE "sync_worker_state" ALTER COLUMN "inventory_cost_supported" SET DEFAULT false;
ALTER TABLE "sync_worker_state" ALTER COLUMN "inventory_cost_supported" SET NOT NULL;

COMMIT;
