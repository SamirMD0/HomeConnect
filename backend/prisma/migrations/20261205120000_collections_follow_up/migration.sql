-- Additive collections follow-up schema. Existing tables and constraints are preserved.

CREATE TYPE "FollowUpChannel" AS ENUM ('CALL', 'WHATSAPP', 'IN_PERSON', 'OTHER');

CREATE TYPE "FollowUpOutcome" AS ENUM ('REMINDED', 'PROMISED', 'NO_ANSWER', 'CALL_BACK', 'DISPUTED', 'REFUSED');

CREATE TYPE "PaymentPromiseStatus" AS ENUM ('OPEN', 'KEPT', 'PARTLY_KEPT', 'BROKEN', 'REPLACED');

CREATE TABLE "CollectionFollowUp" (
    "id" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "contactedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "businessDate" DATE NOT NULL,
    "channel" "FollowUpChannel" NOT NULL DEFAULT 'CALL',
    "outcome" "FollowUpOutcome" NOT NULL,
    "callBackOn" DATE,
    "note" TEXT,
    "createdById" UUID NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedById" UUID,

    CONSTRAINT "CollectionFollowUp_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PaymentPromise" (
    "id" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "followUpId" UUID NOT NULL,
    "promisedAmount" DECIMAL(12,2) NOT NULL,
    "promisedDate" DATE NOT NULL,
    "status" "PaymentPromiseStatus" NOT NULL DEFAULT 'OPEN',
    "paidTowardAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "resolvedOn" DATE,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentPromise_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CollectionFollowUp_customerId_contactedAt_idx" ON "CollectionFollowUp"("customerId", "contactedAt");

CREATE INDEX "CollectionFollowUp_branchId_businessDate_idx" ON "CollectionFollowUp"("branchId", "businessDate");

CREATE INDEX "PaymentPromise_customerId_status_idx" ON "PaymentPromise"("customerId", "status");

CREATE INDEX "PaymentPromise_branchId_promisedDate_idx" ON "PaymentPromise"("branchId", "promisedDate");

ALTER TABLE "CollectionFollowUp" ADD CONSTRAINT "CollectionFollowUp_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CollectionFollowUp" ADD CONSTRAINT "CollectionFollowUp_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CollectionFollowUp" ADD CONSTRAINT "CollectionFollowUp_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CollectionFollowUp" ADD CONSTRAINT "CollectionFollowUp_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentPromise" ADD CONSTRAINT "PaymentPromise_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentPromise" ADD CONSTRAINT "PaymentPromise_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentPromise" ADD CONSTRAINT "PaymentPromise_followUpId_fkey" FOREIGN KEY ("followUpId") REFERENCES "CollectionFollowUp"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentPromise" ADD CONSTRAINT "PaymentPromise_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "PaymentPromise_one_open_per_customer" ON "PaymentPromise" ("customerId") WHERE "status" = 'OPEN';
