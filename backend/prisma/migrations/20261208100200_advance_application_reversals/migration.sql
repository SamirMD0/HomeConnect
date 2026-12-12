-- Add nullable application-void markers for bounced funding cheques. Historical rows stay NULL.
ALTER TABLE customer_advance_applications ADD COLUMN "voidedAt" TIMESTAMP(3), ADD COLUMN "voidedById" UUID, ADD COLUMN "voidReason" TEXT;
ALTER TABLE customer_advance_applications ADD CONSTRAINT customer_advance_applications_voided_by_fkey
  FOREIGN KEY ("voidedById") REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE customer_advance_applications ADD CONSTRAINT customer_advance_applications_void_check
  CHECK (("voidedAt" IS NULL AND "voidedById" IS NULL AND "voidReason" IS NULL)
    OR ("voidedAt" IS NOT NULL AND "voidedById" IS NOT NULL AND "voidReason" IS NOT NULL AND length(trim("voidReason")) > 0));
