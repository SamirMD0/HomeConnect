-- B04C1 warehouses. A warehouse is a storage place inside one branch: its stock
-- counts in that branch's total. Only warehouse quantities are stored; the shop
-- floor is the branch total minus them, so existing stock needs no split.
-- Additive only.
CREATE TABLE "warehouses" (
  "id" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "contact" TEXT,
  "phone" TEXT,
  "capacity" INTEGER,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "warehouses_capacity_positive" CHECK ("capacity" IS NULL OR "capacity" > 0),
  CONSTRAINT "warehouses_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "warehouses_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "warehouses_id_branchId_key" ON "warehouses"("id", "branchId");
CREATE UNIQUE INDEX "warehouses_branchId_name_key" ON "warehouses"("branchId", "name");

CREATE TABLE "warehouse_stock" (
  "id" UUID NOT NULL,
  "warehouseId" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "warehouse_stock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "warehouse_stock_quantity_nonnegative" CHECK ("quantity" >= 0),
  -- The warehouse belongs to this branch, and the branch holds this product.
  CONSTRAINT "warehouse_stock_warehouse_fkey" FOREIGN KEY ("warehouseId", "branchId") REFERENCES "warehouses"("id", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "warehouse_stock_branch_stock_fkey" FOREIGN KEY ("productId", "branchId") REFERENCES "product_branch_stock"("productId", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "warehouse_stock_warehouseId_productId_key" ON "warehouse_stock"("warehouseId", "productId");
CREATE INDEX "warehouse_stock_productId_branchId_idx" ON "warehouse_stock"("productId", "branchId");

-- Moves between places of one branch. Kept apart from stock_movements: a move
-- changes no branch total, cost or accounting entry.
CREATE TABLE "warehouse_moves" (
  "id" UUID NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "branchId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,
  "fromWarehouseId" UUID,
  "toWarehouseId" UUID,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "warehouse_moves_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "warehouse_moves_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "warehouse_moves_places_differ" CHECK ("fromWarehouseId" IS DISTINCT FROM "toWarehouseId"),
  CONSTRAINT "warehouse_moves_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "warehouse_moves_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "warehouse_moves_from_fkey" FOREIGN KEY ("fromWarehouseId", "branchId") REFERENCES "warehouses"("id", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "warehouse_moves_to_fkey" FOREIGN KEY ("toWarehouseId", "branchId") REFERENCES "warehouses"("id", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "warehouse_moves_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "warehouse_moves_idempotencyKey_key" ON "warehouse_moves"("idempotencyKey");
CREATE INDEX "warehouse_moves_branchId_createdAt_idx" ON "warehouse_moves"("branchId", "createdAt");
CREATE INDEX "warehouse_moves_productId_createdAt_idx" ON "warehouse_moves"("productId", "createdAt");

-- The place a stock change used; NULL is the shop floor, as is all history.
ALTER TABLE "stock_movements" ADD COLUMN "warehouseId" UUID;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "stock_movements_warehouseId_idx" ON "stock_movements"("warehouseId");

-- Where a Missing or Not sellable entry's held units came from.
ALTER TABLE "stock_exceptions" ADD COLUMN "warehouseId" UUID;
ALTER TABLE "stock_exceptions" ADD CONSTRAINT "stock_exceptions_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backstops. The application checks the same rules first, with a clear message.
-- A branch's warehouses never add up to more than its total (checked at commit,
-- so the two writes of one transaction may come in either order).
CREATE FUNCTION check_warehouse_stock_within_branch() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  total INTEGER;
  stored BIGINT;
BEGIN
  SELECT "quantity" INTO total FROM "product_branch_stock"
    WHERE "productId" = NEW."productId" AND "branchId" = NEW."branchId" FOR UPDATE;
  SELECT COALESCE(SUM("quantity"), 0) INTO stored FROM "warehouse_stock"
    WHERE "productId" = NEW."productId" AND "branchId" = NEW."branchId";
  IF stored > COALESCE(total, 0) THEN
    RAISE EXCEPTION 'Warehouse quantities exceed the branch total' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "warehouse_stock_within_branch" AFTER INSERT OR UPDATE ON "warehouse_stock"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_warehouse_stock_within_branch();
CREATE CONSTRAINT TRIGGER "branch_stock_covers_warehouses" AFTER UPDATE OF "quantity" ON "product_branch_stock"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."quantity" < OLD."quantity")
  EXECUTE FUNCTION check_warehouse_stock_within_branch();

-- A warehouse keeps its branch, and cannot be switched off while it holds stock.
CREATE FUNCTION protect_warehouse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."branchId" IS DISTINCT FROM OLD."branchId" THEN
    RAISE EXCEPTION 'The branch of a warehouse cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."isActive" AND NOT NEW."isActive"
    AND EXISTS (SELECT 1 FROM "warehouse_stock" WHERE "warehouseId" = NEW."id" AND "quantity" > 0) THEN
    RAISE EXCEPTION 'A warehouse that holds stock cannot be deactivated' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "protect_warehouse" BEFORE UPDATE ON "warehouses" FOR EACH ROW EXECUTE FUNCTION protect_warehouse();

-- Phone sync: three new record families, each owned by one branch.
CREATE FUNCTION sync_capture_warehouse_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO "sync_changes" ("entity", "entity_id", "branch_id", "op")
    VALUES (TG_ARGV[0], NEW."id", NEW."branchId", 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER "sync_changes_warehouse" AFTER INSERT OR UPDATE ON "warehouses"
  FOR EACH ROW EXECUTE FUNCTION sync_capture_warehouse_row('warehouse');
CREATE TRIGGER "sync_changes_warehouse_stock" AFTER INSERT OR UPDATE ON "warehouse_stock"
  FOR EACH ROW EXECUTE FUNCTION sync_capture_warehouse_row('warehouse_stock');
CREATE TRIGGER "sync_changes_warehouse_move" AFTER INSERT ON "warehouse_moves"
  FOR EACH ROW EXECUTE FUNCTION sync_capture_warehouse_row('warehouse_move');
