-- M1 funds box on the phone: boxes, expense categories and vouchers join the sync log.
-- Balances are not in these records (they are figures), so a box's balance change sends nothing.
ALTER TABLE sync_worker_state ADD COLUMN user_records_supported BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE sync_worker_state ADD COLUMN voucher_expiry_through TIMESTAMPTZ(6) NULL;

CREATE FUNCTION sync_capture_cash_boxes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r cash_boxes%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('treasury_box', r."id", r."branchId", CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_cash_boxes AFTER INSERT OR DELETE ON cash_boxes FOR EACH ROW EXECUTE FUNCTION sync_capture_cash_boxes();
CREATE TRIGGER sync_changes_cash_boxes_update AFTER UPDATE ON cash_boxes FOR EACH ROW
  WHEN (ROW(OLD."name", OLD."kind", OLD."currency", OLD."ownerUserId", OLD."isActive", OLD."branchId")
    IS DISTINCT FROM ROW(NEW."name", NEW."kind", NEW."currency", NEW."ownerUserId", NEW."isActive", NEW."branchId"))
  EXECUTE FUNCTION sync_capture_cash_boxes();

-- A keeper change re-sends its box.
CREATE FUNCTION sync_capture_cash_box_keepers() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE box_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN box_id := OLD."boxId"; ELSE box_id := NEW."boxId"; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'treasury_box', b.id, b."branchId", 'upsert' FROM cash_boxes b WHERE b.id = box_id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_cash_box_keepers AFTER INSERT OR UPDATE OR DELETE ON cash_box_keepers FOR EACH ROW EXECUTE FUNCTION sync_capture_cash_box_keepers();

CREATE FUNCTION sync_capture_expense_categories() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r expense_categories%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('expense_category', r."id", NULL, CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_expense_categories AFTER INSERT OR UPDATE OR DELETE ON expense_categories FOR EACH ROW EXECUTE FUNCTION sync_capture_expense_categories();

CREATE FUNCTION sync_capture_treasury_vouchers() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r treasury_vouchers%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('treasury_voucher', r."id", r."branchId", CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_treasury_vouchers AFTER INSERT OR UPDATE OR DELETE ON treasury_vouchers FOR EACH ROW EXECUTE FUNCTION sync_capture_treasury_vouchers();
