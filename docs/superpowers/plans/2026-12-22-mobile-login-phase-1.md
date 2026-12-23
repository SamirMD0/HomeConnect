# Mobile login, Phase 1: live accounts and one main PC

Spec: `docs/superpowers/specs/2026-12-22-mobile-account-login-design.md`, sections 1.1 to 1.5. The spec wins on behaviour; this plan gives the order and the traps. Phases 2 and 3 are not part of this work: add none of their columns, routes or screens.

Base: `origin/main` at 2.12.0. Phases 1 to 3 stack on one line of work and merge only when all three are done.

## Rules

- Additive migrations only. No new dependencies. No phone app change: released apps must keep working.
- Never start a backend, or run a migration or test, against the `homeconnect` database. It syncs to the live phone relay. Use throwaway test databases only.
- Do not touch Render, Neon, the live relay, or any release or version number. Do not push or merge.
- Relay code cannot import PC code (`relay-isolation.test.ts`).
- Targeted tests only, listed per task. **No full `test:ci`.** It runs once, after Phase 3.
- One commit per task.

## Task 1: relay tables

Files: `backend/prisma/relay/schema.prisma`, new migration `backend/prisma/relay/migrations/20261225100000_relay_users/`.

- `relay_users`: `id` uuid PK, `username`, `full_name`, `role` with CHECK (`ADMIN`, `ACCOUNTANT`, `EMPLOYEE`), `branch_ids` uuid[], `active`, `updated_at`.
- Username uniqueness must be `DEFERRABLE INITIALLY DEFERRED`, so two accounts can swap names in one list.
- `relay_worker`: add `installation_id` uuid null, `users_synced_at` timestamptz null.
- No foreign key from `relay_devices`: users may arrive after devices.

## Task 2: relay account list and live access

Files: `backend/src/relay/{inputs,store,app}.ts`.

- `POST /worker/users`, body `{ users: [...] }`, strict schema, ids with `z.guid()` like the rest of `inputs.ts` (real shop ids are not RFC 4122). At most 1,000 users, 100 branches each.
- Refuse a list with no active admin (400 `INVALID_USER_LIST`), duplicate ids or duplicate usernames.
- One transaction under the existing advisory lock `(74104, 1)`: upsert all, mark missing rows inactive, set `users_synced_at`.
- Add `relayUsers: true` to `/capabilities`.
- `findDevice` returns the device with **effective** `role`, `accountRole`, `userName` and `branchIds`, in one query. Rules in spec 1.3. `role` is `ADMIN` or `EMPLOYEE` only; `ACCOUNTANT` maps to `EMPLOYEE`.
- Inactive or missing after a sync: 401 `DEVICE_REVOKED`. Before any sync: the device's own copy.
- Every later use in `app.ts` (`/me`, records, actions, results) must read the effective values. `/me` adds `accountRole`.
- `GET /worker/devices` shows the live name and branches too.

Tests: extend `relay.routes.test.ts`, `relay-inputs.test.ts`, `relay-db.integration.test.ts`. Cover: role change, branch added and removed, deactivated, missing, before first sync, username swap, no-admin list, accountant gets `role: EMPLOYEE`. Also run `sync-engine.test.ts` and `cloud-pairing.test.ts` in `Mobile Scanner` with a `/me` body containing `accountRole`.

## Task 3: the PC sends accounts

Files: new `backend/src/features/sync/worker/worker-users.ts`; `worker-scheduler.ts`, `worker-settings.ts`, `relay-client.ts` only if needed; `backend/prisma/schema.prisma` with new migration `20261225100000_sync_worker_users`.

