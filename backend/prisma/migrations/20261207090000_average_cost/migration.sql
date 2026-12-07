BEGIN;
-- Only new nullable columns are backfilled. Historical cost snapshots stay null.
ALTER TABLE "products" ADD COLUMN "averageCostUsd" DECIMAL(18,6);
ALTER TABLE "products" ADD COLUMN "valuedQuantity" INTEGER;
ALTER TABLE "products" ADD COLUMN "inventoryValueUsd" DECIMAL(18,6);
ALTER TABLE "products" ADD COLUMN "costBasis" TEXT;
ALTER TABLE "products" ADD COLUMN "costStartingValueUsd" DECIMAL(18,6);
ALTER TABLE "products" ADD COLUMN "costBackfilledAt" TIMESTAMP(3);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "products" WHERE "priceCurrency" = 'LBP' AND "costPrice" IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM "exchange_rates" WHERE "fromCurrency" = 'USD' AND "toCurrency" = 'LBP' AND "effectiveFrom" <= CURRENT_TIMESTAMP AND "rate" > 0) THEN
    RAISE EXCEPTION 'LBP inventory costing needs a USD/LBP exchange rate on or before the migration date';
  END IF;
END;
$$;

UPDATE "products" SET "valuedQuantity" = "stockQuantity" + COALESCE((
  SELECT SUM(l."quantity") FROM "stock_transfer_lines" l
  WHERE l."productId" = "products"."id"
    AND l."transferId" IN (SELECT "id" FROM "stock_transfers" WHERE "status" = 'SENT')
),0) WHERE "valuedQuantity" IS NULL;

-- Use the original price/rate, never the rounded average, to establish value.
UPDATE "products" SET "inventoryValueUsd" = CASE
  WHEN "costPrice" IS NULL THEN 0
  ELSE CASE "priceCurrency" WHEN 'USD' THEN ROUND("costPrice" * "valuedQuantity",6)
  ELSE ROUND("costPrice" * "valuedQuantity" / (
    SELECT r."rate" FROM "exchange_rates" r
    WHERE r."fromCurrency" = 'USD' AND r."toCurrency" = 'LBP' AND r."effectiveFrom" <= CURRENT_TIMESTAMP AND r."rate" > 0
    ORDER BY r."effectiveFrom" DESC, r."createdAt" DESC, r."id" DESC LIMIT 1
  ),6) END END
WHERE "inventoryValueUsd" IS NULL;

UPDATE "products" SET "averageCostUsd" = CASE WHEN "valuedQuantity" > 0 THEN ROUND("inventoryValueUsd" / "valuedQuantity",6) ELSE NULL END WHERE "averageCostUsd" IS NULL;
UPDATE "products" SET "costBasis" = CASE WHEN "costPrice" IS NULL THEN 'MISSING' ELSE 'ESTIMATED' END WHERE "costBasis" IS NULL;
UPDATE "products" SET "costStartingValueUsd" = "inventoryValueUsd" WHERE "costStartingValueUsd" IS NULL;
UPDATE "products" SET "costBackfilledAt" = CURRENT_TIMESTAMP WHERE "costBackfilledAt" IS NULL;

