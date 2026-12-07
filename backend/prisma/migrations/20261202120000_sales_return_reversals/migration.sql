-- A return reversal is a second return document that mirrors the first with
-- negative quantities and amounts (assessment 12.3). Every total that already
-- sums returns then nets to zero, and both documents stay visible.
-- The amount checks are replaced: a normal return is never negative, and a
-- reversal is never positive. Nothing existing is changed or removed.

ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'SALE_RETURN_REVERSAL';
ALTER TYPE "SalesAuditAction" ADD VALUE IF NOT EXISTS 'REVERSE_RETURN';

ALTER TABLE "sales_returns"
  ADD COLUMN "reversesReturnId" UUID,
  ADD COLUMN "cashRefundRecovered" BOOLEAN,
  ADD COLUMN "cashRefundNote" TEXT,
  ADD CONSTRAINT "sales_returns_reversesReturnId_fkey"
    FOREIGN KEY ("reversesReturnId") REFERENCES "sales_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "sales_returns_reversesReturnId_key" ON "sales_returns"("reversesReturnId");

-- One atomic, fingerprinted block: each check is dropped only to be replaced
-- at once by the same check plus the reversal case.
DO $reversal_checks$
BEGIN
  ALTER TABLE "sales_returns" DROP CONSTRAINT "sales_returns_amounts_check";
  ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_amounts_check" CHECK (
    "totalIncVat" = "receivableReliefAmount" + "refundableAmount"
    AND (
      ("reversesReturnId" IS NULL AND LEAST("subtotalExVat", "vatAmount", "totalIncVat", "baseSubtotalExVat", "baseVatAmount",
        "baseTotalIncVat", "receivableReliefAmount", "baseReceivableReliefAmount", "refundableAmount", "baseRefundableAmount") >= 0)
      OR
      ("reversesReturnId" IS NOT NULL AND GREATEST("subtotalExVat", "vatAmount", "totalIncVat", "baseSubtotalExVat", "baseVatAmount",
        "baseTotalIncVat", "receivableReliefAmount", "baseReceivableReliefAmount", "refundableAmount", "baseRefundableAmount") <= 0)
    )
  );

  -- Reports read cash refunds from the header. A reversal carries CASH_OUT only
  -- when the cash came back, so unrecovered cash stays counted as paid out.
  ALTER TABLE "sales_returns" DROP CONSTRAINT "sales_returns_refund_method_check";
  ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_refund_method_check" CHECK (
    ("refundableAmount" = 0 AND "refundMethod" = 'NONE')
    OR ("refundableAmount" > 0 AND "refundMethod" IN ('CASH_OUT', 'STORE_CREDIT'))
    OR ("refundableAmount" < 0 AND "reversesReturnId" IS NOT NULL)
  );

  ALTER TABLE "sales_return_items" DROP CONSTRAINT "sales_return_items_quantity_check";
  ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_quantity_check"
    CHECK ("quantity" <> 0 AND abs("quantity") <= "soldQuantitySnapshot");
  ALTER TABLE "sales_return_items" DROP CONSTRAINT "sales_return_items_amounts_check";
  ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_amounts_check" CHECK (
    ("quantity" > 0 AND LEAST("discountAmount", "subtotalExVat", "vatAmount", "baseSubtotalExVat", "baseVatAmount") >= 0
      AND "totalIncVat" > 0 AND "baseTotalIncVat" > 0)
    OR
    ("quantity" < 0 AND GREATEST("discountAmount", "subtotalExVat", "vatAmount", "baseSubtotalExVat", "baseVatAmount") <= 0
      AND "totalIncVat" < 0 AND "baseTotalIncVat" < 0)
  );

  ALTER TABLE "sales_return_receivable_allocations" DROP CONSTRAINT "sales_return_receivable_allocations_amount_check";
  ALTER TABLE "sales_return_receivable_allocations" ADD CONSTRAINT "sales_return_receivable_allocations_amount_check"
    CHECK (("amount" > 0 AND "baseAmount" > 0) OR ("amount" < 0 AND "baseAmount" < 0));
END
$reversal_checks$;

ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_cash_recovery_check" CHECK (
  "cashRefundRecovered" IS NULL
  OR ("reversesReturnId" IS NOT NULL AND ("cashRefundRecovered" OR length(btrim(COALESCE("cashRefundNote", ''))) > 0))
);

-- A child row carries the sign of its document.
CREATE FUNCTION sales_return_child_sign_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  reversal BOOLEAN;
  negative BOOLEAN;
BEGIN
  SELECT "reversesReturnId" IS NOT NULL INTO reversal FROM "sales_returns" WHERE "id" = NEW."salesReturnId";
  IF TG_TABLE_NAME = 'sales_return_items' THEN negative := NEW."quantity" < 0;
  ELSE negative := NEW."amount" < 0;
  END IF;
  IF reversal IS DISTINCT FROM negative THEN
    RAISE EXCEPTION 'A return line must be positive and a return reversal line must be negative';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "sales_return_items_sign" BEFORE INSERT OR UPDATE ON "sales_return_items"
  FOR EACH ROW EXECUTE FUNCTION sales_return_child_sign_check();
CREATE TRIGGER "sales_return_allocations_sign" BEFORE INSERT OR UPDATE ON "sales_return_receivable_allocations"
  FOR EACH ROW EXECUTE FUNCTION sales_return_child_sign_check();

ALTER TABLE "customer_credits"
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancelledById" UUID,
  ADD COLUMN "cancelReason" TEXT,
  ADD CONSTRAINT "customer_credits_cancelledById_fkey"
    FOREIGN KEY ("cancelledById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_credits_cancel_check"
    CHECK (("cancelledAt" IS NULL) = ("cancelledById" IS NULL) AND ("cancelledAt" IS NULL) = ("cancelReason" IS NULL));

-- Cancelled store credit can never be spent, whatever code applies it later.
CREATE FUNCTION customer_credit_application_live_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "customer_credits" WHERE "id" = NEW."customerCreditId" AND "cancelledAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'This store credit was cancelled by a return reversal';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "customer_credit_applications_live" BEFORE INSERT ON "customer_credit_applications"
  FOR EACH ROW EXECUTE FUNCTION customer_credit_application_live_check();
