BEGIN;

-- CreateEnum
CREATE TYPE "CashBoxKind" AS ENUM ('CUSTODY', 'BRANCH_CASH', 'BANK');

-- CreateEnum
CREATE TYPE "TreasuryVoucherType" AS ENUM ('RECEIPT', 'PAYMENT', 'TRANSFER', 'OPENING', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "TreasuryVoucherStatus" AS ENUM ('POSTED', 'PENDING', 'REJECTED', 'REVERSED');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "treasuryExcludedReason" TEXT,
ADD COLUMN     "treasuryRevision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "cash_refunds" ADD COLUMN     "treasuryExcludedReason" TEXT;

-- AlterTable
ALTER TABLE "supplier_transactions" ADD COLUMN     "treasuryExcludedReason" TEXT,
ADD COLUMN     "treasuryRevision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "cash_boxes" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "kind" "CashBoxKind" NOT NULL,
    "currency" "Currency" NOT NULL,
    "ownerUserId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "allowNegative" BOOLEAN NOT NULL DEFAULT false,
    "openedAt" TIMESTAMP(3),
    "openedById" UUID,
    "balance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "closedThrough" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_boxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_box_keepers" (
    "boxId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "grantedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_box_keepers_pkey" PRIMARY KEY ("boxId","userId")
);

-- CreateTable
CREATE TABLE "treasury_sequences" (
    "branchId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "prefix" VARCHAR(2) NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "treasury_sequences_pkey" PRIMARY KEY ("branchId","year","prefix")
);

-- CreateTable
CREATE TABLE "treasury_vouchers" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "year" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "type" "TreasuryVoucherType" NOT NULL,
    "status" "TreasuryVoucherStatus" NOT NULL DEFAULT 'POSTED',
    "businessDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "baseUsd" DECIMAL(18,2) NOT NULL,
    "fromBoxId" UUID,
    "toBoxId" UUID,
    "sourceType" VARCHAR(64) NOT NULL,
    "sourceId" VARCHAR(160) NOT NULL,
    "sourceRevision" INTEGER NOT NULL DEFAULT 0,
    "sourceDirection" VARCHAR(16) NOT NULL,
    "sourceFingerprint" VARCHAR(64) NOT NULL,
    "reversesVoucherId" UUID,
    "reason" TEXT,
    "details" JSONB,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedById" UUID,
    "confirmedAt" TIMESTAMP(3),
    "rejectedById" UUID,
    "rejectedAt" TIMESTAMP(3),
    "rejectReason" TEXT,

    CONSTRAINT "treasury_vouchers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treasury_entries" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "businessDate" DATE NOT NULL,
    "voucherId" UUID NOT NULL,
    "boxId" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "treasury_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_shortages" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "sourceId" VARCHAR(160) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),
    "settledVoucherId" UUID,

    CONSTRAINT "staff_shortages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treasury_daily_closes" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "boxId" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "businessDate" DATE NOT NULL,
    "openingBalance" DECIMAL(18,2) NOT NULL,
    "expectedBalance" DECIMAL(18,2) NOT NULL,
    "countedBalance" DECIMAL(18,2) NOT NULL,
    "difference" DECIMAL(18,2) NOT NULL,
    "reason" TEXT,
    "closedById" UUID NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "adjustmentVoucherId" UUID,

    CONSTRAINT "treasury_daily_closes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_boxes_branchId_kind_currency_isActive_idx" ON "cash_boxes"("branchId", "kind", "currency", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "cash_boxes_ownerUserId_branchId_currency_key" ON "cash_boxes"("ownerUserId", "branchId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "cash_boxes_id_branchId_currency_key" ON "cash_boxes"("id", "branchId", "currency");

-- CreateIndex
CREATE INDEX "cash_box_keepers_userId_idx" ON "cash_box_keepers"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_vouchers_reversesVoucherId_key" ON "treasury_vouchers"("reversesVoucherId");

-- CreateIndex
CREATE INDEX "treasury_vouchers_branchId_businessDate_type_idx" ON "treasury_vouchers"("branchId", "businessDate", "type");

-- CreateIndex
CREATE INDEX "treasury_vouchers_fromBoxId_status_idx" ON "treasury_vouchers"("fromBoxId", "status");

-- CreateIndex
CREATE INDEX "treasury_vouchers_toBoxId_status_idx" ON "treasury_vouchers"("toBoxId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_vouchers_branchId_number_key" ON "treasury_vouchers"("branchId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_vouchers_sourceType_sourceId_sourceRevision_source_key" ON "treasury_vouchers"("sourceType", "sourceId", "sourceRevision", "sourceDirection");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_vouchers_id_branchId_currency_businessDate_key" ON "treasury_vouchers"("id", "branchId", "currency", "businessDate");

-- CreateIndex
CREATE INDEX "treasury_entries_boxId_businessDate_createdAt_idx" ON "treasury_entries"("boxId", "businessDate", "createdAt");

-- CreateIndex
CREATE INDEX "treasury_entries_branchId_businessDate_idx" ON "treasury_entries"("branchId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_entries_voucherId_boxId_key" ON "treasury_entries"("voucherId", "boxId");

-- CreateIndex
CREATE UNIQUE INDEX "staff_shortages_settledVoucherId_key" ON "staff_shortages"("settledVoucherId");

-- CreateIndex
CREATE INDEX "staff_shortages_branchId_settledAt_userId_idx" ON "staff_shortages"("branchId", "settledAt", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "staff_shortages_source_sourceId_key" ON "staff_shortages"("source", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_daily_closes_adjustmentVoucherId_key" ON "treasury_daily_closes"("adjustmentVoucherId");

-- CreateIndex
CREATE INDEX "treasury_daily_closes_branchId_businessDate_idx" ON "treasury_daily_closes"("branchId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_daily_closes_boxId_businessDate_key" ON "treasury_daily_closes"("boxId", "businessDate");

-- AddForeignKey
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_box_keepers" ADD CONSTRAINT "cash_box_keepers_boxId_fkey" FOREIGN KEY ("boxId") REFERENCES "cash_boxes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_box_keepers" ADD CONSTRAINT "cash_box_keepers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_box_keepers" ADD CONSTRAINT "cash_box_keepers_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_sequences" ADD CONSTRAINT "treasury_sequences_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_fromBoxId_branchId_currency_fkey" FOREIGN KEY ("fromBoxId", "branchId", "currency") REFERENCES "cash_boxes"("id", "branchId", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_toBoxId_branchId_currency_fkey" FOREIGN KEY ("toBoxId", "branchId", "currency") REFERENCES "cash_boxes"("id", "branchId", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_reversesVoucherId_fkey" FOREIGN KEY ("reversesVoucherId") REFERENCES "treasury_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_rejectedById_fkey" FOREIGN KEY ("rejectedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_entries" ADD CONSTRAINT "treasury_entries_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_entries" ADD CONSTRAINT "treasury_entries_voucherId_branchId_currency_businessDate_fkey" FOREIGN KEY ("voucherId", "branchId", "currency", "businessDate") REFERENCES "treasury_vouchers"("id", "branchId", "currency", "businessDate") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_entries" ADD CONSTRAINT "treasury_entries_boxId_branchId_currency_fkey" FOREIGN KEY ("boxId", "branchId", "currency") REFERENCES "cash_boxes"("id", "branchId", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shortages" ADD CONSTRAINT "staff_shortages_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shortages" ADD CONSTRAINT "staff_shortages_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shortages" ADD CONSTRAINT "staff_shortages_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shortages" ADD CONSTRAINT "staff_shortages_settledVoucherId_fkey" FOREIGN KEY ("settledVoucherId") REFERENCES "treasury_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_daily_closes" ADD CONSTRAINT "treasury_daily_closes_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_daily_closes" ADD CONSTRAINT "treasury_daily_closes_boxId_branchId_currency_fkey" FOREIGN KEY ("boxId", "branchId", "currency") REFERENCES "cash_boxes"("id", "branchId", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_daily_closes" ADD CONSTRAINT "treasury_daily_closes_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_daily_closes" ADD CONSTRAINT "treasury_daily_closes_adjustmentVoucherId_fkey" FOREIGN KEY ("adjustmentVoucherId") REFERENCES "treasury_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Currency and custody are properties of the box, not presentation conventions.
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_owner_kind_check"
  CHECK (("kind" = 'CUSTODY') = ("ownerUserId" IS NOT NULL));
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_currency_scale_check"
  CHECK ("currency" <> 'LBP' OR "balance" = trunc("balance"));
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_negative_check"
  CHECK ("openedAt" IS NULL OR "balance" >= 0 OR ("kind" = 'BANK' AND "allowNegative"));
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_allow_negative_bank_check"
  CHECK (NOT "allowNegative" OR "kind" = 'BANK');
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_opened_actor_check"
  CHECK (("openedAt" IS NULL) = ("openedById" IS NULL));
ALTER TABLE "cash_boxes" ADD CONSTRAINT "cash_boxes_version_check" CHECK ("version" >= 0);

-- Owner-approved exception: a zero-difference opening still has a voucher.
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_amount_check"
  CHECK ("amount" > 0 OR ("type" = 'OPENING' AND "amount" = 0));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_currency_scale_check"
  CHECK ("currency" <> 'LBP' OR "amount" = trunc("amount"));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_usd_snapshot_check"
  CHECK ("exchangeRate" > 0 AND "baseUsd" >= 0
    AND ("currency" <> 'USD' OR "exchangeRate" = 1)
    AND "baseUsd" = round("amount" / "exchangeRate", 2));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_box_shape_check"
  CHECK (
    ("type" = 'RECEIPT' AND "fromBoxId" IS NULL AND "toBoxId" IS NOT NULL)
    OR ("type" = 'PAYMENT' AND "fromBoxId" IS NOT NULL AND "toBoxId" IS NULL)
    OR ("type" = 'TRANSFER' AND "fromBoxId" IS NOT NULL AND "toBoxId" IS NOT NULL AND "fromBoxId" <> "toBoxId")
    OR ("type" IN ('OPENING','ADJUSTMENT','REVERSAL')
      AND ("fromBoxId" IS NOT NULL OR "toBoxId" IS NOT NULL)
      AND ("fromBoxId" IS NULL OR "toBoxId" IS NULL OR "fromBoxId" <> "toBoxId")));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_reversal_check"
  CHECK (("type" = 'REVERSAL') = ("reversesVoucherId" IS NOT NULL));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_pending_transfer_check"
  CHECK ("status" NOT IN ('PENDING','REJECTED') OR "type" = 'TRANSFER');
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_reason_check"
  CHECK ("type" NOT IN ('ADJUSTMENT','REVERSAL') OR ("reason" IS NOT NULL AND length(trim("reason")) > 0));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_rejected_check"
  CHECK ("status" <> 'REJECTED' OR ("rejectedById" IS NOT NULL AND "rejectedAt" IS NOT NULL
    AND "rejectReason" IS NOT NULL AND length(trim("rejectReason")) > 0));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_confirmed_actor_check"
  CHECK (("confirmedAt" IS NULL) = ("confirmedById" IS NULL));
ALTER TABLE "treasury_vouchers" ADD CONSTRAINT "treasury_vouchers_sequence_check"
  CHECK ("sequence" > 0 AND "year" > 0 AND "sourceRevision" >= 0);
ALTER TABLE "treasury_entries" ADD CONSTRAINT "treasury_entries_currency_scale_check"
  CHECK ("currency" <> 'LBP' OR "amount" = trunc("amount"));
ALTER TABLE "treasury_sequences" ADD CONSTRAINT "treasury_sequences_value_check"
  CHECK ("lastNumber" >= 0 AND "year" > 0 AND "prefix" IN ('RV','PV','TV','AV','XV'));
ALTER TABLE "staff_shortages" ADD CONSTRAINT "staff_shortages_amount_check"
  CHECK ("amount" > 0 AND ("currency" <> 'LBP' OR "amount" = trunc("amount")));
ALTER TABLE "staff_shortages" ADD CONSTRAINT "staff_shortages_source_check"
  CHECK ("source" IN ('DAILY_CLOSE','UNRECOVERED_REFUND') AND length(trim("reason")) > 0);
ALTER TABLE "staff_shortages" ADD CONSTRAINT "staff_shortages_settlement_check"
  CHECK (("settledAt" IS NULL) = ("settledVoucherId" IS NULL));
ALTER TABLE "treasury_daily_closes" ADD CONSTRAINT "treasury_daily_closes_difference_check"
  CHECK ("difference" = "countedBalance" - "expectedBalance"
    AND ("difference" = 0 OR ("reason" IS NOT NULL AND length(trim("reason")) > 0)));
ALTER TABLE "treasury_daily_closes" ADD CONSTRAINT "treasury_daily_closes_currency_scale_check"
  CHECK ("currency" <> 'LBP' OR ("openingBalance" = trunc("openingBalance")
    AND "expectedBalance" = trunc("expectedBalance") AND "countedBalance" = trunc("countedBalance")
    AND "difference" = trunc("difference")));
ALTER TABLE "payments" ADD CONSTRAINT "payments_treasury_revision_check" CHECK ("treasuryRevision" >= 0);
ALTER TABLE "supplier_transactions" ADD CONSTRAINT "supplier_transactions_treasury_revision_check" CHECK ("treasuryRevision" >= 0);

-- Only these newly introduced nullable markers are backfilled. Old money is not recreated.
UPDATE "payments" SET "treasuryExcludedReason" = 'HISTORICAL' WHERE "treasuryExcludedReason" IS NULL;
UPDATE "cash_refunds" SET "treasuryExcludedReason" = 'HISTORICAL' WHERE "treasuryExcludedReason" IS NULL;
UPDATE "supplier_transactions" SET "treasuryExcludedReason" = 'HISTORICAL' WHERE "treasuryExcludedReason" IS NULL;

INSERT INTO "cash_boxes" ("id", "branchId", "name", "kind", "currency", "updatedAt")
SELECT gen_random_uuid(), b."id", defaults.name, defaults.kind::"CashBoxKind", defaults.currency::"Currency", CURRENT_TIMESTAMP
FROM "branches" b
CROSS JOIN (VALUES ('Cash USD','BRANCH_CASH','USD'), ('Cash LBP','BRANCH_CASH','LBP'), ('Bank USD','BANK','USD')) AS defaults(name,kind,currency);

COMMIT;