ALTER TABLE "products" ALTER COLUMN "valuedQuantity" SET DEFAULT 0;
ALTER TABLE "products" ALTER COLUMN "valuedQuantity" SET NOT NULL;
ALTER TABLE "products" ALTER COLUMN "inventoryValueUsd" SET DEFAULT 0;
ALTER TABLE "products" ALTER COLUMN "inventoryValueUsd" SET NOT NULL;
ALTER TABLE "products" ALTER COLUMN "costBasis" SET DEFAULT 'MISSING';
ALTER TABLE "products" ALTER COLUMN "costBasis" SET NOT NULL;
ALTER TABLE "products" ALTER COLUMN "costStartingValueUsd" SET DEFAULT 0;
ALTER TABLE "products" ALTER COLUMN "costStartingValueUsd" SET NOT NULL;
ALTER TABLE "products" ALTER COLUMN "costBackfilledAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "products" ALTER COLUMN "costBackfilledAt" SET NOT NULL;
ALTER TABLE "products" ADD CONSTRAINT "products_cost_value_nonnegative" CHECK ("inventoryValueUsd" >= 0 AND "costStartingValueUsd" >= 0 AND "valuedQuantity" >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_cost_basis_valid" CHECK ("costBasis" IN ('ACTUAL','ESTIMATED','MISSING'));
ALTER TABLE "products" ADD CONSTRAINT "products_cost_average_nonnegative" CHECK ("averageCostUsd" IS NULL OR "averageCostUsd" >= 0);

ALTER TABLE "stock_movements" ADD COLUMN "unitCostUsd" DECIMAL(18,6);
ALTER TABLE "stock_movements" ADD COLUMN "costUsd" DECIMAL(18,6);
ALTER TABLE "stock_movements" ADD COLUMN "costBasis" TEXT;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_cost_snapshot_valid" CHECK (("unitCostUsd" IS NULL AND "costUsd" IS NULL AND "costBasis" IS NULL) OR ("unitCostUsd" IS NOT NULL AND "unitCostUsd" >= 0 AND "costUsd" IS NOT NULL AND "costUsd" * "quantityChange" >= 0 AND "costBasis" IS NOT NULL AND "costBasis" IN ('ACTUAL','ESTIMATED','MISSING')));

ALTER TABLE "sales_order_stock_fulfillments" ADD COLUMN "unitCostUsd" DECIMAL(18,6);
ALTER TABLE "sales_order_stock_fulfillments" ADD COLUMN "costUsd" DECIMAL(18,6);
ALTER TABLE "sales_order_stock_fulfillments" ADD COLUMN "costBasis" TEXT;
ALTER TABLE "sales_order_stock_fulfillments" ADD CONSTRAINT "sales_fulfillments_cost_snapshot_valid" CHECK (("unitCostUsd" IS NULL AND "costUsd" IS NULL AND "costBasis" IS NULL) OR ("unitCostUsd" IS NOT NULL AND "unitCostUsd" >= 0 AND "costUsd" IS NOT NULL AND "costUsd" >= 0 AND "costBasis" IS NOT NULL AND "costBasis" IN ('ACTUAL','ESTIMATED','MISSING')));

ALTER TABLE "sales_return_items" ADD COLUMN "unitCostUsd" DECIMAL(18,6);
ALTER TABLE "sales_return_items" ADD COLUMN "costUsd" DECIMAL(18,6);
ALTER TABLE "sales_return_items" ADD COLUMN "costBasis" TEXT;
ALTER TABLE "sales_return_items" ADD COLUMN "damagedLossUsd" DECIMAL(18,6) NOT NULL DEFAULT 0;
ALTER TABLE "sales_return_items" ADD COLUMN "recoveredAt" TIMESTAMP(3);
ALTER TABLE "sales_return_items" ADD COLUMN "recoveredById" UUID REFERENCES "users"("id") ON DELETE RESTRICT;
ALTER TABLE "sales_return_items" ADD COLUMN "recoveryReason" TEXT;
ALTER TABLE "sales_return_items" ADD COLUMN "recoveryStockMovementId" UUID REFERENCES "stock_movements"("id") ON DELETE RESTRICT;
CREATE UNIQUE INDEX "sales_return_items_recoveryStockMovementId_key" ON "sales_return_items"("recoveryStockMovementId");
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_returns_cost_snapshot_valid" CHECK (("unitCostUsd" IS NULL AND "costUsd" IS NULL AND "costBasis" IS NULL) OR ("unitCostUsd" IS NOT NULL AND "unitCostUsd" >= 0 AND "costUsd" IS NOT NULL AND "costUsd" * "quantity" >= 0 AND "costBasis" IS NOT NULL AND "costBasis" IN ('ACTUAL','ESTIMATED','MISSING')));
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_returns_damage_loss_valid" CHECK ("damagedLossUsd" * "quantity" >= 0 AND ("recoveredAt" IS NULL OR ("recoveryStockMovementId" IS NOT NULL AND "recoveredById" IS NOT NULL AND "recoveryReason" IS NOT NULL AND length(trim("recoveryReason")) > 0 AND "damagedLossUsd" = 0)));

CREATE TABLE "inventory_cost_adjustments" (
  "id" UUID NOT NULL PRIMARY KEY,
  "productId" UUID NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "branchId" UUID NOT NULL REFERENCES "branches"("id") ON DELETE RESTRICT,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('COST_ADJUSTMENT','TRANSFER_LOSS')),
  "quantityDelta" INTEGER NOT NULL DEFAULT 0,
  "amountUsd" DECIMAL(18,6) NOT NULL,
  "referenceId" UUID NOT NULL,
  "reason" TEXT NOT NULL CHECK (length(trim("reason")) > 0),
  "createdById" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_cost_adjustments_kind_referenceId_key" UNIQUE ("kind","referenceId"),
  CONSTRAINT "inventory_cost_adjustments_loss_valid" CHECK (("kind" = 'TRANSFER_LOSS' AND "quantityDelta" < 0 AND "amountUsd" <= 0) OR ("kind" = 'COST_ADJUSTMENT' AND "quantityDelta" = 0))
);
CREATE INDEX "inventory_cost_adjustments_productId_createdAt_idx" ON "inventory_cost_adjustments"("productId","createdAt");
CREATE INDEX "inventory_cost_adjustments_branchId_createdAt_idx" ON "inventory_cost_adjustments"("branchId","createdAt");
COMMIT;
