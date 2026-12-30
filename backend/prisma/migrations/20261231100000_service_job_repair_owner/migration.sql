-- Who repairs a job in our workshop (an admin), and which supplier a warranty
-- repair was sent to. Additive only: existing jobs keep both empty.
ALTER TABLE "service_jobs" ADD COLUMN "repairById" UUID;
ALTER TABLE "service_jobs" ADD COLUMN "supplierId" UUID;
CREATE INDEX "service_jobs_repairById_idx" ON "service_jobs"("repairById");
CREATE INDEX "service_jobs_supplierId_idx" ON "service_jobs"("supplierId");
ALTER TABLE "service_jobs" ADD CONSTRAINT "service_jobs_repairById_fkey" FOREIGN KEY ("repairById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_jobs" ADD CONSTRAINT "service_jobs_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
