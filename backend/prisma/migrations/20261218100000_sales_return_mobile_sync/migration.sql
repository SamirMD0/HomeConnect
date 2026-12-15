-- M5 returns and approvals on the phone: posted returns and return requests join
-- the sync log. A phone keeps returns of the last 90 days, anything waiting for an
-- admin, and decided requests of the last 90 days; a daily sweep expires the rest.

-- Phone copies of returns and decided requests older than 90 days are expired by a daily sweep.
ALTER TABLE "sync_worker_state" ADD COLUMN "sales_return_expiry_through" TIMESTAMPTZ(6);

-- A posted return, a review mark or a reversal re-sends the return, and a reversal re-sends the
-- return it mirrors (its record says "reversed"). The function and trigger already exist (they
-- re-send the order and customer), so they are extended in place, not created again.
CREATE OR REPLACE FUNCTION sync_capture_sales_returns() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r sales_returns%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
  SELECT DISTINCT entity, entity_id, branch_id, op FROM (
    SELECT 'sales_order'::text AS entity, r."salesOrderId" AS entity_id, r."branchId" AS branch_id, 'upsert'::text AS op
    UNION SELECT 'customer', c.id, c."branchId", 'upsert' FROM customers c WHERE c.id = r."customerId"
  ) AS targets(entity, entity_id, branch_id, op) WHERE entity_id IS NOT NULL;
  -- Reparenting invalidates the former owner as well, including branch transfers.
  IF TG_OP = 'UPDATE' AND ROW(OLD."salesOrderId", OLD."customerId", OLD."branchId") IS DISTINCT FROM ROW(NEW."salesOrderId", NEW."customerId", NEW."branchId") THEN
    r := OLD;
    INSERT INTO sync_changes (entity, entity_id, branch_id, op)
  SELECT DISTINCT entity, entity_id, branch_id, op FROM (
    SELECT 'sales_order'::text AS entity, r."salesOrderId" AS entity_id, r."branchId" AS branch_id, 'upsert'::text AS op
    UNION SELECT 'customer', c.id, c."branchId", 'upsert' FROM customers c WHERE c.id = r."customerId"
  ) AS targets(entity, entity_id, branch_id, op) WHERE entity_id IS NOT NULL;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    INSERT INTO sync_changes (entity, entity_id, branch_id, op)
      VALUES ('sales_return', NEW.id, NEW."branchId", 'upsert');
    IF NEW."reversesReturnId" IS NOT NULL THEN
      INSERT INTO sync_changes (entity, entity_id, branch_id, op)
        SELECT 'sales_return', r2.id, r2."branchId", 'upsert' FROM sales_returns r2 WHERE r2.id = NEW."reversesReturnId";
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- A request exists once for its requester (user-scoped) and once for every administrator.
CREATE FUNCTION sync_capture_sales_return_requests() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT e.entity, NEW.id, o."branchId", 'upsert'
    FROM sales_orders o CROSS JOIN (VALUES ('sales_return_request'), ('sales_return_request_all')) AS e(entity)
    WHERE o.id = NEW."salesOrderId";
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_sales_return_requests AFTER INSERT OR UPDATE ON sales_return_requests
  FOR EACH ROW EXECUTE FUNCTION sync_capture_sales_return_requests();

-- A return record carries its customer's name and phone and its products' names:
-- changing those re-sends the returns phones hold (last 90 days, or waiting for review),
-- and the requests phones hold (waiting, or decided in the last 90 days).
CREATE FUNCTION sync_capture_sales_return_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'sales_return', r.id, r."branchId", 'upsert' FROM sales_returns r
    WHERE (CASE WHEN TG_TABLE_NAME = 'customers' THEN r."customerId" = NEW.id
             ELSE EXISTS (SELECT 1 FROM sales_return_items i WHERE i."salesReturnId" = r.id AND i."productId" = NEW.id) END)
      AND (r."processedAt" >= now() - interval '90 days' OR (r."reviewStatus" = 'PENDING_REVIEW' AND r."reversesReturnId" IS NULL));
  IF TG_TABLE_NAME = 'customers' THEN
    INSERT INTO sync_changes (entity, entity_id, branch_id, op)
      SELECT e.entity, q.id, o."branchId", 'upsert'
      FROM sales_return_requests q
      JOIN sales_orders o ON o.id = q."salesOrderId"
      CROSS JOIN (VALUES ('sales_return_request'), ('sales_return_request_all')) AS e(entity)
      WHERE o."customerId" = NEW.id AND (q.status = 'PENDING' OR q."decidedAt" >= now() - interval '90 days');
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_sales_return_customer AFTER UPDATE OF name, phone ON customers
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.phone IS DISTINCT FROM NEW.phone)
  EXECUTE FUNCTION sync_capture_sales_return_parent();
CREATE TRIGGER sync_changes_sales_return_product AFTER UPDATE OF name, model, barcode, sku ON products
  FOR EACH ROW WHEN (ROW(OLD.name, OLD.model, OLD.barcode, OLD.sku) IS DISTINCT FROM ROW(NEW.name, NEW.model, NEW.barcode, NEW.sku))
  EXECUTE FUNCTION sync_capture_sales_return_parent();

-- Phones must also receive the returns and requests that already exist.
UPDATE "sync_worker_state" SET "snapshot_done" = false, "snapshot_progress" = NULL;
