CREATE TABLE "stock_transfers" (
  "id" UUID PRIMARY KEY,
  "number" TEXT NOT NULL UNIQUE,
  "idempotencyKey" TEXT NOT NULL UNIQUE,
  "requestFingerprint" TEXT NOT NULL,
  "fromBranchId" UUID NOT NULL REFERENCES "branches"("id") ON DELETE RESTRICT,
  "toBranchId" UUID NOT NULL REFERENCES "branches"("id") ON DELETE RESTRICT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT', 'SENT', 'RECEIVED', 'CANCELLED')),
  "notes" TEXT,
  "createdById" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentById" UUID REFERENCES "users"("id") ON DELETE RESTRICT,
  "sentAt" TIMESTAMP(3),
  "receivedById" UUID REFERENCES "users"("id") ON DELETE RESTRICT,
  "receivedAt" TIMESTAMP(3),
  "shortReason" TEXT,
  "receiveFingerprint" TEXT,
  "cancelledById" UUID REFERENCES "users"("id") ON DELETE RESTRICT,
  "cancelledAt" TIMESTAMP(3),
  "cancelReason" TEXT,
  CHECK ("fromBranchId" <> "toBranchId"),
  CHECK ("status" NOT IN ('SENT', 'RECEIVED') OR ("sentAt" IS NOT NULL AND "sentById" IS NOT NULL)),
  CHECK ("status" <> 'RECEIVED' OR ("receivedAt" IS NOT NULL AND "receivedById" IS NOT NULL)),
  CHECK ("status" <> 'CANCELLED' OR ("cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND btrim("cancelReason") <> ''))
);
CREATE INDEX "stock_transfers_fromBranchId_status_idx" ON "stock_transfers"("fromBranchId", "status");
CREATE INDEX "stock_transfers_toBranchId_status_idx" ON "stock_transfers"("toBranchId", "status");

CREATE TABLE "stock_transfer_lines" (
  "id" UUID PRIMARY KEY,
  "transferId" UUID NOT NULL REFERENCES "stock_transfers"("id") ON DELETE RESTRICT,
  "productId" UUID NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "receivedQuantity" INTEGER CHECK ("receivedQuantity" >= 0),
  "shortQuantity" INTEGER CHECK ("shortQuantity" >= 0),
  "outMovementId" UUID UNIQUE REFERENCES "stock_movements"("id") ON DELETE RESTRICT,
  "inMovementId" UUID UNIQUE REFERENCES "stock_movements"("id") ON DELETE RESTRICT,
  "cancelMovementId" UUID UNIQUE REFERENCES "stock_movements"("id") ON DELETE RESTRICT,
  UNIQUE ("transferId", "productId"),
  CHECK (("receivedQuantity" IS NULL AND "shortQuantity" IS NULL) OR
    ("receivedQuantity" IS NOT NULL AND "shortQuantity" IS NOT NULL AND "receivedQuantity" + "shortQuantity" = "quantity"))
);

CREATE FUNCTION protect_stock_transfer_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" IN ('RECEIVED', 'CANCELLED') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'A completed stock transfer cannot be edited; create a new transfer back';
  END IF;
  IF ROW(NEW."fromBranchId", NEW."toBranchId", NEW."number", NEW."idempotencyKey", NEW."createdById", NEW."createdAt")
    IS DISTINCT FROM ROW(OLD."fromBranchId", OLD."toBranchId", OLD."number", OLD."idempotencyKey", OLD."createdById", OLD."createdAt") THEN
    RAISE EXCEPTION 'Stock transfer ownership and creation history are immutable';
  END IF;
  IF OLD."status" = 'SENT' AND NEW."status" NOT IN ('SENT', 'RECEIVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'A sent transfer cannot return to draft';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "protect_stock_transfer_history" BEFORE UPDATE ON "stock_transfers"
FOR EACH ROW EXECUTE FUNCTION protect_stock_transfer_history();

CREATE FUNCTION protect_stock_transfer_line_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."transferId", NEW."productId", NEW."quantity") IS DISTINCT FROM ROW(OLD."transferId", OLD."productId", OLD."quantity") THEN
    RAISE EXCEPTION 'Transfer lines cannot be rewritten';
  END IF;
  IF OLD."receivedQuantity" IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Received transfer lines cannot be edited';
  END IF;
  IF (OLD."outMovementId" IS NOT NULL AND NEW."outMovementId" IS DISTINCT FROM OLD."outMovementId")
    OR (OLD."inMovementId" IS NOT NULL AND NEW."inMovementId" IS DISTINCT FROM OLD."inMovementId")
    OR (OLD."cancelMovementId" IS NOT NULL AND NEW."cancelMovementId" IS DISTINCT FROM OLD."cancelMovementId") THEN
    RAISE EXCEPTION 'Transfer movements are append-only history';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "protect_stock_transfer_line_history" BEFORE UPDATE ON "stock_transfer_lines"
FOR EACH ROW EXECUTE FUNCTION protect_stock_transfer_line_history();
