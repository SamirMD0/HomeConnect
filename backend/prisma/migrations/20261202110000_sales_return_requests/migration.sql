-- Returns policy (assessment section 12): staff returns that need an admin's
-- approval are stored as requests with no stock, debt or cash effect, and
-- returns an accountant posts go on an admin review list. Additive only.

CREATE TYPE "SalesReturnRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "SalesReturnReviewStatus" AS ENUM ('NOT_REQUIRED', 'PENDING_REVIEW', 'REVIEWED');

ALTER TABLE "business_settings"
  ADD COLUMN "accountantReturnMaxUsd" DECIMAL(12,2) NOT NULL DEFAULT 200,
  ADD COLUMN "accountantDailyReturnMaxUsd" DECIMAL(12,2) NOT NULL DEFAULT 500,
  ADD CONSTRAINT "business_settings_accountant_limits_check"
    CHECK ("accountantReturnMaxUsd" >= 0 AND "accountantDailyReturnMaxUsd" >= 0);

ALTER TABLE "sales_returns"
  ADD COLUMN "processedByRole" "Role",
  ADD COLUMN "reviewStatus" "SalesReturnReviewStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
  ADD COLUMN "reviewedById" UUID,
  ADD COLUMN "reviewedByName" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD CONSTRAINT "sales_returns_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sales_returns_review_check"
    CHECK (("reviewStatus" = 'REVIEWED') = ("reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL));
CREATE INDEX "sales_returns_reviewStatus_processedAt_idx" ON "sales_returns"("reviewStatus", "processedAt");
CREATE INDEX "sales_returns_processedById_returnDate_idx" ON "sales_returns"("processedById", "returnDate");

CREATE TABLE "sales_return_requests" (
  "id" UUID NOT NULL,
  "salesOrderId" UUID NOT NULL,
  "status" "SalesReturnRequestStatus" NOT NULL DEFAULT 'PENDING',
  "payload" JSONB NOT NULL,
  "lineSummary" JSONB NOT NULL,
  "approvalReasons" TEXT[] NOT NULL,
  "reason" TEXT NOT NULL,
  "currency" "Currency" NOT NULL,
  "totalIncVat" DECIMAL(12,2) NOT NULL,
  "baseTotalIncVat" DECIMAL(12,2) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "requestedById" UUID NOT NULL,
  "requestedByName" TEXT NOT NULL,
  "requestedByRole" "Role" NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedById" UUID,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionReason" TEXT,
  "salesReturnId" UUID,
  CONSTRAINT "sales_return_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_return_requests_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sales_return_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sales_return_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sales_return_requests_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "sales_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sales_return_requests_decision_check" CHECK (
    ("status" = 'PENDING' AND "decidedById" IS NULL AND "decidedAt" IS NULL AND "salesReturnId" IS NULL)
    OR ("status" = 'APPROVED' AND "decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL AND "salesReturnId" IS NOT NULL)
    OR ("status" = 'REJECTED' AND "decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL AND "salesReturnId" IS NULL
        AND length(btrim(COALESCE("decisionReason", ''))) > 0)
  )
);
CREATE UNIQUE INDEX "sales_return_requests_idempotencyKey_key" ON "sales_return_requests"("idempotencyKey");
CREATE UNIQUE INDEX "sales_return_requests_salesReturnId_key" ON "sales_return_requests"("salesReturnId");
CREATE UNIQUE INDEX "sales_return_requests_one_pending_per_order" ON "sales_return_requests"("salesOrderId") WHERE "status" = 'PENDING';
CREATE INDEX "sales_return_requests_salesOrderId_idx" ON "sales_return_requests"("salesOrderId");
CREATE INDEX "sales_return_requests_status_requestedAt_idx" ON "sales_return_requests"("status", "requestedAt");
CREATE INDEX "sales_return_requests_requestedById_idx" ON "sales_return_requests"("requestedById");