- `SyncWorkerState.usersPushedHash` text null.
- Build the list from users with `deletedAt` null (deactivated ones included as `active: false`) and `BranchesService.accessibleBranches`. Avoid one query per user where practical. Sort users and branch ids before hashing.
- Send only when the hash differs, and save the hash only after the relay accepts. Clear it when the relay address changes and on takeover (Task 4).
- Run in the full cycle **before** pushing records and applying actions, and independent of `snapshotDone`. A failed account push must not mark the cycle successful.
- Read `relayUsers` from capabilities. If absent, skip. **Do not add it to the capability comparison in `pushRecords`**: that would restart the full snapshot.
- `WorkerRelay.request` rewrites bodies (cost, accounting and advance projections). Prove with a test that the account list arrives unchanged.
- Call `requestWorkerCycle()` after the transaction commits in: `UsersService` create, update, deactivate; `AuthService.setupAccount` and first admin; `BranchesService` create, update, `setUserAccess`.

Tests: new `worker-users.test.ts` (unchanged list sends nothing, failed send retries, body unchanged, old relay skipped); `worker-scheduler.test.ts`, `worker-push.test.ts`, `worker-db.integration.test.ts`.

## Task 4: one main PC

Files: new `backend/src/features/sync/worker/installation-id.ts`; `relay-client.ts`, `worker-wait.ts`, `worker-scheduler.ts`, `worker-settings.ts`, `worker.routes.ts`, `backend/src/relay/{app,store}.ts`, `frontend/src/features/sync/PhoneCloudSyncPanel.tsx`.

PC:

- Id file `installation-id` in `HOME_CONNECT_CONFIG_DIR`. Create it atomically, only when that variable is set and `NODE_ENV` is `production`. Otherwise there is no id and no header.
- If the file exists but is unreadable or malformed, stop sync with a clear error. Never silently make a new id.
- Confirm that backup and restore do not include this file, and say in the report where you checked.
- Send `X-HC-Installation` on every worker request, including `worker-wait` (it has its own `fetch`).

Relay:

- Check after the secret, on **all** worker routes including `/worker-wait` and `/capabilities`. Exception: the takeover route.
- Nothing bound and an id sent: bind with an atomic compare-and-set (`WHERE installation_id IS NULL`). Nothing bound and no id: allow, for older PCs.
- Bound and the id is missing or different: 409 `NOT_MAIN_PC`.
- Cache the bound id in memory, loaded once per relay start and updated on bind and takeover. `/worker-wait` and `/capabilities` must not query Neon once it is loaded.
- `POST /worker/installation/claim` replaces the bound id with the sender's. It needs the secret and an id.
- `worker` rate limiting must not let a refused PC use up the main PC's allowance: reject before the limiter.

PC when refused:

- Stop pushing and claiming, set `lastError` to `Another PC is the main PC for the phones.`, and retry no more often than hourly. The wait loop must back off too, not spin.
- `NOT_MAIN_PC` must not reset the snapshot: check the 409 handling in `pushRecords`.
- `POST /sync/worker/make-main` (admin only, no password): claim, then clear `usersPushedHash`, `snapshotDone`, `snapshotProgress` and `lastError`, and request a cycle. The new PC then sends a full snapshot. Confirm this works when its sync counter is **lower** than the relay's, since `writeRecords` refuses lower counters.
- Settings: when refused, show the message and **Make this the main PC**. Use the existing `ConfirmPopup`: "Phones will use this PC's data from now on. The other PC will stop syncing with phones." Match the panel's existing style.

Tests: relay routes and database (first bind, two PCs racing, missing id after bind, takeover, wait without a database query, refused PC does not use the limiter); PC id file (dev, malformed, stable across restarts); `worker-wait.test.ts`; `worker.routes.test.ts`; `PhoneCloudSyncPanel.test.tsx`; `cloud-e2e.integration.test.ts` extended with a second installation and a takeover from a lower counter.

## Finish

1. `npm run typecheck` once, and lint the changed files.
2. Run the targeted suites above once together. Database suites must actually run: report any skipped.
3. Check each of the 7 points in spec 1.5 and name the test that proves it.
4. Leave the work committed on the branch, unpushed. Report: commits, tests run with counts, anything skipped or uncertain.
