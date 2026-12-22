-- Sign in on the phone (mobile login phase 3). Additive only.
ALTER TABLE relay_users
  ADD COLUMN password_enc text NULL,
  ADD COLUMN code_enc text NULL,
  ADD COLUMN code_expires_at timestamptz(6) NULL,
  ADD COLUMN code_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN credential_version integer NOT NULL DEFAULT 0,
  ADD COLUMN credential_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN failed_logins integer NOT NULL DEFAULT 0,
  ADD COLUMN locked_until timestamptz(6) NULL;
ALTER TABLE relay_devices
  ADD COLUMN via text NOT NULL DEFAULT 'QR',
  ADD COLUMN announced_at timestamptz(6) NULL;
