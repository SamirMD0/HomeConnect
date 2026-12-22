# Mobile account login: design

Date: 2026-12-22. Status: approved by the owner on 2026-12-22. No code written.

## The rule

**One account, same on the PC and the phone.** The super admin creates the account with its role and branches, and gives the employee a one-time code. The employee uses the code once to choose their own password, then works on the PC and the phone with the same account. Nothing waits for approval.

The password proves who the person is on any device. The PIN only unlocks one phone that is already signed in.

When the PC is off, the phone keeps working and saves its work to the cloud. When the PC comes back, it applies that work and sends the results.

## Owner decisions

| Topic | Decision |
|---|---|
| Accounts | Created by the super admin, who sets role and branches. No self sign-up. |
| Passwords | Chosen by the employee with a one-time code. The super admin never sees them. |
| PIN | Chosen by the employee on each phone. |
| New phones | Work immediately after sign-in, for every role. No approval. |
| Rights | The account's role decides, identically on PC and phone. |
| Authority | One central database (the main PC). Branch PCs will be its clients. |
| Cost | Neon and Render free plans only. |
| PC off | The phone continues and syncs through the cloud. |

Choices this spec makes to follow "do not make it harder" (they replace earlier proposals):

- **Same password as the PC**, not a separate mobile password.
- **No device limit.** Admins see every phone and can remove one.
- **No forced offline lock or sign-in expiry.** The phone PIN stays.

## What works while the PC is off

| Action | Result |
|---|---|
| Sign in with an account the cloud already has | Works |
| Use a one-time code the cloud already has | Works; the PC receives the new password when it is back |
| See products, customers and other synced data | Works, as of the last sync |
| Record a sale, payment or other supported phone action | Saved to the cloud, shown as **Waiting for PC** |
| Get the final invoice number or a freshly calculated report | When the PC is back |
| Create an account, reset or change a password, remove a phone | Done on the PC, so when it is back |

A waiting action can still be refused when the PC applies it, for example if the counter sold the last item first. The phone shows the reason. This is how it works today.

## Out of scope

- Self sign-up, and sending codes by email or SMS. The super admin shares the code.
- Branch PCs and moving the central server.
- New phone screens. The role gives an admin the same *rights* everywhere, but PC features that have no phone screen yet still need one.
- Managing accounts from the phone. The super admin panel is on the PC.

## Today's behaviour this changes

- A phone gets its token from a QR code made on the PC (`worker-devices.ts`).
- Role and branches are copied to `relay_devices` at pairing and never updated.
- Accountants reach the phone as `EMPLOYEE` (`device-role.ts`).
- Any admin can create accounts and other admins, and types the employee's password for them (`users.routes.ts`).
- The setup endpoint also creates accounts, given an admin's username and password (`auth.service.ts`, `setupAccount`).
- Any PC holding the worker secret can act as the shop PC, apart from a sync-counter check (`store.ts`, `writeRecords`).

---

## Phase 1: live accounts and one main PC

Useful alone: it corrects outdated access on phones already paired by QR.

### 1.1 Relay data

New table `relay_users`:

| Column | Notes |
|---|---|
| `id` uuid PK | PC user id |
| `username` text unique | Same exact-match rule as desktop login |
| `full_name` text | |
| `role` text | `ADMIN`, `ACCOUNTANT` or `EMPLOYEE` |
| `branch_ids` uuid[] | Resolved by the PC |
| `active` boolean | False if deactivated or deleted |
| `password_enc` text null | Phase 3 |
| `code_enc` text null, `code_expires_at` timestamptz null, `code_attempts` int | Phase 3 |
| `credential_version` int, `credential_pending` boolean | Phase 3, see 3.2 |
| `failed_logins` int, `locked_until` timestamptz null | Phase 3 |
| `updated_at` timestamptz | |

`relay_worker` gains `installation_id` uuid null and `users_synced_at` timestamptz null. The migration only adds; `relay_devices` keeps its old columns as a fallback.

### 1.2 The PC sends accounts

- New route `POST /relay/v1/worker/users` takes the **complete** list and replaces the table in one transaction. Accounts missing from the list become inactive. An empty list, or one with no active admin, is refused.
- Replacing the list never resets `failed_logins`, `locked_until` or `code_attempts`.
- Branches come from `BranchesService.accessibleBranches`: admins get every active branch, others get all their granted branches.
- The PC stores a hash of the last list it sent and sends again only when it changes, so idle cycles add no Neon writes.
- Creating, editing or deactivating a user, changing branch grants, and adding or closing a branch each call the existing `requestWorkerCycle()`, so changes go out at once. The regular cycle is the safety net.
- The relay announces support with a new `relayUsers` capability. It must not join the comparison in `pushRecords` that restarts the full snapshot.
- `WorkerRelay.request` strips some fields from every body. A test must prove the account list arrives unchanged.

### 1.3 The relay uses the live account

Device authentication loads the device and its user in one query. Role, name and branches come from `relay_users`.

