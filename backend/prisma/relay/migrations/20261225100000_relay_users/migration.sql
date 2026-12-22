-- Live accounts (mobile login phase 1): the PC sends its complete user list.
CREATE TABLE relay_users (
  id uuid PRIMARY KEY,
  username text NOT NULL,
  full_name text NOT NULL,
  role text NOT NULL CONSTRAINT relay_users_role_check CHECK (role IN ('ADMIN', 'ACCOUNTANT', 'EMPLOYEE')),
  branch_ids uuid[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL,
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  -- Deferred so two accounts can swap names within one list.
  CONSTRAINT relay_users_username_key UNIQUE (username) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE relay_worker ADD COLUMN installation_id uuid NULL, ADD COLUMN users_synced_at timestamptz(6) NULL;
