-- M6 price cards and labels on the phone: a print queue the phone fills and the desktop prints from,
-- and the records that tell a phone about its requests and about a product's card.
-- A phone keeps its print requests for 30 days after they are printed or dismissed (a daily sweep expires them).

-- CreateTable
CREATE TABLE "print_jobs" (
    "id" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestFingerprint" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "branchId" UUID NOT NULL,
    "templateId" UUID,
    "copies" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT,
    "requestedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "printedAt" TIMESTAMP(3),
    "printedById" UUID,
    "dismissedAt" TIMESTAMP(3),
    "dismissedById" UUID,
    "dismissReason" TEXT,

    CONSTRAINT "print_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "print_jobs_kind_check" CHECK ("kind" IN ('PRICING_CARD', 'LABEL')),
    CONSTRAINT "print_jobs_status_check" CHECK ("status" IN ('WAITING', 'PRINTED', 'DISMISSED')),
    CONSTRAINT "print_jobs_copies_check" CHECK ("copies" BETWEEN 1 AND 20)
);

-- CreateTable
CREATE TABLE "print_job_items" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "printedPrice" DECIMAL(12,2),
    "printedCurrency" TEXT,

    CONSTRAINT "print_job_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "print_jobs_idempotencyKey_key" ON "print_jobs"("idempotencyKey");
CREATE INDEX "print_jobs_branchId_status_createdAt_idx" ON "print_jobs"("branchId", "status", "createdAt");
CREATE INDEX "print_jobs_requestedById_createdAt_idx" ON "print_jobs"("requestedById", "createdAt");
CREATE UNIQUE INDEX "print_job_items_jobId_productId_key" ON "print_job_items"("jobId", "productId");
CREATE INDEX "print_job_items_productId_idx" ON "print_job_items"("productId");

-- AddForeignKey
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "pricing_card_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_printedById_fkey" FOREIGN KEY ("printedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_dismissedById_fkey" FOREIGN KEY ("dismissedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "print_job_items" ADD CONSTRAINT "print_job_items_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "print_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "print_job_items" ADD CONSTRAINT "print_job_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Phone copies of requests closed more than 30 days ago are expired by a daily sweep.
ALTER TABLE "sync_worker_state" ADD COLUMN "print_job_expiry_through" TIMESTAMPTZ(6);

-- A request is a user-scoped record for the person who made it. It is re-sent when it is created,
-- printed or dismissed, and when its items arrive (the job row is written first). Printing a pricing
-- card also changes the card status carried on each of its products.
CREATE FUNCTION sync_capture_print_jobs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_TABLE_NAME = 'print_jobs' THEN
    INSERT INTO sync_changes (entity, entity_id, branch_id, op) VALUES ('print_job', NEW.id, NEW."branchId", 'upsert');
    IF TG_OP = 'UPDATE' AND NEW.kind = 'PRICING_CARD' AND NEW.status = 'PRINTED' AND OLD.status IS DISTINCT FROM NEW.status THEN
      INSERT INTO sync_changes (entity, entity_id, branch_id, op)
        SELECT 'product', i."productId", NULL, 'upsert' FROM print_job_items i WHERE i."jobId" = NEW.id;
    END IF;
  ELSE
    INSERT INTO sync_changes (entity, entity_id, branch_id, op)
      SELECT 'print_job', j.id, j."branchId", 'upsert' FROM print_jobs j WHERE j.id = NEW."jobId";
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_print_jobs AFTER INSERT OR UPDATE ON print_jobs
  FOR EACH ROW EXECUTE FUNCTION sync_capture_print_jobs();
CREATE TRIGGER sync_changes_print_job_items AFTER INSERT ON print_job_items
  FOR EACH ROW EXECUTE FUNCTION sync_capture_print_jobs();

-- A recorded card print (a snapshot, written by an admin's desktop print) changes the card status of its product.
CREATE FUNCTION sync_capture_card_print_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op) VALUES ('product', NEW."productId", NULL, 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_card_print_snapshot AFTER INSERT ON pricing_card_prints
  FOR EACH ROW EXECUTE FUNCTION sync_capture_card_print_snapshot();

-- A request carries its products' names (and its template's name): changing them re-sends the requests
-- phones hold (waiting, or closed in the last 30 days).
CREATE FUNCTION sync_capture_print_job_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'print_job', j.id, j."branchId", 'upsert' FROM print_jobs j
    WHERE (CASE WHEN TG_TABLE_NAME = 'products'
             THEN EXISTS (SELECT 1 FROM print_job_items i WHERE i."jobId" = j.id AND i."productId" = NEW.id)
             ELSE j."templateId" = NEW.id END)
      AND (j.status = 'WAITING' OR COALESCE(j."printedAt", j."dismissedAt") >= now() - interval '30 days');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_print_job_product AFTER UPDATE OF name, model, sku, barcode ON products
  FOR EACH ROW WHEN (ROW(OLD.name, OLD.model, OLD.sku, OLD.barcode) IS DISTINCT FROM ROW(NEW.name, NEW.model, NEW.sku, NEW.barcode))
  EXECUTE FUNCTION sync_capture_print_job_parent();

-- The card status on a product names its template and says whether there is one: renaming or archiving a
-- template, or changing the shop's or a category's default, re-sends the products that resolve to it
-- (every product without a template of its own, and those that chose this one).
CREATE FUNCTION sync_capture_card_template_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_TABLE_NAME = 'pricing_card_templates' THEN
    INSERT INTO sync_changes (entity, entity_id, branch_id, op)
      SELECT 'product', p.id, NULL, 'upsert' FROM products p WHERE p."pricingCardTemplateId" = NEW.id OR p."pricingCardTemplateId" IS NULL;
    INSERT INTO sync_changes (entity, entity_id, branch_id, op)
      SELECT 'print_job', j.id, j."branchId", 'upsert' FROM print_jobs j
      WHERE j."templateId" = NEW.id AND (j.status = 'WAITING' OR COALESCE(j."printedAt", j."dismissedAt") >= now() - interval '30 days');
  ELSE
    INSERT INTO sync_changes (entity, entity_id, branch_id, op)
      SELECT 'product', p.id, NULL, 'upsert' FROM products p WHERE p."pricingCardTemplateId" IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_card_template AFTER UPDATE OF name, "isActive" ON pricing_card_templates
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD."isActive" IS DISTINCT FROM NEW."isActive")
  EXECUTE FUNCTION sync_capture_card_template_change();
CREATE TRIGGER sync_changes_card_shop_defaults AFTER UPDATE OF "defaultPricingCardTemplateId", "categoryDefaultTemplates" ON shop_profiles
  FOR EACH ROW WHEN (OLD."defaultPricingCardTemplateId" IS DISTINCT FROM NEW."defaultPricingCardTemplateId" OR OLD."categoryDefaultTemplates" IS DISTINCT FROM NEW."categoryDefaultTemplates")
  EXECUTE FUNCTION sync_capture_card_template_change();

-- Phones must also receive the print requests and card statuses that already exist.
UPDATE "sync_worker_state" SET "snapshot_done" = false, "snapshot_progress" = NULL;
