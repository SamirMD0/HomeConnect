ALTER TABLE sync_worker_state ADD COLUMN customer_advances_supported BOOLEAN NOT NULL DEFAULT false;

-- Advance activity re-sends its customer; no expense, cheque or exchange payload is added to the phone.
CREATE FUNCTION sync_capture_customer_advance_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb; old_row jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD); ELSE r := to_jsonb(NEW); END IF;
  IF NOT (r ? 'customerId') THEN
    SELECT jsonb_build_object('customerId', a."customerId", 'branchId', a."branchId") INTO r FROM customer_advances a WHERE a.id = (r ->> 'advanceId')::uuid;
  END IF;
  INSERT INTO sync_changes(entity, entity_id, branch_id, op)
    SELECT 'customer', (r ->> 'customerId')::uuid, (r ->> 'branchId')::uuid, 'upsert' WHERE r ->> 'customerId' IS NOT NULL;
  IF TG_OP = 'UPDATE' THEN
    old_row := to_jsonb(OLD);
    IF old_row ? 'customerId' AND ROW(old_row ->> 'customerId', old_row ->> 'branchId') IS DISTINCT FROM ROW(r ->> 'customerId', r ->> 'branchId') THEN
      INSERT INTO sync_changes(entity, entity_id, branch_id, op) VALUES ('customer', (old_row ->> 'customerId')::uuid, (old_row ->> 'branchId')::uuid, 'upsert');
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_customer_advances AFTER INSERT OR UPDATE OR DELETE ON customer_advances FOR EACH ROW EXECUTE FUNCTION sync_capture_customer_advance_activity();
CREATE TRIGGER sync_changes_customer_advance_applications AFTER INSERT OR UPDATE OR DELETE ON customer_advance_applications FOR EACH ROW EXECUTE FUNCTION sync_capture_customer_advance_activity();
CREATE TRIGGER sync_changes_customer_advance_refunds AFTER INSERT OR UPDATE OR DELETE ON customer_advance_refunds FOR EACH ROW EXECUTE FUNCTION sync_capture_customer_advance_activity();
