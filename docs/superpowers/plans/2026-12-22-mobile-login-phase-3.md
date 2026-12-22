# Mobile login, Phase 3: sign in on the phone

Spec: `docs/superpowers/specs/2026-12-22-mobile-account-login-design.md`, Phase 3 (3.1 to 3.8). The spec wins on behaviour; this plan gives the order, the contracts and the traps.

Base: the reviewed Phase 2 branch, `claude/mobile-login-phase2-fafec6` at `27769cce`.

## Rules

- Additive migrations only. No new dependencies.
- Never start a backend, migrate or test against the `homeconnect` database (port 5433): it syncs to the live phone relay. Throwaway databases only.
- Do not call or change the live relay, Render or Neon. No push, merge, release, version bump, phone build or phone update (OTA).
- No approvals, device limits, forced sign-in again, or password re-prompts.
- Never log, return or send to a phone: a password, a code, or either hash. A new device token appears only in the sign-in response.
- Targeted tests only. **No full `test:ci`**: the reviewer runs it once, after this phase.
- One commit per task.

## The credential contract (read before Task 1)

`users.credentialVersion` on the PC is the only version number. It rises by 1 in the same update, on every one of these: account created, code issued, password chosen with a code, password changed in settings, account deactivated or deleted, waiting phone password collected.

The PC's list carries, per account: `passwordHash` (null while `passwordSet` is false), `codeHash` and `codeExpiresAt` (null when there is no usable code: none, expired or 5 tries), and `credentialVersion`.

When the relay receives the list, for each account:

| Relay row | Result |
|---|---|
| Different version, higher or lower (a restored PC backup is lower) | Take everything from the PC; clear `credential_pending` and `code_attempts` |
| Same version, `credential_pending` | Keep the phone's password and the used code; ignore the PC's |
| Same version, not pending | Take the PC's values; keep `code_attempts` |

`failed_logins` and `locked_until` are never reset by a list. Encryption uses a random IV, so compare versions and presence, not ciphertext: an unchanged list must still write nothing.

Collecting needs no separate confirmation. The PC saves the waiting password with one conditional update, `WHERE id AND credentialVersion = <version it was made for>`, which also clears the code, sets `passwordSet`, clears the lockout and raises the version. The next list has a higher version, and that settles the relay row. If nothing matched, a newer reset won, and the next list replaces the waiting password. A crash at any point repeats safely.

## Task 1: relay

Migration `20261227100000_relay_login` in `backend/prisma/relay/migrations`:

- `relay_users`: the Phase 3 columns in spec 1.1.
- `relay_devices`: `via` text not null default `'QR'`, `announced_at` timestamptz null.

`backend/src/relay/user-crypto.ts`: AES-256-GCM with `RELAY_USER_KEY` (32 bytes, base64), a random IV, and the user id plus field name as additional data, so a value cannot be moved to another row or field. Export a short key id derived from the key by HMAC.

- Key missing: the relay starts, login routes answer 503 `LOGIN_NOT_READY`, and the capability is off.
- Key present but invalid: the relay refuses to start.
- Encrypt before building any SQL, so a database error message can hold only ciphertext.

Worker routes:

- `/capabilities` adds `relayLogin` (true only with a key). It must not join the comparison in `pushRecords` that restarts the snapshot.
- `/users` accepts the new fields as **optional**. Without them (an older PC) the credential columns stay as they are.
- `GET /users/pending` returns `keyId`, `passwords` (id, version, hash), `cancelledCodes` (id, version; 5 wrong tries) and `newDevices` (id, userId, name, createdAt; `via = 'LOGIN'` and not announced). A value the current key cannot decrypt is skipped.
- `POST /users/announced` with device ids sets `announced_at`.

Public routes, in their own router with an 8 KB body limit, before the device router:

`POST /relay/v1/auth/login` and `POST /relay/v1/auth/activate`, as in spec 3.2 to 3.4. Details:

- 503 `LOGIN_NOT_READY` also when accounts were never synced.
- Order: IP check, username wait check, then the password check. Unknown, inactive, no-password and undecryptable accounts all run the dummy comparison and get "Wrong username or password." Give the no-branch message only **after** a correct password.
- Failed-login counting is one atomic SQL update. Do not count tries refused because of the wait. A wait returns 429 with `Retry-After`.
- Count a code try before comparing, with one conditional update, as `AuthService.activate` does on the PC. Same single error message as the PC. Reject a short password before counting.
- Activation saves the password, uses up the code, sets `credential_pending` and creates the device in one transaction, conditional on the same version and unused code.
- Login creates the device in a transaction that re-checks the account is active and the version unchanged.
- At most 2 bcrypt jobs at once for the whole process, hashing included. Others queue briefly (about 10 waiting, 10 seconds), then get 503 `BUSY`, "Try again".
- IP failures: memory only, bounded and swept like the existing limiter.
- `trust proxy`: a hop count, default 1, from `RELAY_TRUST_PROXY_HOPS`; never `true`. It cannot be verified until deployed. For that check, a failed sign-in logs the number of forwarded hops and a short per-process salted hash of `req.ip`. Never the username or the address.
- Response: the fields of today's QR payload without `relay`, plus `username` and `accountRole`. `Cache-Control: no-store`.
- After either succeeds, wake the PC with the existing `refresh` signal.

`/me` stays exactly as it is.

Move `normalizeCode` to a dependency-free file in `shared/` for PC, relay and phone. `relay-isolation.test.ts` lists the shared files the relay may import: add only this one. Add `RELAY_USER_KEY` (`sync: false`) to `render.yaml`, and a click-only section to `docs/setup/CLOUD_RELAY_SETUP.md`: creating the key, the order in the spec's "Release order", and what happens if the key is lost.

