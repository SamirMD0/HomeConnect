-- M10 New sale: where each sale line takes its stock from. Additive only;
-- lines made by older screens keep NULL.
CREATE TYPE "SaleLineStockSource" AS ENUM ('HERE', 'FROM_BRANCH', 'TRANSFER', 'WAITING');

ALTER TABLE "sales_order_items"
  ADD COLUMN "stockSource" "SaleLineStockSource",
  ADD COLUMN "stockSourceBranchId" UUID,
  ADD COLUMN "stockTransferId" UUID;

ALTER TABLE "sales_order_items"
  ADD CONSTRAINT "sales_order_items_stockSourceBranchId_fkey" FOREIGN KEY ("stockSourceBranchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sales_order_items_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES "stock_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- A line from another place names it; a transfer line names its transfer.
  ADD CONSTRAINT "sales_order_items_stock_source_check" CHECK (
    ("stockSource" IS NULL AND "stockSourceBranchId" IS NULL AND "stockTransferId" IS NULL)
    OR ("stockSource" IN ('HERE', 'WAITING') AND "stockTransferId" IS NULL)
    OR ("stockSource" = 'FROM_BRANCH' AND "stockSourceBranchId" IS NOT NULL AND "stockTransferId" IS NOT NULL)
    OR ("stockSource" = 'TRANSFER' AND "stockSourceBranchId" IS NOT NULL AND "stockTransferId" IS NOT NULL)
  );

CREATE INDEX "sales_order_items_stockTransferId_idx" ON "sales_order_items"("stockTransferId");
