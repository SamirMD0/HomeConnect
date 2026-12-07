-- Preserve the first-ever opening index, all CHECKs, quantities and old history.
ALTER TABLE "products" ADD COLUMN "unassignedQuantity" INTEGER;
ALTER TABLE "products" ADD COLUMN "unassignedStartingQuantity" INTEGER;

UPDATE "products"
SET "unassignedQuantity" = CASE WHEN (SELECT COUNT(*) FROM "branches") = 1 THEN 0 ELSE "stockQuantity" END
WHERE "unassignedQuantity" IS NULL;

UPDATE "products"
SET "unassignedStartingQuantity" = "unassignedQuantity"
WHERE "unassignedStartingQuantity" IS NULL;

ALTER TABLE "products" ALTER COLUMN "unassignedQuantity" SET DEFAULT 0;
ALTER TABLE "products" ALTER COLUMN "unassignedQuantity" SET NOT NULL;
ALTER TABLE "products" ALTER COLUMN "unassignedStartingQuantity" SET DEFAULT 0;
ALTER TABLE "products" ALTER COLUMN "unassignedStartingQuantity" SET NOT NULL;
ALTER TABLE "products" ADD CONSTRAINT "products_unassignedQuantity_nonnegative" CHECK ("unassignedQuantity" >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_unassignedStartingQuantity_nonnegative" CHECK ("unassignedStartingQuantity" >= 0);

CREATE TABLE "product_branch_stock" (
  "productId" UUID NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "branchId" UUID NOT NULL REFERENCES "branches"("id") ON DELETE RESTRICT,
  "quantity" INTEGER NOT NULL DEFAULT 0 CHECK ("quantity" >= 0),
  "startingQuantity" INTEGER NOT NULL DEFAULT 0 CHECK ("startingQuantity" >= 0),
  "openedAt" TIMESTAMP(3),
  "openedById" UUID REFERENCES "users"("id") ON DELETE RESTRICT,
  "migrationAssigned" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "product_branch_stock_pkey" PRIMARY KEY ("productId", "branchId"),
  CONSTRAINT "product_branch_stock_opened_actor" CHECK ("openedAt" IS NULL OR "openedById" IS NOT NULL OR "migrationAssigned")
);
CREATE INDEX "product_branch_stock_branchId_idx" ON "product_branch_stock"("branchId");

INSERT INTO "product_branch_stock" ("productId", "branchId", "quantity", "startingQuantity", "openedAt", "migrationAssigned")
SELECT p."id", b."id", p."stockQuantity", p."stockQuantity",
  (SELECT m."createdAt" FROM "stock_movements" m WHERE m."productId" = p."id" AND m."movementType" = 'OPENING_BALANCE' LIMIT 1), true
FROM "products" p CROSS JOIN "branches" b
WHERE (SELECT COUNT(*) FROM "branches") = 1;

ALTER TABLE "stock_movements" ADD COLUMN "branchId" UUID REFERENCES "branches"("id") ON DELETE RESTRICT;
CREATE INDEX "stock_movements_branchId_productId_createdAt_idx" ON "stock_movements"("branchId", "productId", "createdAt");

-- Starting balances are migration evidence, not editable stock. Openings cannot
-- be erased or moved to a new date after they have been recorded.
CREATE FUNCTION protect_branch_stock_baseline() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."productId" IS DISTINCT FROM OLD."productId"
    OR NEW."branchId" IS DISTINCT FROM OLD."branchId"
    OR NEW."startingQuantity" IS DISTINCT FROM OLD."startingQuantity"
    OR NEW."migrationAssigned" IS DISTINCT FROM OLD."migrationAssigned" THEN
    RAISE EXCEPTION 'Branch stock migration starting balances cannot be changed';
  END IF;
  IF OLD."openedAt" IS NOT NULL AND (NEW."openedAt" IS DISTINCT FROM OLD."openedAt" OR NEW."openedById" IS DISTINCT FROM OLD."openedById") THEN
    RAISE EXCEPTION 'A branch opening count cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "protect_branch_stock_baseline" BEFORE UPDATE ON "product_branch_stock"
FOR EACH ROW EXECUTE FUNCTION protect_branch_stock_baseline();
