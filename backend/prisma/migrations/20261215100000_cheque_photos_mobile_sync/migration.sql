-- M2 cheques on the phone: front and back photos of a cheque, and cheques join the sync log.

CREATE TYPE "ChequePhotoSide" AS ENUM ('FRONT', 'BACK');

CREATE TABLE "cheque_photos" (
    "id" UUID NOT NULL,
    "chequeId" UUID NOT NULL,
    "side" "ChequePhotoSide" NOT NULL,
    "filename" VARCHAR(64) NOT NULL,
    "mime" VARCHAR(64) NOT NULL,
    "bytes" INTEGER NOT NULL,
    "data" BYTEA,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cheque_photos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "cheque_photos_chequeId_side_key" ON "cheque_photos"("chequeId", "side");
ALTER TABLE "cheque_photos" ADD CONSTRAINT "cheque_photos_chequeId_fkey" FOREIGN KEY ("chequeId") REFERENCES "cheques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cheque_photos" ADD CONSTRAINT "cheque_photos_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A cheque's record carries its party, bank, dates, amount, status and which photo sides exist.
CREATE FUNCTION sync_capture_cheques() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r cheques%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    VALUES ('cheque', r."id", r."branchId", CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_cheques AFTER INSERT OR UPDATE OR DELETE ON cheques FOR EACH ROW EXECUTE FUNCTION sync_capture_cheques();

-- A photo added or removed re-sends its cheque (the record says which sides exist).
CREATE FUNCTION sync_capture_cheque_photos() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cheque_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  IF TG_OP = 'DELETE' THEN cheque_id := OLD."chequeId"; ELSE cheque_id := NEW."chequeId"; END IF;
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'cheque', c.id, c."branchId", 'upsert' FROM cheques c WHERE c.id = cheque_id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_cheque_photos AFTER INSERT OR DELETE ON cheque_photos FOR EACH ROW EXECUTE FUNCTION sync_capture_cheque_photos();
ALTER TABLE cheque_photos ADD CONSTRAINT cheque_photos_size_check CHECK (bytes > 0 AND bytes <= 8388608);
