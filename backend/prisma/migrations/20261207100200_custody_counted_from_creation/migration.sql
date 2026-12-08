-- Phase 3A review fix: a personal custody box is counted from the moment it is created.
-- A new custody box is empty by definition, so existing ones that never went below zero are marked
-- opened as of their creation, by their owner. Only NULL markers are filled; nothing else changes.
-- A custody box already below zero stays unopened and is listed by the treasury check
-- "Custody below zero — review" until an admin counts it.
UPDATE "cash_boxes"
SET "openedAt" = "createdAt", "openedById" = "ownerUserId"
WHERE "openedAt" IS NULL AND "openedById" IS NULL AND "kind" = 'CUSTODY' AND "ownerUserId" IS NOT NULL AND "balance" >= 0;
