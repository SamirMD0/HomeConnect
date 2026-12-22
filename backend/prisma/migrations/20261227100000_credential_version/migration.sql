-- The one version number of a password and its code (mobile login phase 3).
ALTER TABLE "users" ADD COLUMN "credentialVersion" INTEGER NOT NULL DEFAULT 1;
