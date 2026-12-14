-- M4 stock across branches and products on the phone: stock transfers join the
-- sync log (one record per branch side), branch names are sent for the
-- destination picker, and a phone's "add product" is repeat-safe.

ALTER TABLE "products" ADD COLUMN "idempotencyKey" VARCHAR(128);
CREATE UNIQUE INDEX "products_idempotencyKey_key" ON "products"("idempotencyKey");

-- Phone copies of transfers closed more than 90 days ago are expired by a daily sweep.
ALTER TABLE "sync_worker_state" ADD COLUMN "stock_transfer_expiry_through" TIMESTAMPTZ(6);

-- Both branches of a transfer get their own record (the relay scopes a record to one branch).
CREATE FUNCTION sync_capture_stock_transfer_records() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('stock_transfer_out', NEW.id, NEW."fromBranchId", 'upsert'),
           ('stock_transfer_in', NEW.id, NEW."toBranchId", 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_stock_transfer_records AFTER INSERT OR UPDATE ON stock_transfers
  FOR EACH ROW EXECUTE FUNCTION sync_capture_stock_transfer_records();

-- A transfer record carries its products' and branches' names: renaming one
-- re-sends the transfers phones hold (open, or closed in the last 90 days).
CREATE FUNCTION sync_capture_stock_transfer_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT side.entity, t.id, side.branch_id, 'upsert'
    FROM stock_transfers t
    CROSS JOIN LATERAL (VALUES ('stock_transfer_out', t."fromBranchId"), ('stock_transfer_in', t."toBranchId")) AS side(entity, branch_id)
    WHERE (CASE WHEN TG_TABLE_NAME = 'products'
             THEN EXISTS (SELECT 1 FROM stock_transfer_lines l WHERE l."transferId" = t.id AND l."productId" = NEW.id)
             ELSE t."fromBranchId" = NEW.id OR t."toBranchId" = NEW.id END)
      AND (t.status IN ('DRAFT', 'SENT') OR COALESCE(t."receivedAt", t."cancelledAt") >= now() - interval '90 days');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_stock_transfer_product AFTER UPDATE OF name, model, sku, barcode ON products
  FOR EACH ROW WHEN (ROW(OLD.name, OLD.model, OLD.sku, OLD.barcode) IS DISTINCT FROM ROW(NEW.name, NEW.model, NEW.sku, NEW.barcode))
  EXECUTE FUNCTION sync_capture_stock_transfer_parent();
CREATE TRIGGER sync_changes_stock_transfer_branch AFTER UPDATE OF name ON branches
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION sync_capture_stock_transfer_parent();

CREATE FUNCTION sync_capture_transfer_branches() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r branches%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('transfer_branch', r.id, NULL, CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_transfer_branches AFTER INSERT OR UPDATE OF name, "isActive" OR DELETE ON branches
  FOR EACH ROW EXECUTE FUNCTION sync_capture_transfer_branches();

-- Phones must also receive the transfers and branch names that already exist.
UPDATE "sync_worker_state" SET "snapshot_done" = false, "snapshot_progress" = NULL;
