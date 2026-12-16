-- M9 stock exceptions: "Missing – to check" and "Not sellable" entries per
-- product, branch and quantity. Sellable stock never goes negative; units that
-- leave it with a reason are held here (EXCEPTION_HOLD / EXCEPTION_RELEASE
-- movements, value unchanged). Additive only: two new tables, their triggers,
-- and no snapshot reset (no exception exists before this migration).

-- CreateTable
CREATE TABLE "stock_exceptions" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "productId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "heldQuantity" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'REPORT',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "idempotencyKey" TEXT,
    "importId" UUID,
    "reportedById" UUID NOT NULL,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closeReason" TEXT,
    "closeNote" TEXT,
    "closedById" UUID,
    "closedAt" TIMESTAMP(3),
    "salesOrderId" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_exception_events" (
    "id" UUID NOT NULL,
    "exceptionId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "note" TEXT,
    "byId" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_exception_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_exceptions_idempotencyKey_key" ON "stock_exceptions"("idempotencyKey");

-- CreateIndex
CREATE INDEX "stock_exceptions_branchId_kind_status_idx" ON "stock_exceptions"("branchId", "kind", "status");

-- CreateIndex
CREATE INDEX "stock_exceptions_productId_idx" ON "stock_exceptions"("productId");

-- CreateIndex
CREATE INDEX "stock_exceptions_kind_status_reportedAt_idx" ON "stock_exceptions"("kind", "status", "reportedAt");

-- CreateIndex
CREATE INDEX "stock_exception_events_exceptionId_at_idx" ON "stock_exception_events"("exceptionId", "at");

-- AddForeignKey
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_exception_events" ADD CONSTRAINT "stock_exception_events_exceptionId_fkey" FOREIGN KEY ("exceptionId") REFERENCES "stock_exceptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_exception_events" ADD CONSTRAINT "stock_exception_events_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- What each column may hold.
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_kind_check" CHECK ("kind" IN ('MISSING', 'NOT_SELLABLE'));
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_status_check" CHECK (
  ("kind" = 'MISSING' AND "status" IN ('OPEN', 'CLOSED'))
  OR ("kind" = 'NOT_SELLABLE' AND "status" IN ('WAITING_REPAIR', 'SENT_TO_SUPPLIER', 'BACK_TO_STOCK', 'WRITTEN_OFF')));
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_quantity_check" CHECK ("quantity" > 0 AND "heldQuantity" >= 0 AND "heldQuantity" <= "quantity");
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_source_check" CHECK ("source" IN ('REPORT', 'IMPORT'));
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_close_check" CHECK (
  ("status" IN ('CLOSED', 'BACK_TO_STOCK', 'WRITTEN_OFF')) = ("closedAt" IS NOT NULL AND "closedById" IS NOT NULL)
  AND ("closeReason" IS NULL OR ("kind" = 'MISSING' AND "status" = 'CLOSED' AND "closeReason" IN ('FOUND', 'SALE', 'LOST')))
  AND ("kind" <> 'MISSING' OR "status" <> 'CLOSED' OR "closeReason" IS NOT NULL)
  AND ("closedAt" IS NULL OR "heldQuantity" = 0));
ALTER TABLE "stock_exception_events" ADD CONSTRAINT "stock_exception_events_action_check" CHECK ("action" IN ('REPORTED', 'STATUS', 'CLOSED'));

-- Never deleted; the history is append-only.
CREATE FUNCTION stock_exception_refuse_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Stock exceptions and their history are never deleted' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER stock_exceptions_no_delete BEFORE DELETE ON stock_exceptions
  FOR EACH ROW EXECUTE FUNCTION stock_exception_refuse_delete();
CREATE TRIGGER stock_exception_events_append_only BEFORE UPDATE OR DELETE ON stock_exception_events
  FOR EACH ROW EXECUTE FUNCTION stock_exception_refuse_delete();

-- Phones: an exception is an ordinary branch record.
CREATE FUNCTION sync_capture_stock_exception() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op) VALUES ('stock_exception', NEW.id, NEW."branchId", 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_stock_exceptions AFTER INSERT OR UPDATE ON stock_exceptions
  FOR EACH ROW EXECUTE FUNCTION sync_capture_stock_exception();

-- The record carries its product's names: renaming one re-sends the open entries.
CREATE FUNCTION sync_capture_stock_exception_product() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'stock_exception', e.id, e."branchId", 'upsert' FROM stock_exceptions e
    WHERE e."productId" = NEW.id AND e."closedAt" IS NULL;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_stock_exception_product AFTER UPDATE OF name, model, sku, barcode ON products
  FOR EACH ROW WHEN (ROW(OLD.name, OLD.model, OLD.sku, OLD.barcode) IS DISTINCT FROM ROW(NEW.name, NEW.model, NEW.sku, NEW.barcode))
  EXECUTE FUNCTION sync_capture_stock_exception_product();
