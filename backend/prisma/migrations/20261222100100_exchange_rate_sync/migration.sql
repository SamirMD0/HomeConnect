-- M10: phones need the day's USD to LBP rate to check a split payment
-- (USD plus LBP) before the sale is queued. A rate is shop-wide, never a balance.
CREATE FUNCTION sync_capture_exchange_rate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op) VALUES ('exchange_rate', NEW.id, NULL, 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_exchange_rates AFTER INSERT OR UPDATE ON exchange_rates
  FOR EACH ROW EXECUTE FUNCTION sync_capture_exchange_rate();
