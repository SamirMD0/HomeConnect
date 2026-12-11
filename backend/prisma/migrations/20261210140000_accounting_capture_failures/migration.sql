-- Before the opening entry is posted, a capture error never rolls back the
-- business write: it is recorded here and the raw trigger rows stay uncovered
-- until the admin's re-capture (the sweep) succeeds. Additive only.
CREATE TABLE "accounting_capture_failures" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "transactionId" VARCHAR(32) NOT NULL,
  "sourceType" VARCHAR(64) NOT NULL,
  "sourceId" VARCHAR(160) NOT NULL,
  "changeCount" INTEGER NOT NULL,
  "message" TEXT NOT NULL,
  "failedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "accounting_capture_failures_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_capture_failures_count_check" CHECK ("changeCount" > 0)
);
CREATE INDEX "accounting_capture_failures_transactionId_idx" ON "accounting_capture_failures"("transactionId");