| Situation | Behaviour |
|---|---|
| Accounts never synced (`users_synced_at` null) | Use the copy on the device, as today |
| Active account | Use the live account |
| Inactive or missing account, after a sync | 401 `DEVICE_REVOKED`; the phone signs out and wipes, as today |

Consequences:

- A QR phone paired to only some of a user's branches gets all of that user's branches. Access follows the account.
- `/me` keeps `role` as `ADMIN` or `EMPLOYEE`, because installed apps reject any other value. A new `accountRole` field carries the real role.
- No phone update is required for this phase. The app already re-reads `/me` at each sync and takes a full copy when role or branches change.
- `readRecords`, cost hiding and `actionResults` use the `ADMIN`/`EMPLOYEE` value, so an accountant sees no more than today until Phase 3.
- The PC still re-checks the user on every action. That check stays.

### 1.4 One main PC

- Each installation has a random id in a file inside `HOME_CONNECT_CONFIG_DIR`, beside `production.env`. It is never stored in the database or in a backup, so a restored copy does not inherit it.
- Every worker request, including `worker-wait`, sends it as `X-HC-Installation`.
- The relay binds to the first installed PC that sends an id. After that, a missing or different id gets 409 `NOT_MAIN_PC` on every worker route, including claiming actions.
- `worker-wait` checks the id from memory, loaded once per relay start, so waiting still costs no Neon compute.
- Development runs do not create an id and cannot bind.
- A refused PC stops syncing, keeps working locally, and shows: "Another PC is the main PC for the phones."
- Replacing the main PC: **Settings → Cloud sync → Make this the main PC**, with one confirmation that names the consequence. Admin only, no password prompt, no commands.

### 1.5 Phase 1 is done when

1. Changing a user's role or branches on the PC changes a paired phone at its next sync, without pairing again.
2. A new branch appears on every admin's phone.
3. Deactivating a user signs out all their phones at their next contact.
4. A second PC with the same secret and a higher sync counter cannot push or claim.
5. A restored backup on another PC cannot sync until an admin makes it the main PC.
6. Phones on the currently released app keep syncing with no update.
7. An unchanged account list causes no writes.

---

## Phase 2: super admin and one-time codes on the PC

### 2.1 Super admin

- A super admin is an `ADMIN` account with a new `isSuperAdmin` flag, not a new role. The existing admin checks (about 190 lines mention the role in the backend alone) keep working unchanged.
- Only a super admin can: create accounts, set roles and branches, reset access, activate or deactivate accounts, and make another super admin. The server enforces this and re-reads the flag from the database each time.
- Admins keep every other right they have, including viewing and removing phones.
- The last active super admin cannot be deactivated or lose the flag.
- **First super admin:** if the shop has exactly one active admin, the update makes that account super admin. If there are several, the next admin to sign in sees a one-time screen to choose who it is; the choice is recorded. On a new installation, the first account is the super admin.
- The panel recommends naming a second super admin, because nobody below that level can reset one who forgets their password.
- The setup endpoint creates only the first account. Its later "admin username and password" path is removed, since it would bypass the super admin.

### 2.2 Accounts panel

A new screen; today the desktop has only the Setup page for making accounts. One list: name, username, role, branches, and status (**Waiting for first sign-in**, **Active** or **Deactivated**).

**Add account** asks for name, username, role and branches. Admin hides branches because admins have them all. With only one branch, it is already selected. Saving shows the code with a **Copy message** button, ready to paste into WhatsApp: name, username, code and expiry.

**Reset access** makes a new code. The old password keeps working until the code is used, so a mistaken reset locks nobody out. If the password may be known to someone else, the super admin deactivates the account or removes the phone.

### 2.3 One-time code

- 8 characters, without look-alikes such as O/0 and I/1. Not case sensitive.
- Valid for 7 days and used once. A new code cancels the previous one.
- 5 wrong tries cancel it, and the panel shows that a new one is needed.
- Stored only as a bcrypt hash and shown once. If it is lost, make a new one.

### 2.4 First sign-in on the PC

The login screen has **First time or forgot your password? Use a code**. The employee enters username and code, chooses a password (8 characters or more, as today) and is signed in directly.

A new account has no usable password until then: the required column holds the hash of a random value nobody knows.

Existing accounts keep their passwords and are not affected.

### 2.5 Phase 2 is done when

1. A new employee goes from code to working on the PC with no further action by anyone.
2. An ordinary admin is refused, by the server, on every account management route and on branch grants.
3. Used, expired, replaced and over-tried codes all fail.
4. The shop always has at least one active super admin.
5. Existing users sign in as before.

---

## Phase 3: sign in on the phone

### 3.1 Password in the cloud

The PC sends the existing bcrypt hash over HTTPS. Staff with a password do not re-enter it.

The relay encrypts it (AES-256-GCM) with a key held only in Render's environment, `RELAY_USER_KEY`. A leaked Neon database alone therefore cannot be used to guess passwords. Someone who obtained both Neon and the Render key could try, which is the accepted cost of having one password.

