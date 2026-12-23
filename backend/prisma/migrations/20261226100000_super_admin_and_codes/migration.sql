ALTER TABLE "users"
  ADD COLUMN "isSuperAdmin" BOOLEAN,
  ADD COLUMN "activationCodeHash" TEXT,
  ADD COLUMN "activationExpiresAt" TIMESTAMPTZ(3),
  ADD COLUMN "activationAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "passwordSet" BOOLEAN NOT NULL DEFAULT true;

-- One active admin: that person is the super admin. Several: the app asks.
UPDATE "users" SET "isSuperAdmin" = true
WHERE "isSuperAdmin" IS NULL AND "role" = 'ADMIN' AND "isActive" AND "deletedAt" IS NULL
  AND (SELECT count(*) FROM "users" WHERE "role" = 'ADMIN' AND "isActive" AND "deletedAt" IS NULL) = 1;
UPDATE "users" SET "isSuperAdmin" = false WHERE "isSuperAdmin" IS NULL;

ALTER TABLE "users"
  ALTER COLUMN "isSuperAdmin" SET DEFAULT false,
  ALTER COLUMN "isSuperAdmin" SET NOT NULL,
  ADD CONSTRAINT "users_super_admin_is_admin" CHECK (NOT "isSuperAdmin" OR "role" = 'ADMIN');