## Task 2: PC

- Migration `20261227100000_credential_version`: `users.credentialVersion` integer not null default 1. Raise it at every point in the contract, including `AuthController.changePassword`, which must now also call `requestWorkerCycle()`. So must `AuthService.activate`, and the wrong PC try that cancels a code.
- `listAccounts`: add credentials only when the relay reports `relayLogin`. An older relay refuses unknown fields.
- Collect at the start of each full cycle, before `pushUsers`. Mix `keyId` into `usersPushedHash`, so a changed or lost key makes the PC resend by itself. A collection failure must not stop records and actions, as with `usersFailure` today.
- `cancelledCodes`: mark the code cancelled on the PC with the same version condition, so Accounts shows a new one is needed.
- `newDevices`: `NotificationsService.notify` to active admins, `dedupeKey` from the device id, text "<name> signed in on a new phone: <phone name>". Then announce. A crash between the two must not notify twice. A notification kind reaches phones too: installed apps must tolerate it, or keep it off phones.
- `WorkerRelay.request` strips fields from bodies. Test that hashes arrive unchanged.
- `pairDevice` keeps working and uses the same list.
- Settings: rename **Paired phones** to **Phones** (user, phone name, last seen, PIN set, Remove). Remove does today's revoke and delete behind one confirmation. If actions still wait for the PC, revoke, and say it will be deleted after they finish.

## Task 3: phone

Files: `Mobile Scanner/app/(auth)`, `src/screens`, `src/offline/cloud-pairing.ts`, `cloud-storage.ts`, `sync-engine.ts`, `src/session/SessionProvider.tsx`. Reuse `AuthLayout`, `Input`, `Button`, `StatusBanner`. Import `Pressable` from `src/ui/Pressable`.

- First screen: username, password, **Sign in**, then **First time or forgot your password? Use a code**. Small link: **Pair with QR**, which opens today's connection screen unchanged, LAN included.
- Code form: username, code, new password, confirmation. Then straight to PIN setup.
- Relay address: `extra.relayUrl` in `app.json`, `https://home-connect-relay.onrender.com`. HTTPS only.
- Request timeout 90 seconds. After about 3 seconds show "Connecting, this can take up to a minute". Never retry a sign-in or activation automatically.
- If activation's answer is lost, the code may already be used. On a network error say: "If this keeps failing, sign in with the password you just chose."
- Device name: the phone model if a package already installed gives it, else "Android phone". No field to fill in.
- Success goes through `connectCloud`, so storage, wipe of the previous user's data, sync and PIN stay as they are. Never store or log the password or code; clear the fields after use.
- **Sign out:** if work has not been sent, warn with the number of items first. All sign-out buttons share this. Revocation and too many wrong PINs keep today's behaviour with no question.
- `accountRole` is optional in `CloudPairing` and in the profile from `/me`. A pairing saved without it, or an older relay, falls back to `role`. `role` stays `ADMIN` or `EMPLOYEE` for data scope, and a change of `accountRole` alone does not start a full copy.

**Accountant rights.** Make a short table from the PC's own rules: `return-policy.ts`, `new-sale.service.ts` (`DEBT_ROLES`), `product-permissions.ts`, `stock-exception-rules.ts`, `expenses.ts` and `financial-policy.ts`. Give the phone's existing screens the same rights through one helper. Traps:

- An accountant must not lose anything the app allows today as `EMPLOYEE`. `can('orders.create')` lists only `ADMIN` and `EMPLOYEE`.
- Review the relay's data filtering against the same table. Widen it only where an existing screen needs a record the PC already shows accountants. Costs, reports and admin-only records stay hidden. List each change in the report; none is a fine answer.

## Tests

- Relay database: every row of the contract table; activation with the PC off, then collected; a reset racing a waiting password, both orders; a restored PC with a lower version; the same code used twice at once; waits of 1, 2, 4 up to 15 minutes surviving a restart; deactivation between the check and the device creation; no usable hash in a dump of `relay_users`; an unchanged list writes nothing; a changed key makes the PC resend.
- Relay routes: identical answers for unknown, wrong and inactive; IP limit counts only failures; PC sync and signed-in phones unaffected during an attack; busy answer; an older PC's list; no secret in logs or answers.
- PC: a version rise at each listed point; an older relay gets no credentials; one notification per phone.
- Phone: sign-in and code forms, slow connection message, lost answer, unsent work warning, old saved pairing, accountant rights table. The released app's `/me` parser still accepts the answer.
- End to end (`cloud-e2e`): spec 3.8 points 1, 2, 4 and 7.

## Finish

1. Typecheck backend, relay, frontend and phone once each. Build the relay (`relay:build`). Lint the changed files.
2. Run the targeted suites once together, database suites included, plus the whole phone suite. Report any skipped.
3. One visual check in the phone's web preview, against a throwaway relay and database, with its own `APPDATA` and the live relay never contacted. Go through: code, password, PIN, home; sign out; sign in. Save screenshots of the sign-in screen, the code form and the PC's Phones list, and give full paths.
4. Time one sign-in locally, and say plainly that it does not stand for the free Render instance.
5. Name the test that proves each of the 7 points in spec 3.8.
6. Leave the work committed and unpushed. Report commits, test counts, changed older tests, the accountant table, and anything skipped or uncertain. List what can only be checked after deploying: proxy hops and sign-in time on Render.
