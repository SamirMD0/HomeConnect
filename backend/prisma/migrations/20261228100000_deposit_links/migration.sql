-- A deposit may be reserved for an undelivered sale, or come from an old prepaid purchase.
ALTER TABLE customer_advances ADD COLUMN "salesOrderId" UUID, ADD COLUMN "prepaidPurchaseId" UUID;
ALTER TABLE customer_advances ADD CONSTRAINT "customer_advances_salesOrderId_fkey"
  FOREIGN KEY ("salesOrderId") REFERENCES sales_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE customer_advances ADD CONSTRAINT "customer_advances_salesOrderId_branchId_fkey"
  FOREIGN KEY ("salesOrderId", "branchId") REFERENCES sales_orders(id, "branchId") ON DELETE RESTRICT;
ALTER TABLE customer_advances ADD CONSTRAINT "customer_advances_prepaidPurchaseId_fkey"
  FOREIGN KEY ("prepaidPurchaseId") REFERENCES prepaid_purchases(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "customer_advances_salesOrderId_idx" ON customer_advances("salesOrderId");
CREATE INDEX "customer_advances_prepaidPurchaseId_idx" ON customer_advances("prepaidPurchaseId");
