BEGIN;

-- AlterTable
ALTER TABLE "payment_allocations" ADD COLUMN     "fxDifferenceUsd" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "sales_return_receivable_allocations" ADD COLUMN     "fxDifferenceUsd" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "customer_credit_applications" ADD COLUMN     "fxDifferenceUsd" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "supplier_transactions" ADD COLUMN     "fxDifferenceUsd" DECIMAL(18,2),
ADD COLUMN     "fxOpeningRate" DECIMAL(18,6);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "seedKey" VARCHAR(64),
    "nameEn" VARCHAR(160) NOT NULL,
    "nameAr" VARCHAR(160) NOT NULL,
    "kind" "ExpenseCategoryKind" NOT NULL DEFAULT 'EXPENSE',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "categoryKind" "ExpenseCategoryKind" NOT NULL,
    "businessDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchangeRate" DECIMAL(18,6) NOT NULL,
    "baseUsd" DECIMAL(18,2) NOT NULL,
    "payee" VARCHAR(160),
    "note" TEXT NOT NULL,
    "reference" VARCHAR(160),
    "requestId" UUID NOT NULL,
    "requestFingerprint" VARCHAR(64) NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedById" UUID,
    "reversalReason" TEXT,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_photos" (
    "id" UUID NOT NULL,
    "expenseId" UUID NOT NULL,
    "filename" VARCHAR(64) NOT NULL,
    "mime" VARCHAR(64) NOT NULL,
    "bytes" INTEGER NOT NULL,
    "data" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cheques" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "direction" "ChequeDirection" NOT NULL,
    "number" VARCHAR(100) NOT NULL,
    "bankName" VARCHAR(160) NOT NULL,
    "duplicateKey" VARCHAR(300) NOT NULL,
    "duplicateReason" TEXT,
    "partyName" VARCHAR(160) NOT NULL,
    "issueDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "status" "ChequeStatus" NOT NULL,
    "customerId" UUID,
    "supplierId" UUID,
    "paymentId" UUID,
    "supplierTransactionId" UUID,
    "walletBoxId" UUID,
    "bankBoxId" UUID,
    "depositVoucherId" UUID,
    "clearingVoucherId" UUID,
    "bankFeeExpenseId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "cheques_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cheque_status_changes" (
    "id" UUID NOT NULL,
    "chequeId" UUID NOT NULL,
    "fromStatus" "ChequeStatus",
    "toStatus" "ChequeStatus" NOT NULL,
    "businessDate" DATE NOT NULL,
    "reason" TEXT,
    "changedById" UUID NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cheque_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "currency_exchanges" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "businessDate" DATE NOT NULL,
    "fromBoxId" UUID NOT NULL,
    "toBoxId" UUID NOT NULL,
    "fromAmount" DECIMAL(18,2) NOT NULL,
    "toAmount" DECIMAL(18,2) NOT NULL,
    "fromCurrency" "Currency" NOT NULL,
    "toCurrency" "Currency" NOT NULL,
    "rateUsed" DECIMAL(18,6) NOT NULL,
    "officialRate" DECIMAL(18,6) NOT NULL,
    "gainUsd" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "requestFingerprint" VARCHAR(64) NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedById" UUID,
    "reversalReason" TEXT,

    CONSTRAINT "currency_exchanges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_advances" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "amountReceived" DECIMAL(18,2) NOT NULL,
    "exchangeRate" DECIMAL(18,6) NOT NULL,
    "baseUsd" DECIMAL(18,2) NOT NULL,
    "businessDate" DATE NOT NULL,
    "paymentId" UUID,
    "sourceVoucherId" UUID,
    "requestId" UUID NOT NULL,
    "requestFingerprint" VARCHAR(64) NOT NULL,
    "note" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "customer_advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_advance_applications" (
    "id" UUID NOT NULL,
    "advanceId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "debtId" UUID,
    "installmentId" UUID,
    "salesOrderId" UUID,
    "amount" DECIMAL(18,2) NOT NULL,
    "advanceAmount" DECIMAL(18,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchangeRate" DECIMAL(18,6) NOT NULL,
    "baseUsd" DECIMAL(18,2) NOT NULL,
    "fxDifferenceUsd" DECIMAL(18,2),
    "businessDate" DATE NOT NULL,
    "requestId" UUID NOT NULL,
    "requestFingerprint" VARCHAR(64) NOT NULL,
    "appliedById" UUID NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_advance_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_advance_refunds" (
    "id" UUID NOT NULL,
    "advanceId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "businessDate" DATE NOT NULL,
    "requestId" UUID NOT NULL,
    "requestFingerprint" VARCHAR(64) NOT NULL,
    "reason" TEXT NOT NULL,
    "refundedById" UUID NOT NULL,
    "refundedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_advance_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_seedKey_key" ON "expense_categories"("seedKey");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_requestId_key" ON "expenses"("requestId");

-- CreateIndex
CREATE INDEX "expenses_branchId_businessDate_categoryId_idx" ON "expenses"("branchId", "businessDate", "categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "expense_photos_expenseId_key" ON "expense_photos"("expenseId");

-- CreateIndex
CREATE UNIQUE INDEX "cheques_paymentId_key" ON "cheques"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "cheques_supplierTransactionId_key" ON "cheques"("supplierTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "cheques_depositVoucherId_key" ON "cheques"("depositVoucherId");

-- CreateIndex
CREATE UNIQUE INDEX "cheques_clearingVoucherId_key" ON "cheques"("clearingVoucherId");

-- CreateIndex
CREATE INDEX "cheques_branchId_direction_duplicateKey_idx" ON "cheques"("branchId", "direction", "duplicateKey");

-- CreateIndex
CREATE INDEX "cheques_branchId_status_dueDate_idx" ON "cheques"("branchId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "cheque_status_changes_chequeId_changedAt_idx" ON "cheque_status_changes"("chequeId", "changedAt");

-- CreateIndex
CREATE UNIQUE INDEX "currency_exchanges_requestId_key" ON "currency_exchanges"("requestId");

-- CreateIndex
CREATE INDEX "currency_exchanges_branchId_businessDate_idx" ON "currency_exchanges"("branchId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "customer_advances_paymentId_key" ON "customer_advances"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_advances_sourceVoucherId_key" ON "customer_advances"("sourceVoucherId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_advances_requestId_key" ON "customer_advances"("requestId");

-- CreateIndex
CREATE INDEX "customer_advances_customerId_branchId_idx" ON "customer_advances"("customerId", "branchId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_advance_applications_requestId_key" ON "customer_advance_applications"("requestId");

-- CreateIndex
CREATE INDEX "customer_advance_applications_advanceId_idx" ON "customer_advance_applications"("advanceId");

-- CreateIndex
CREATE INDEX "customer_advance_applications_customerId_businessDate_idx" ON "customer_advance_applications"("customerId", "businessDate");

-- CreateIndex
CREATE INDEX "customer_advance_applications_debtId_idx" ON "customer_advance_applications"("debtId");

-- CreateIndex
CREATE INDEX "customer_advance_applications_installmentId_idx" ON "customer_advance_applications"("installmentId");

-- CreateIndex
CREATE INDEX "customer_advance_applications_salesOrderId_idx" ON "customer_advance_applications"("salesOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_advance_refunds_requestId_key" ON "customer_advance_refunds"("requestId");

-- CreateIndex
CREATE INDEX "customer_advance_refunds_advanceId_idx" ON "customer_advance_refunds"("advanceId");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_photos" ADD CONSTRAINT "expense_photos_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_supplierTransactionId_fkey" FOREIGN KEY ("supplierTransactionId") REFERENCES "supplier_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_walletBoxId_branchId_currency_fkey" FOREIGN KEY ("walletBoxId", "branchId", "currency") REFERENCES "cash_boxes"("id", "branchId", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_bankBoxId_branchId_currency_fkey" FOREIGN KEY ("bankBoxId", "branchId", "currency") REFERENCES "cash_boxes"("id", "branchId", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_bankFeeExpenseId_fkey" FOREIGN KEY ("bankFeeExpenseId") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheque_status_changes" ADD CONSTRAINT "cheque_status_changes_chequeId_fkey" FOREIGN KEY ("chequeId") REFERENCES "cheques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheque_status_changes" ADD CONSTRAINT "cheque_status_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "currency_exchanges" ADD CONSTRAINT "currency_exchanges_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "currency_exchanges" ADD CONSTRAINT "currency_exchanges_fromBoxId_fkey" FOREIGN KEY ("fromBoxId") REFERENCES "cash_boxes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "currency_exchanges" ADD CONSTRAINT "currency_exchanges_toBoxId_fkey" FOREIGN KEY ("toBoxId") REFERENCES "cash_boxes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "currency_exchanges" ADD CONSTRAINT "currency_exchanges_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "currency_exchanges" ADD CONSTRAINT "currency_exchanges_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_applications" ADD CONSTRAINT "customer_advance_applications_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "customer_advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_applications" ADD CONSTRAINT "customer_advance_applications_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_applications" ADD CONSTRAINT "customer_advance_applications_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_applications" ADD CONSTRAINT "customer_advance_applications_debtId_fkey" FOREIGN KEY ("debtId") REFERENCES "debts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_applications" ADD CONSTRAINT "customer_advance_applications_installmentId_fkey" FOREIGN KEY ("installmentId") REFERENCES "installments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_applications" ADD CONSTRAINT "customer_advance_applications_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_applications" ADD CONSTRAINT "customer_advance_applications_appliedById_fkey" FOREIGN KEY ("appliedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_refunds" ADD CONSTRAINT "customer_advance_refunds_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "customer_advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_refunds" ADD CONSTRAINT "customer_advance_refunds_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advance_refunds" ADD CONSTRAINT "customer_advance_refunds_refundedById_fkey" FOREIGN KEY ("refundedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- New tables only. Existing CHECKs, foreign keys and indexes are untouched.
ALTER TABLE expense_categories ADD CONSTRAINT expense_categories_names_check
  CHECK (length(trim("nameEn")) > 0 AND length(trim("nameAr")) > 0);
ALTER TABLE expenses ADD CONSTRAINT expenses_money_check
  CHECK (amount > 0 AND "exchangeRate" > 0 AND "baseUsd" = round(amount / "exchangeRate", 2)
    AND (currency <> 'USD' OR "exchangeRate" = 1) AND (currency <> 'LBP' OR amount = trunc(amount)));
ALTER TABLE expenses ADD CONSTRAINT expenses_reversal_check
  CHECK (("reversedAt" IS NULL AND "reversedById" IS NULL AND "reversalReason" IS NULL)
    OR ("reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL AND "reversalReason" IS NOT NULL AND length(trim("reversalReason")) > 0));
ALTER TABLE expense_photos ADD CONSTRAINT expense_photos_size_check CHECK (bytes > 0 AND bytes <= 8388608);
ALTER TABLE cheques ADD CONSTRAINT cheques_money_check
  CHECK (amount > 0 AND (currency <> 'LBP' OR amount = trunc(amount)) AND version >= 0);
ALTER TABLE cheques ADD CONSTRAINT cheques_direction_source_check
  CHECK ((direction = 'IN' AND "paymentId" IS NOT NULL AND "supplierTransactionId" IS NULL
      AND "supplierId" IS NULL AND status IN ('ON_HAND','DEPOSITED','CLEARED','BOUNCED','RETURNED_TO_CUSTOMER'))
    OR (direction = 'OUT' AND "supplierTransactionId" IS NOT NULL AND "supplierId" IS NOT NULL
      AND "paymentId" IS NULL AND "customerId" IS NULL AND "walletBoxId" IS NULL AND status IN ('ISSUED','CLEARED','BOUNCED','CANCELLED')));
ALTER TABLE cheques ADD CONSTRAINT cheques_details_check
  CHECK (length(trim(number)) > 0 AND length(trim("bankName")) > 0 AND length(trim("partyName")) > 0 AND "dueDate" >= "issueDate");
ALTER TABLE cheques ADD CONSTRAINT cheques_deposit_voucher_fkey FOREIGN KEY ("depositVoucherId") REFERENCES treasury_vouchers(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE cheques ADD CONSTRAINT cheques_clearing_voucher_fkey FOREIGN KEY ("clearingVoucherId") REFERENCES treasury_vouchers(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE cheque_status_changes ADD CONSTRAINT cheque_status_changes_reason_check
  CHECK ("toStatus" NOT IN ('BOUNCED','RETURNED_TO_CUSTOMER','CANCELLED') OR (reason IS NOT NULL AND length(trim(reason)) > 0));
ALTER TABLE currency_exchanges ADD CONSTRAINT currency_exchanges_money_check
  CHECK ("fromAmount" > 0 AND "toAmount" > 0 AND "rateUsed" > 0 AND "officialRate" > 0
    AND "fromCurrency" <> "toCurrency" AND "fromBoxId" <> "toBoxId" AND length(trim(reason)) > 0
    AND ("fromCurrency" <> 'LBP' OR "fromAmount" = trunc("fromAmount"))
    AND ("toCurrency" <> 'LBP' OR "toAmount" = trunc("toAmount"))
    AND "gainUsd" = round(CASE WHEN "toCurrency" = 'USD' THEN "toAmount" ELSE "toAmount" / "officialRate" END, 2)
      - round(CASE WHEN "fromCurrency" = 'USD' THEN "fromAmount" ELSE "fromAmount" / "officialRate" END, 2));
ALTER TABLE currency_exchanges ADD CONSTRAINT currency_exchanges_reversal_check
  CHECK (("reversedAt" IS NULL AND "reversedById" IS NULL AND "reversalReason" IS NULL)
    OR ("reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL AND "reversalReason" IS NOT NULL AND length(trim("reversalReason")) > 0));
ALTER TABLE customer_advances ADD CONSTRAINT customer_advances_money_check
  CHECK ("amountReceived" > 0 AND "exchangeRate" > 0 AND "baseUsd" = round("amountReceived" / "exchangeRate", 2)
    AND (currency <> 'USD' OR "exchangeRate" = 1) AND (currency <> 'LBP' OR "amountReceived" = trunc("amountReceived")) AND version >= 0);
ALTER TABLE customer_advances ADD CONSTRAINT customer_advances_source_check
  CHECK (("paymentId" IS NOT NULL) <> ("sourceVoucherId" IS NOT NULL));
ALTER TABLE customer_advances ADD CONSTRAINT customer_advances_voucher_fkey FOREIGN KEY ("sourceVoucherId") REFERENCES treasury_vouchers(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE customer_advance_applications ADD CONSTRAINT customer_advance_applications_target_check
  CHECK (("debtId" IS NOT NULL)::int + ("installmentId" IS NOT NULL)::int + ("salesOrderId" IS NOT NULL)::int = 1);
ALTER TABLE customer_advance_applications ADD CONSTRAINT customer_advance_applications_money_check
  CHECK (amount > 0 AND "advanceAmount" > 0 AND "exchangeRate" > 0 AND "baseUsd" >= 0 AND (currency <> 'LBP' OR amount = trunc(amount)));
ALTER TABLE customer_advance_refunds ADD CONSTRAINT customer_advance_refunds_money_check CHECK (amount > 0 AND length(trim(reason)) > 0);

-- Seed without rewriting operator-authored categories. Future branches seed wallets through TreasuryService.
INSERT INTO expense_categories (id, "seedKey", "nameEn", "nameAr", kind, "updatedAt") VALUES
  (gen_random_uuid(), 'rent', 'Rent', 'إيجار', 'EXPENSE', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'power', 'Generator and electricity', 'مولد وكهرباء', 'EXPENSE', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'wages', 'Salaries and wages', 'رواتب وأجور', 'EXPENSE', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'transport', 'Delivery and transport', 'توصيل ونقل', 'EXPENSE', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'repairs', 'Maintenance and repairs', 'صيانة وتصليح', 'EXPENSE', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'bank_fees', 'Bank fees', 'رسوم مصرفية', 'EXPENSE', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'other', 'Other expense', 'مصروف آخر', 'EXPENSE', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'owner_withdrawal', 'Owner withdrawal', 'سحب المالك', 'OWNER_WITHDRAWAL', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'capital_in', 'Owner capital added', 'رأس مال مضاف من المالك', 'CAPITAL_IN', CURRENT_TIMESTAMP);

INSERT INTO cash_boxes (id, "branchId", name, kind, currency, "openedAt", "openedById", "updatedAt")
SELECT gen_random_uuid(), b.id, 'Cheque wallet ' || c.currency, 'CHEQUE_WALLET', c.currency::"Currency", CURRENT_TIMESTAMP, b."createdById", CURRENT_TIMESTAMP
FROM branches b CROSS JOIN (VALUES ('USD'), ('LBP')) c(currency);

COMMIT;
