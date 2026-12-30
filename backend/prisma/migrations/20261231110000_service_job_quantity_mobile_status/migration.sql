-- How many units of the product one repair covers. Existing jobs are one unit.
ALTER TABLE "service_jobs" ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "service_jobs" ADD CONSTRAINT "service_jobs_quantity_check" CHECK ("quantity" BETWEEN 1 AND 999);

-- Phones ask who takes a workshop repair, so every phone keeps the admins' names
-- (nothing else of the user). Someone who is no longer an active admin loads as
-- nothing, which reaches the phones as a removal.
CREATE FUNCTION sync_capture_repairers() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r users%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('repairer', r.id, NULL, CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_repairers_added AFTER INSERT ON users
  FOR EACH ROW WHEN (NEW.role = 'ADMIN') EXECUTE FUNCTION sync_capture_repairers();
CREATE TRIGGER sync_changes_repairers_removed AFTER DELETE ON users
  FOR EACH ROW WHEN (OLD.role = 'ADMIN') EXECUTE FUNCTION sync_capture_repairers();
CREATE TRIGGER sync_changes_repairers_changed AFTER UPDATE ON users
  FOR EACH ROW WHEN ((OLD.role = 'ADMIN' OR NEW.role = 'ADMIN')
    AND ROW(OLD."fullName", OLD.role, OLD."isActive", OLD."deletedAt") IS DISTINCT FROM ROW(NEW."fullName", NEW.role, NEW."isActive", NEW."deletedAt"))
  EXECUTE FUNCTION sync_capture_repairers();

-- A job record now names the admin who took it and its supplier: a new name re-sends
-- the jobs phones hold (open, or closed in the last 90 days).
CREATE FUNCTION sync_capture_service_job_names() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'service_job', j.id, j."branchId", 'upsert' FROM service_jobs j
    WHERE (CASE WHEN TG_TABLE_NAME = 'users' THEN j."repairById" ELSE j."supplierId" END) = NEW.id
      AND (j.status NOT IN ('DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'CANCELLED', 'NOT_REPAIRABLE')
        OR COALESCE(j."completedAt", j."cancelledAt", j."updatedAt") >= now() - interval '90 days');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_service_job_repairer AFTER UPDATE OF "fullName" ON users
  FOR EACH ROW WHEN (OLD."fullName" IS DISTINCT FROM NEW."fullName") EXECUTE FUNCTION sync_capture_service_job_names();
CREATE TRIGGER sync_changes_service_job_supplier AFTER UPDATE OF name ON suppliers
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION sync_capture_service_job_names();

-- The admins that already exist go out as ordinary changes, so no phone needs a fresh copy of everything.
INSERT INTO sync_changes (entity, entity_id, branch_id, op)
  SELECT 'repairer', u.id, NULL, 'upsert' FROM users u WHERE u.role = 'ADMIN' AND u."isActive" AND u."deletedAt" IS NULL;
