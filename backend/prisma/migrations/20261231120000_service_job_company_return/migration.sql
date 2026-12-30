-- A repair the company cannot settle is given back to it for credit. The debit note is an
-- ordinary supplier credit, so it lowers what the shop owes like any other.
ALTER TYPE "ServiceJobStatus" ADD VALUE IF NOT EXISTS 'RETURNED_TO_COMPANY';

ALTER TABLE "service_jobs" ADD COLUMN "returnedToCompanyDate" DATE, ADD COLUMN "returnNoteId" UUID;
CREATE UNIQUE INDEX "service_jobs_returnNoteId_key" ON "service_jobs"("returnNoteId");
ALTER TABLE "service_jobs" ADD CONSTRAINT "service_jobs_returnNoteId_fkey"
  FOREIGN KEY ("returnNoteId") REFERENCES "supplier_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The report of products sent to companies reads a period by the day sent.
CREATE INDEX "service_jobs_branchId_sentToCompanyDate_idx" ON "service_jobs"("branchId", "sentToCompanyDate");

-- A job shows its debit note: one corrected, removed or restored in the supplier account re-sends the job.
CREATE FUNCTION sync_capture_service_job_return_notes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'service_job', j.id, j."branchId", 'upsert' FROM service_jobs j WHERE j."returnNoteId" = NEW.id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_service_job_return_note AFTER UPDATE OF status, amount, currency, "transactionDate" ON supplier_transactions
  FOR EACH ROW WHEN (ROW(OLD.status, OLD.amount, OLD.currency, OLD."transactionDate") IS DISTINCT FROM ROW(NEW.status, NEW.amount, NEW.currency, NEW."transactionDate"))
  EXECUTE FUNCTION sync_capture_service_job_return_notes();
