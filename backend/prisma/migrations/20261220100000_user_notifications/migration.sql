-- M8: notifications addressed to one user (the bell). Additive only: a new table, a nullable
-- worker column and a sync trigger. No snapshot reset: the table starts empty and new rows
-- reach phones as normal changes.

-- AlterTable
ALTER TABLE "sync_worker_state" ADD COLUMN     "notification_expiry_through" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "user_notifications" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "amount" TEXT,
    "currency" TEXT,
    "branchId" UUID,
    "entityType" TEXT,
    "entityId" TEXT,
    "route" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "user_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_notifications_userId_createdAt_idx" ON "user_notifications"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "user_notifications_createdAt_idx" ON "user_notifications"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "user_notifications_userId_dedupeKey_key" ON "user_notifications"("userId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A notification is a user-scoped record for its user's phones. It is re-sent when it is read
-- (read on the PC shows as read on the phone).
CREATE FUNCTION sync_capture_user_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op) VALUES ('notification', NEW.id, NULL, 'upsert');
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_user_notifications AFTER INSERT OR UPDATE OF "readAt" ON user_notifications
  FOR EACH ROW EXECUTE FUNCTION sync_capture_user_notifications();
