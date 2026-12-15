-- User-scoped records (M1 funds box): a record with user_id reaches only that user's phones.
ALTER TABLE relay_records ADD COLUMN user_id uuid NULL;
ALTER TABLE relay_snapshot_records ADD COLUMN user_id uuid NULL;
