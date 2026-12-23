# Mobile login, Phase 2: super admin, Accounts screen, one-time codes

Spec: `docs/superpowers/specs/2026-12-22-mobile-account-login-design.md`, sections 2.1 to 2.5. The spec wins on behaviour; this plan gives the order and the traps. Phase 3 (phone sign-in) is not part of this work: change nothing in `backend/src/relay`, `backend/prisma/relay` or `Mobile Scanner`.

Base: the reviewed Phase 1 branch, `claude/mobile-login-phase1-0ddd06` at `41975cda`.

## Rules

- Additive migration only. No new dependencies.
- Never start a backend, migrate or test against the `homeconnect` database (port 5433): it syncs to the live phone relay. Throwaway databases only.
- No push, merge, release, version, Render or Neon change.
- Never ask a signed-in user to retype a password. No commands for the shop PC.
- A code or password never appears in logs, activity records, error text or any API response, except the one response that shows a new code.
- Targeted tests only. **No full `test:ci`.** It runs once, after Phase 3.
- One commit per task.

## Task 1: data and rules on the server

Migration `20261226100000_super_admin_and_codes` on `users`:

- `is_super_admin` boolean not null default false, with CHECK (`NOT is_super_admin OR role = 'ADMIN'`).
- `activation_code_hash` text null, `activation_expires_at` timestamptz null, `activation_attempts` int not null default 0.
- `password_set` boolean not null default true. False only for a new account that has not chosen a password. It gives the "Waiting for first sign-in" status.
- If exactly one admin is active and not deleted, set its `is_super_admin`. Otherwise change nobody.

Check the real column naming in `users` first: this model has few `@map`s.

New `backend/src/services/super-admin.ts`:

- `assertSuperAdmin(userId, tx?)` reads the database every time: active, not deleted, `ADMIN`, flag set. Never trust the token or a cache.
- `assertAnotherSuperAdmin(exceptId, tx)` protects the last active one. Take an advisory transaction lock first, so two simultaneous removals cannot both pass.

Apply it to every route in `users.routes.ts`, and to `BranchesService.setUserAccess`, `getUserAccess` and `listStaffAccess`. Ordinary admins get 403.

Accounts API (existing `/users` routes):

- Create: name, username (trimmed), role, `branchIds`. **No password.** The user, the branch grants and the code are saved in one transaction. Staff and accountants need at least one branch; admins get none. Store a bcrypt hash of a random value as the password.
- Update: name, role, active, branches, super admin flag. **Remove the password field.** Changing an admin to another role clears the flag and requires branches. You cannot deactivate yourself.
- `POST /users/:id/code`: new code, for active accounts only.
- Deactivate through `isActive`, so the account stays listed and can return. Deactivating cancels an unused code. Leave `DELETE` working for super admins, but the screen does not use it.
- List returns branches, `isSuperAdmin`, and a status: `WAITING`, `ACTIVE` or `DEACTIVATED`; plus whether an unused code exists, has expired, or was cancelled by wrong tries.
- `UsersRepository.softDelete` returns the whole row, so `DELETE /users/:id` currently sends the password hash to the browser. Add a `select`.
- Record each change in the activity log. Keep the Phase 1 `requestWorkerCycle()` calls, after commit, for every path that changes role, branches, name or active state.

Setup endpoint:

- It creates only the first account, as super admin. Remove the admin-password path and its fields. Once any admin exists it answers 403.
- Setting `isSuperAdmin` also goes into `backend/prisma/seed.ts`.
- `POST /auth/super-admin`, body `{ userId }`: any signed-in admin may call it, and only while **no active super admin exists**. The target must be an active admin. Check and write under the same lock.

`/auth/login`, `/auth/me`, `/auth/setup` and activation return `isSuperAdmin`. `/auth/me` and login also return `needsSuperAdmin: true` to admins while none exists.

## Task 2: one-time codes

New `backend/src/services/activation-code.ts`:

- 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, using `crypto.randomInt`. Show as `ABCD-EFGH`. Input ignores case, spaces and the dash.
- bcrypt cost 12, valid 7 days, 5 tries.
- Resetting leaves the current password working.

`POST /auth/activate`, body `{ username, code, newPassword }`:

1. Count the try **before** comparing, with one conditional update (`attempts < 5`, code present, not expired, active, not deleted). It must stay counted when the request fails, so do not put it in a transaction that rolls back.
2. Compare. For an unknown username, run a dummy comparison.
3. On success, one conditional update matching the same code hash: save the password, set `password_set`, clear the code, attempts, `failedLoginAttempts` and `lockedUntil`. If no row matched, treat it as a used code.
4. Sign in exactly as login does, cookie included.

Every failure gives the same message: "This code is not valid. Ask the super admin for a new one." A password that is too short is rejected before a try is counted. Use a limiter of its own, like `loginLimiter`.

The phone LAN gateway (`features/scanner/mobile-api-gateway.ts`) must refuse `/auth/activate` and `/auth/super-admin`, as it does `/auth/setup`. Confirm it also refuses `/users`.

## Task 3: desktop screens

Read `docs/UI_GUIDELINES.md`. Reuse the settings page's existing cards, tables, dialogs and `ConfirmPopup`. Navigation labels need English and Arabic.

- **Login:** link "First time or forgot your password? Use a code". It opens a form with username, code, new password and confirmation, then signs in. The link to account setup shows only when no admin exists yet; add a small public status check for that, returning only a boolean.
- **Setup:** first account only. Remove the role choice and "Existing admin approval".
- **Settings → Accounts:** visible to super admins only, in the navigation and on the route. List with search, and columns name, username, role, branches, status. Add, edit, **Reset access**, deactivate and activate.
- Adding: Admin hides branches; a single branch is already ticked. Save shows the code once with **Copy message**: name, username, code, expiry date, and "Open Home Connect and choose Use a code".
- Closing the code dialog is final, and the dialog says so. Never keep the code in storage or in the query cache.
- **Make super admin** and **Remove super admin** use one confirmation. While there is only one super admin, show a short note recommending a second.
- **Choosing the first super admin:** when `needsSuperAdmin` is true, an admin sees one simple screen after sign-in listing the active admins, themselves preselected, with one button. Staff never see it.
- **Settings → Branches:** remove the staff access part, since branches are now set in Accounts. Do not leave two places for it.

## Tests

- Database: the migration with zero, one and several active admins; the last super admin under two simultaneous removals; create with branches rolls back whole; code used twice at once succeeds once; 5 wrong tries stay counted; expired, replaced and deactivated codes fail; reset keeps the old password working until the code is used.
- Routes: an ordinary admin gets 403 on **every** account and branch-access route, including with a token issued while they were still super admin; setup after the first admin; `POST /auth/super-admin` once one exists; no response contains a password or code hash; gateway refusals.
- Existing users still sign in, and Phase 1 still sends accounts after each change.
- Screens: login code form, Accounts (add, copy, reset, last super admin), first super admin choice, navigation visibility for admin and super admin.
- Update older tests that created accounts through setup or as an ordinary admin. Do not weaken what they check, and list them in the report.

## Finish

1. `npm run typecheck` once, and lint the changed files.
2. Run the targeted suites once together, database suites included. Report any skipped.
3. One visual check: run the app against a throwaway database, with its own `APPDATA` and cloud sync off. Go through: first super admin, add an account, use the code, sign in. Save screenshots of the login code form, the Accounts list and the code dialog, and give their full paths.
4. Name the test that proves each of the 5 points in spec 2.5.
5. Leave the work committed and unpushed. Report commits, test counts, changed older tests, and anything skipped or uncertain.
