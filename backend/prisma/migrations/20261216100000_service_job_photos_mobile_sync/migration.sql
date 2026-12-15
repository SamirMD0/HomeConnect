-- M3 repairs on the phone: service job photos, serial and accessories on a job,
-- a repeat-safe create, and service jobs join the sync log.

ALTER TABLE "service_jobs" ADD COLUMN "serialNumber" VARCHAR(120);
ALTER TABLE "service_jobs" ADD COLUMN "accessoriesReceived" TEXT;
ALTER TABLE "service_jobs" ADD COLUMN "idempotencyKey" VARCHAR(128);
CREATE UNIQUE INDEX "service_jobs_idempotencyKey_key" ON "service_jobs"("idempotencyKey");

CREATE TYPE "ServiceJobPhotoStage" AS ENUM ('INTAKE', 'DELIVERY');

CREATE TABLE "service_job_photos" (
    "id" UUID NOT NULL,
    "serviceJobId" UUID NOT NULL,
    "stage" "ServiceJobPhotoStage" NOT NULL,
    "filename" VARCHAR(64) NOT NULL,
    "mime" VARCHAR(64) NOT NULL,
    "bytes" INTEGER NOT NULL,
    "data" BYTEA,
    "clientKey" VARCHAR(128),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "service_job_photos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "service_job_photos_clientKey_key" ON "service_job_photos"("clientKey");
CREATE INDEX "service_job_photos_serviceJobId_stage_idx" ON "service_job_photos"("serviceJobId", "stage");
ALTER TABLE "service_job_photos" ADD CONSTRAINT "service_job_photos_serviceJobId_fkey" FOREIGN KEY ("serviceJobId") REFERENCES "service_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_job_photos" ADD CONSTRAINT "service_job_photos_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_job_photos" ADD CONSTRAINT "service_job_photos_size_check" CHECK (bytes > 0 AND bytes <= 8388608);

-- Phone copies of jobs closed more than 90 days ago are expired by a daily sweep.
ALTER TABLE "sync_worker_state" ADD COLUMN "service_job_expiry_through" TIMESTAMPTZ(6);

-- A job's record: number, customer, device, fault, status, dates, estimate, photo counts.
CREATE FUNCTION sync_capture_service_jobs() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r service_jobs%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('service_job', r."id", r."branchId", CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_service_jobs AFTER INSERT OR UPDATE OR DELETE ON service_jobs FOR EACH ROW EXECUTE FUNCTION sync_capture_service_jobs();

-- A photo added or removed re-sends its job (the record counts photos per stage).
CREATE FUNCTION sync_capture_service_job_photos() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE job_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN job_id := OLD."serviceJobId"; ELSE job_id := NEW."serviceJobId"; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'service_job', j.id, j."branchId", 'upsert' FROM service_jobs j WHERE j.id = job_id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_service_job_photos AFTER INSERT OR DELETE ON service_job_photos FOR EACH ROW EXECUTE FUNCTION sync_capture_service_job_photos();

-- A job record carries its customer's name and phone and its product's name and model:
-- changing those re-sends the jobs phones hold (open, or closed in the last 90 days).
CREATE FUNCTION sync_capture_service_job_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'service_job', j.id, j."branchId", 'upsert' FROM service_jobs j
    WHERE (CASE WHEN TG_TABLE_NAME = 'customers' THEN j."customerId" ELSE j."productId" END) = NEW.id
      AND (j.status NOT IN ('DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'CANCELLED', 'NOT_REPAIRABLE')
        OR COALESCE(j."completedAt", j."cancelledAt", j."updatedAt") >= now() - interval '90 days');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_service_job_customer AFTER UPDATE OF name, phone ON customers
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.phone IS DISTINCT FROM NEW.phone)
  EXECUTE FUNCTION sync_capture_service_job_parent();
CREATE TRIGGER sync_changes_service_job_product AFTER UPDATE OF name, model ON products
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.model IS DISTINCT FROM NEW.model)
  EXECUTE FUNCTION sync_capture_service_job_parent();

-- Phones must also receive the jobs that already exist (and, with them, every
-- entity added since the last full copy): start a fresh snapshot.
UPDATE "sync_worker_state" SET "snapshot_done" = false, "snapshot_progress" = NULL;
