CREATE FUNCTION sync_capture_branch_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO "sync_changes" ("entity", "entity_id", "branch_id", "op")
    VALUES ('product', NEW."productId", NULL, 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER "sync_changes_branch_stock" AFTER INSERT OR UPDATE ON "product_branch_stock"
FOR EACH ROW EXECUTE FUNCTION sync_capture_branch_stock();

CREATE FUNCTION sync_capture_transfer_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO "sync_changes" ("entity", "entity_id", "branch_id", "op")
    VALUES ('product', NEW."productId", NULL, 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER "sync_changes_transfer_line" AFTER INSERT OR UPDATE ON "stock_transfer_lines"
FOR EACH ROW EXECUTE FUNCTION sync_capture_transfer_line();

CREATE FUNCTION sync_capture_stock_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO "sync_changes" ("entity", "entity_id", "branch_id", "op")
    SELECT 'product', l."productId", NULL, 'upsert' FROM "stock_transfer_lines" l WHERE l."transferId" = NEW."id";
  RETURN NULL;
END;
$$;
CREATE TRIGGER "sync_changes_stock_transfer" AFTER INSERT OR UPDATE ON "stock_transfers"
FOR EACH ROW EXECUTE FUNCTION sync_capture_stock_transfer();

-- Worker bookkeeping only: existing devices receive the new optional fields.
UPDATE "sync_worker_state" SET "snapshot_done" = false, "snapshot_progress" = NULL;