- Hashes are never logged, returned, or sent to phones.
- If the key is lost, the relay reports that accounts need sending again and the PC resends them.
- The relay refuses to start with login enabled and no valid key.

### 3.2 One-time code on the phone

The PC also sends the code's hash and expiry, encrypted the same way. `POST /relay/v1/auth/activate` takes `username`, `code`, the new password and `deviceName`, and signs the phone in.

This works with the PC off, so the new password must travel back:

1. The relay saves the new hash, uses up the code and marks the row `credential_pending`.
2. The PC collects pending passwords at the start of each cycle, saves them, then confirms.
3. Until confirmed, an account list from the PC does not overwrite that password.
4. `credential_version` rises whenever the PC creates a code or saves a password. A waiting password made for an older version is dropped, so a newer reset or a password chosen on the PC wins.

Until the PC collects it, the new password works on phones only.

### 3.3 Sign-in route

`POST /relay/v1/auth/login` with `username`, `password` and `deviceName`.

1. Check the limits below.
2. Compare the password. An unknown username runs a dummy comparison so timing does not reveal it.
3. Create the device with a random 32-byte token, storing only its SHA-256.
4. Return the same fields as today's QR payload, so the phone's storage and sync code stay the same.

Unknown user, wrong password and inactive account all return the same message: "Wrong username or password."

An account with no branch can't use the app. It gets: "This account has no branch yet. Ask the super admin to add one on the PC."

### 3.4 Protection against guessing

- Codes: 5 wrong tries cancel the code, on the phone as on the PC.
- Per username: after 5 wrong passwords, wait 1 minute, then 2, 4, up to 15. Stored in Neon so a relay restart does not clear it. A correct password after the wait resets it.
- Per IP address: 20 failures in 15 minutes, in memory. Only failures count, because a whole shop shares one address.
- At most 2 password checks run at once; more wait briefly, then get "Try again".
- Login has its own limiter. The existing one puts every caller without a device in the PC's `worker` bucket.
- Express must trust exactly Render's proxy hop, verified on the deployed relay, or every caller appears to share one address.

### 3.5 Phone

- The first screen is username and password, with **First time or forgot your password? Use a code**. The relay address is built into the app.
- "Connecting, this can take up to a minute" shows if the relay is waking.
- After sign-in: set a PIN, then the app opens. PIN and fingerprint work as today.
- "Pair with QR" stays as a small link during the transition.
- **Sign out** warns first if any work has not been sent.
- `accountRole` gives accountants their own phone rights, matching what the PC allows them: posting sales returns within limits, adding products, and debt or partly paid invoices. Relay data filtering for accountants is reviewed against the same list.

### 3.6 PC

- Rename **Paired phones** to **Phones**: user, phone name, last seen, PIN set, Remove.
- Admins get a notification when an account signs in on a new phone. It is for information only and blocks nothing. If the PC is off, it appears when the PC is back.
- Changing a password does not sign phones out. Remove does.

### 3.7 Phones already paired

They keep working with their current token and are not asked to sign in. QR pairing is retired in a later release, once no active phone depends on it.

### 3.8 Phase 3 is done when

1. A new employee goes from code to password to PIN to working on the phone, with no approval.
2. With the PC off, a synced code works on the phone. When the PC returns, the new password works there too.
3. An admin has every branch and admin right on the phone that its screens support.
4. With the PC off, a synced account signs in, sees data and records a payment. When the PC returns, the payment is applied once.
5. Repeated wrong passwords are slowed, and do not affect PC sync or phones already signed in.
6. A database dump of `relay_users` contains no usable password or code hash.
7. Phones paired by QR still work after the update.

---

## Release order

1. Back up the shop PC.
2. Deploy the relay. It accepts PCs without an installation id until one binds.
3. Update the main PC **before any other PC**, so it is the one that binds.
4. Check in Settings that accounts are synced and this is the main PC.
5. Phase 3 only: set `RELAY_USER_KEY` on Render before the relay deploy, then publish the phone update last.

Rolling back Phase 1: an older relay ignores the new columns, and an older main PC is refused once an id is bound. So roll the relay back first.

## Tests

Targeted tests in every phase. The full `test:ci` runs once, after Phase 3, before merging.

- PC tests: super admin rules on every account route, code expiry and reuse, choosing the first super admin.
- Relay database tests: password return with the PC off, and a reset racing it; account replacement, live access, fallback before first sync, binding, takeover, lockout.
- Phone engine tests with the released app's `/me` parser.
- Cloud end-to-end: deactivate a user, add a branch, restore a backup on a second installation.
- Measure sign-in time on the real free Render instance. If one check takes over 5 seconds, stop and review before release.

## Queue

One session at a time. The owner put this work ahead of Dream ERP A1 (2026-12-22). It still comes after the accounting release needed before books start on 1 January 2027 if that is not yet on the shop PC.
