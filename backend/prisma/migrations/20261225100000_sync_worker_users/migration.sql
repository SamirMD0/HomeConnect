-- Live accounts (mobile login phase 1): the last account list the relay accepted.
ALTER TABLE "sync_worker_state" ADD COLUMN "users_pushed_hash" TEXT;
