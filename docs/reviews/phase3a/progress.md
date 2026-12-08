# Phase 3A implementation evidence

Base: develop `80520794`; isolated branch `feature/phase-3a-treasury` in `D:\User\Documents\HomeConnect-phase3a`. Main checkout's uncommitted accounting assessment is preserved.

Owner clarifications are recorded in the spec: staff may record today-only debt/plan payments, corrections remain admin-only; zero is allowed only for OPENING vouchers; historical payment/supplier-payment exclusions survive corrections and replacements, with actual cash corrections requiring explicit admin adjustment.

## Step 10 — Final gate and review handoff

Step 9 commit: `341328ed`. Finished by Claude after Codex ran out of usage. Product behaviour changed only where this branch had broken it (the customer-import exclusion below). Everything else is test-fixture work that older suites needed once treasury existed.

### Exact totals (all on this tree, after every fix)

| Gate | Result |
|---|---|
| Plain `npm test` (DATABASE_URL and RELAY_DATABASE_URL unset) | 532 files: 475 passed, 57 skipped (database-gated), 0 failed. 4,617 tests: 3,906 passed, 711 skipped, 0 failed. |
| `npm run test:ci` in throwaway Docker PostgreSQL 16 | 532 files passed of 532; 4,617 tests passed of 4,617; 0 failed, 0 skipped files, 0 skipped tests. `assert-zero-skips`: "CI gate passed". Duration 957 s. |
| CI setup steps in workflow order | `prisma migrate deploy`, relay createdb/generate/migrate/typecheck, server declaration emit, `npm run typecheck` (frontend + backend + relay), `npm run lint`: all exit 0. |
| Phone tests (`Mobile Scanner`, `npm test`) | 74 files passed of 74; 550 tests passed of 550. |
| Type checks | frontend, backend and relay (via `npm run typecheck`, exit 0); `typecheck:electron` exit 0; phone `tsc --noEmit` exit 0. |

CI container: `hc-phase3a-ci`, image `postgres:16` already present, published on `127.0.0.1:55432` only, data on tmpfs, no volume or folder mount. Password generated per run into the shell environment, passed to Docker by name only, never printed or written. Both URLs were checked before running: `127.0.0.1:55432/homeconnect_ci_phase4_phase5_phase6` and `127.0.0.1:55432/homeconnect_relay_ci`; the relay database was created inside the container. APPDATA pointed at a temporary scratch folder whose `backup-settings.json` was written and read back with `automaticBackupsEnabled=false`. Phone sync stays off because `sync_worker_state.enabled` defaults to false and nothing seeds it. Each run removed the container in an exit trap; it was confirmed absent afterwards. No other container, image or volume was touched, and no connection was made to port 5433 or to any homeconnect database outside the container. The real `Documents\HomeConnect Backups` folder has no file written today.

### Dependencies

The partial physical node_modules copies (root and phone) were replaced by clean `npm ci` installs in this worktree: root 889 packages including the Prisma engine postinstall, phone 1,169 packages. Before each install, the old tree was checked for junctions (none). No link to the main checkout, and no manifest or lockfile change. A fresh install also needs `npm run relay:generate` before the plain test run, exactly as CI does; without it 5 relay files fail to import `.prisma/relay-client`.

### Failures fixed in this step

The first full `test:ci` run failed 167 tests in 29 files; the phone run failed 3 tests in 1 file. Each cause came from this branch, and none of the affected suites failed on `80520794`, where none of these treasury rules exist.

1. **Customer re-import could no longer lower a balance (product bug).** When a trial balance shows a smaller debt, the import records OTHER payments through the debt and installment-plan payment writers. Treasury refuses an OTHER receipt without an admin-chosen box, so every lower-balance re-import, missing-customer settle and staging import threw. The spec already says customer imports are excluded; only the deposit path carried `CUSTOMER_IMPORT`. Fix: `recordDebtPaymentInTransaction` and `recordPlanPaymentInTransaction` take an internal `options.treasuryExcludedReason`. This option is not in the API schema and not in the idempotency fingerprint. The four import call sites pass `'CUSTOMER_IMPORT'`, so those payments are stored as excluded and post no voucher, like import deposits.
2. **Leaked branch broke every later suite.** Branch delete now hits `cash_boxes_branchId_fkey`, because custody boxes and vouchers are created during the test. In `branch-financial-scope`, that left an extra active branch, and `branchFixture` then refused to run ("Expected one active fixture branch"): 46 cascading failures. New helper `backend/src/test/treasury-cleanup.ts › deleteTreasuryRowsFor()` deletes treasury rows for owned branches and users: closes, shortages, entries, reversal vouchers first, then vouchers, keepers, boxes and sequences. A surviving shared box keeps its cached balance recomputed from remaining entries, so the ledger checks stay true. It now runs before branch or user deletion in 15 suites and in `ReturnPolicyFixture.cleanup()`.
3. **Unfunded cash refunds.** The owner rule "staff refund cash only from cash they hold" also applies to admins without a chosen box. Older return suites build sales directly, so the refunding user held nothing. `fundTestCustody()` posts a `TEST_FUNDING` cash receipt into that user's custody, the convention the treasury suites already use. It is applied in `ReturnPolicyFixture.setup()` (USD and LBP), `branch-stock-writers` (both branches and the `staff()` helper), `saved-cost` and `sales-returns`.
4. **All scope is now read-only for money.** Seven older suites wrote money with `{ mode: 'all', branchIds: [fixture] }`, which `treasuryWriteBranch` refuses by design. Their fixture scopes now use `mode: 'single'` for the same branch.
5. **Fresh branch grant for staff receipts.** `sale-overrides` employee had no branch grant; treasury rechecks the recording user's current grant. The fixture grants it and removes it in cleanup.
6. **Extra audit rows.** Treasury current-admin checks write `AdminVerificationLog` rows, so three older cleanups now delete them before deleting their users.
7. **Phone parity and permission test.** `sales.test.ts` evaluates the desktop payment request, which now references `staffDate`, `todayAsBusinessDate` and `treasuryBoxId`; the test supplies the admin context. Its permission row still said only ADMIN records payments; it now follows the 2026-12-07 owner decision (EMPLOYEE and ACCOUNTANT may record).

Kept from Codex's uncommitted work: `package.json` adds `RUN_TREASURY_DB_TESTS=1` to `test:ci`. Without it, the seven treasury database suites and the treasury migration suite skip, and `assert-zero-skips` fails the gate. Not kept: seven frontend snapshot files whose only change was CRLF to LF (git showed no content difference); they are restored to their committed form.

### Money-writer map

Voucher prefixes: RV receipt, PV payment, TV transfer, AV opening/adjustment, XV reversal. All treasury suites live in `backend/src/features/treasury/` unless noted.

| Money writer (entry point) | Voucher it creates | Destination | Proving test |
|---|---|---|---|
| Debt payment — `DebtsRepository.createPayment` → `receivePayment` | RV | Cash → recorder's custody; card/transfer/CHECK → currency bank; OTHER → admin-chosen box | `treasury-payments-db` "rejects staff backdates but permits an admin backdate", "routes real card/OTHER receipts…", "routes customer CHECK receipts to the branch bank once…" |
| Installment-plan payment — `InstallmentPlansRepository.createPayment` | RV | as above | `treasury-payments-db` same cases (plan variants), "applies a real employee cloud action once…" |
| Counter-sale receipt — `PaymentsRepository.createCounterReceipt` | RV | recorder's custody | `treasury-payments-db` "posts both simultaneous counter sales to the same custody…" |
| Prepaid deposit | RV | recorder's custody | `treasury-payments-db` "posts a prepaid deposit in the same transaction as its obligation" |
| Customer payment void — `PaymentsService` → `reverseSource` | XV | original box, or explicit funded admin box after handover | `treasury-corrections-db` "voids after handover only from an explicit funded admin box…" |
| Same-ID correction / amount reissue — `reverseSource` + `receivePayment` | XV + RV (new revision) | original route; today if date closed | `treasury-corrections-db` "reverses and reposts same-ID corrections and amount reissues…"; `treasury-close-db` "posts later payment corrections on today…" |
| Historical payment correction / replacement | none (exclusion copied) | — | `treasury-corrections-db` "keeps historical sources and their replacement payment excluded" |
| Installment reallocation | none | — | `treasury-corrections-db` "reallocates an installment payment without moving cash or adding a voucher" |
| Cash refund — `SalesReturnsService` → `TreasuryService.refund` | PV | refunder's own custody (cash on hand required) or admin-chosen branch cash | `treasury-corrections-db` "refuses an unfunded staff refund, then posts a funded one…", "lets an approving admin choose the branch box…" |
| Return reversal — `reverseRefund` | RV into reversing admin's custody if recovered; otherwise a StaffShortage for the refund payer, no voucher | — | `treasury-corrections-db` "assigns unrecovered cash to the staff refund payer…" |
| Supplier payout — `SupplierTransactionsRepository` → `supplierPayment` | PV | admin custody/branch cash; bank for transfer/cheque | `treasury-corrections-db` "posts supplier edits, removal and restore once…" |
| Supplier purchase settled portion | PV | chosen bank | `treasury-corrections-db` "posts the settled portion of a supplier purchase to the chosen bank…" |
| Supplier edit / currency move | XV + PV | original or re-selected box | `treasury-corrections-db` "moves a supplier payment between currencies…", "allows one concurrent supplier edit…", "rolls a failed supplier correction back…" |
| Supplier remove / restore | XV / PV | restore uses original selected box | `treasury-corrections-db` "restores a supplier payout from its original selected box" |
| Opening count — `openBox` | AV (OPENING, zero allowed) | counted box | `treasury-handover-db` "opens once by reconciling expected cash to the count, including zero difference", "makes two opening counts compete…" |
| Adjustment — `adjustBox` | AV (ADJUSTMENT) | chosen box | `treasury-handover-db` "posts signed, reasoned adjustments once…" |
| Handover — `transfer` (custody → branch) | TV PENDING; POSTED on confirm, REJECTED on reject | branch cash | `treasury-handover-db` "reserves a handover without moving it…", "rejects with a reason…", "makes confirm and reject compete…" |
| Admin instant transfer | TV POSTED | branch cash ↔ bank | `treasury-handover-db` "posts admin branch-bank transfers immediately…" |
| Daily close — `closeDay` | AV only for a non-zero difference, plus StaffShortage on a shortage | counted box | `treasury-close-db` "closes an exact custody count without a zero adjustment…", "assigns a branch shortage to the current keeper…" |
| Shortage settlement — `settleShortage` | RV | receiving admin's custody (or bank/OTHER route) | `treasury-api-db` "settles a scoped shortage once…" |
| Branch creation — `seedBranchBoxes` | none; three unopened boxes | — | `treasury-api-db` "seeds exactly three unopened boxes atomically…" |
| Customer import deposit and balance-decrease payments | none (`CUSTOMER_IMPORT`) | — | `treasury-reports-db` "shows historical and import exclusions…"; `customers/customer-import-db` (all 49 pass under test:ci) |
| Core posting primitive — `postTreasuryVoucher` | numbering, entries, CAS balance | — | `treasury-db` (8 cases) and `treasury-money.test.ts` (exact money) |

### Owner decisions applied

- **Zero openings:** only an OPENING voucher may be zero; every other voucher amount is positive (database check plus `treasury-handover-db` zero-difference opening).
- **Historical exclusion including replacements:** pre-treasury Payment, CashRefund and SupplierTransaction rows are marked HISTORICAL; void, correction, reissue and restore copy the exclusion to replacements. Any real cash change needs an explicit admin adjustment. Customer imports are excluded the same way, now including re-import balance payments.
- **CHECK payments to BANK boxes:** customer CHECK receipts route to the branch's bank box in that currency (additive migration `20261207100100_customer_check_treasury`); a missing bank is refused. Cheque clearing stays out of scope.
- **Staff today-only payments:** employees and accountants may record debt and plan payments (desktop, phone LAN and cloud) into their own custody, dated today in the business timezone only. Admins keep date choice. Voids, corrections, reissues and reallocations stay admin-only.

### Branch summary

Ten commits on `feature/phase-3a-treasury` from `develop` `80520794`. Two additive migrations: `20261207100000_treasury` and `20261207100100_customer_check_treasury`. Screenshots in `screenshots/`: 01 box list, 02 my cash and pending, 03 daily close and shortage, 04 printed voucher, plus the 320 px RTL review. No live database, shop PC, push, merge, release or phone update. Structural `graphify update .` rebuilt the local graph (15,784 nodes).

Open for the planning review: the customer-import exclusion is the one product change made in this step. It follows the spec's exclusion rule, but the owner should know that lower balances from the old system post no voucher.

## Step 9 — Desktop treasury and destinations

Step 8 commit: `18719b69`. Added scoped Funds box navigation/badge, balances with native currencies and clearly labelled current-rate USD valuation, box cards, My cash, pending handovers, date-filtered paginated statements, printable vouchers, count/open/adjust/transfer dialogs, keeper and box settings, staff shortage settlement, close history and period movements. Existing cash-flow now includes saved-rate treasury reconciliation with visible historical exclusions and posting-date differences. Staff controls omit admin adjustments, settings and shortages; All branches is read-only. Queries include current user, role and scope, and discard failed data.

Payment recording, correction/reissue and void forms now explain destinations and offer allowed admin box choices. Refund creation and request approval can choose an admin branch cash box; supplier payouts/purchases and removal/restoration show their source box. Cash counter receipts and prepaid deposits explain recording-user custody. Money writes invalidate treasury views. Destinations are metadata only, filtered to the record/selected branch, and default bank order matches server routing.

Two red DB tests demonstrated stale count previews could absorb a later receipt. Opening/close now optionally require the preview box version and return TREASURY_COUNT_CHANGED on a changed box. The UI freezes the version/expected amount when counting starts; automatic refetch cannot silently change its basis. Replayed completed counts still return the saved result before checking the old version. Opening/close suites: 27 passed. A further red test proved approval dropped the admin's refund-box choice; the service/schema now carry it into the same posting transaction. Correction/API suites: 31 passed, no failures/skips.

Applied UI/UX, accessibility, layout, typography, colors, writing and polish skills using existing Home Connect tokens/components. Design-system searches produced marketing/dark suggestions and RTL product searches had no match; fallback is the repository's light blue/green pattern, existing fonts and Modal/Button/DocumentActions. No skill, font or dependency was downloaded. Measured contrast: white/brand-600 5.05:1; slate-600/white 7.23:1; emerald-800/emerald-50 7.71:1; slate-900/white 16.28:1. Exact display uses BigInt, including amounts beyond Number safe-integer cents.

Chrome review used the actual scoped API on 3028 and Vite on 5178, only the owned development DB, isolated APPDATA, backups/sync off, synthetic actors and branches. A refresh token was supplied only in browser memory for synthetic sessions; authorization/role/branch and money operations ran through real API handlers. Validation summary focus, keyboard focus trap, Escape and restoration passed. A real close submitted from the form created exactly one close and one shortage. Narrow fresh-load RTL initially exposed overflowing navigation/card buttons; local wrapping fixed it, and both document and treasury-content overflow checks pass at 320px. RTL at 200% zoom passes. No forbidden-port request and no browser page error. Servers/browser closed and uniquely owned review fixture rows cleaned in finally.

Reviewed screenshots: `screenshots/01-box-list.png`, `02-my-cash-pending.png`, `03-daily-close-shortage.png`, `04-printed-voucher.png`; extra `review-320px-rtl.png`. Initial browser runs exposed incomplete copied Recharts/date-fns/caniuse-lite files; each was repaired with a physical copy from the exact same-lock Phase 2B checkout. No package or lock version changed.

## Step 1 — Schema and migration

- New migration `20261207100000_treasury`; only additive new models/columns/indexes/constraints. Historical migrations and SQL scanner unchanged.
- Existing Payment, CashRefund and SupplierTransaction rows receive the new HISTORICAL marker only where the new nullable marker is NULL. No old vouchers are manufactured.
- New CashBox, CashBoxKeeper, TreasurySequence, TreasuryVoucher, TreasuryEntry, StaffShortage and TreasuryDailyClose. Composite references prevent branch/currency/date mismatches between entries, vouchers and boxes.
- Before implementation, scanner discovery failed because the migration did not exist. Real database tests then failed on missing default boxes, owner checks and negative/precision checks before those migration additions were implemented.
- Final focused migration run: 2 files, 5 tests passed, 0 failed/skipped. Real constraints cover default unopened boxes, historical exclusions, custody uniqueness, whole LBP, opened negative protection/bank exception, zero-opening-only amounts and source event uniqueness.
- Prisma schema validation and client generation passed. All 101 migrations deployed only to `homeconnect_test_phase3a`.
- Initial database setup timed out once; retry created only the named owned database and recorded its ownership nonce. Migration tests initially reached the ordinary 5-second test timeout; these four DDL fixture tests now use the existing migration-test convention of 60 seconds. No global timeout changed.
- npm ci installs were cancelled after slow registry metadata fetches. Root/phone lockfiles match Phase 2B exactly; dependencies were copied as physical files, never linked, with cache directories excluded. Bulk copying was paused during database checks to avoid contention. A missing TypeScript default-library file from the partial copy was repaired by copying that package's remaining files. No package manifest/lockfile changed. Root direct-dependency inspection found no missing/invalid direct dependency; five optional WASM packages were reported extraneous.

No application backend has been started. The local development launcher uses only the fixed Phase 3A database, isolated APPDATA, port 3028, backups off, sync off and memory-only login data. New database creation used local server administrative metadata only; no ERP/business database was queried. No Docker resources have been changed.

Backend no-emit typecheck passed after client generation and TypeScript library repair (exit 0). The only intermediate TypeScript source errors were Node16 dynamic-import extensions in the new money test; static imports corrected them.

## Step 2 — Posting primitives

Step 1 commit: c24cd7bd. Added one caller-transaction posting primitive with exact Decimal amounts, immutable source fingerprints, gapless branch/year/prefix counters, signed entries, CAS balances, pending reservations, currency routing and fresh current-role/branch-grant checks.

The first seven DB tests failed before the TreasuryService existed. A further replay test exposed invalid rate/source USD snapshots being normalized before replay validation; it failed, then passed after validation was moved before replay lookup. Final focused result: 2 files, 20 tests passed, 0 failed/skipped (12 exact-money cases and 8 real-transaction cases). Backend no-emit typecheck passed, exit 0. Tests also prove parent rollback restores numbering, two simultaneous receipts preserve both amounts/numbers, missing LBP bank refusal, cross-branch refusal, demoted-admin box-choice refusal and reserved-money protection. Treasury fixture cleanup is confined to its uniquely owned branches/users.

## Step 3 — Money in

Normal debt/plan, prepaid and counter payment creation now call the central treasury service in their caller's transaction. Customer import payments receive CUSTOMER_IMPORT exclusion. Only the two payment-recording POST role gates gained EMPLOYEE/ACCOUNTANT; route-stack metadata tests prove the other financial mutation gates retain their prior admin policy. Staff dates are checked both at the service boundary and against the fresh database actor in treasury. New payment fingerprints include an optional selected box while preserving old replay fingerprints.

Desktop recording visibility is separate from mutation rights on customer invoice/plan lists and details. Staff date inputs explain today's business date and are read-only; admin date choice remains. Phone changed only its payments.create permission predicate. Existing receipt reads allow staff to print their own recorded payment; no receipt read policy was broadened.

Focused results: real HTTP/worker/payment database suite 11 passed, 0 failed/skipped; frontend components + financial authorization + actual route-stack branch metadata 35 passed across 3 files, 0 failed/skipped; phone permission suite 15 passed, 0 failed/skipped. These are targeted checks, not the final gate. Database cases cover both staff roles on debt and plan, custody, own receipt, backdates/admin backdates, overpayment/cancellation/fingerprint replay, card/missing bank/OTHER routing, All-scope refusal, prepaid deposits, concurrent counter sales, guessed foreign IDs, forbidden staff corrections, demotion and actual employee cloud replay including journal loss.

Observed intermediate failures: old staff gates/desktop controls/phone permission failed new tests before implementation; overpayment fixture expected 400 but the preserved business rule correctly returns 409; prepaid fixture used description instead of itemName and was corrected. Missing framer-motion/motion-dom/motion-utils package files from the partial physical dependency copy were repaired from the identical-lock Phase 2B installation; no package or lockfile changes.

An owner question was raised after seeing CHECK in desktop options before verifying the authoritative enum; corrected the initial claim because the old strict API rejected CHECK. The owner nevertheless explicitly selected BANK routing. New additive migration `20261207100100_customer_check_treasury` adds the missing customer enum value; the service routes it to the active currency bank. The new scanner/client test and real HTTP test failed first (enum absent / HTTP 400), then passed after generation and migration to only the owned database. Cheque clearing remains out of scope.

Final money-in DB + scanner run: 2 files, 15 passed, 0 failed/skipped (13 database cases, 2 scanner/enum cases). Existing touched backend route/service/validator/import suites: 7 files, 69 passed, 0 failed/skipped. The unchanged base `80520794` was extracted to an ignored dependency-cache directory and the two service suites passed 27/27 there. The initial correction assertions failed after earlier All-scope tests left queued mock results unused; selecting one branch in write fixtures restores the current suites to green. No correction-money code changed. Frontend dependency declaration files for lucide-react, hookform resolvers and recharts were physically repaired from the identical-lock installation; no source workaround or package/lock change.

Frontend build/typecheck (including the backend project build) passed, exit 0, after adding the required CHECK cash-flow label. Affected report/route metadata/frontend component rerun: 3 files, 34 passed, 0 failed/skipped. Structural graphify update completed (15,616 nodes).

## Step 4 — Money out, corrections and shortages

Step 3 commit: `7cb3b1f8`. Refunds and supplier payouts now post through TreasuryService inside their existing business transactions. Customer void/correction/reissue append reversing vouchers; same-ID corrections advance a CAS revision and amount reissues copy historical exclusions. Reallocation posts nothing. Reversals retain original money/rate/source snapshots and post on today's date; corrected receipts use today if their destination date is closed. Current-admin verification applies before corrections, including historical exclusions.

Supplier creation (including the settled portion of purchases), amount/currency/method edits, removal and restore post/reverse atomically. Currency/amount changes recompute the saved USD amount. Expected revision makes simultaneous edits have one winner. Restore and unchanged-currency/method edits preserve the selected original payout box unless explicitly changed. Purchase replay fingerprints now include method/destination for new records while preserving old audit-based fingerprints.

Cash refunds require the processing user's spendable custody; an admin may select branch cash. A failed refund rolls back the return document. Recovered return cash receives into the reversing admin's custody; unrecovered cash creates one shortage for the original refund payer. Existing staff return approval/password policies remain intact. Tests use a qualifying accountant return for direct staff posting; employees still request approval. Added strict All-scope refusal, even when it contains one branch, to counter receipts, prepaid deposits, refunds and supplier corrections as well as debt/plan payments.

Before implementation eight new DB acceptance cases failed on missing postings/reversals/shortages. Additional red tests exposed missing purchase method routing, All-scope writes and selected-box restore. The initial return fixture used an employee/damaged return, which correctly requested approval; corrected it to an eligible accountant/sellable return and observed the missing-cash check fail before wiring treasury. Owned synthetic tax profile/rate rows make purchase tests independent of global tax settings.

Final focused business DB suite: 18 passed, 0 failed/skipped. Affected payment/supplier/purchase/sales unit, route and validator suites: 9 files, 127 passed, 0 failed/skipped. Backend no-emit typecheck passed, exit 0. Cleanup deletes only uniquely owned fixture business/treasury rows and temporary tax/settings rows it created. No historical migration or scanner changed.

## Step 5 — Opening, adjustments and handover

Step 4 commit: `56ab1656`. Added admin opening counts (including zero-difference OPENING), signed reasoned adjustments, custody-owner pending handover and admin instant branch/bank transfers. Opening reconciles existing entries to the count and sets openedAt with CAS. A single source key prevents two opening counts or changed adjustment replays. The existing database check protects counted cash while allowing only explicitly enabled bank overdraft.

Pending handover reserves spendable cash but creates no entry and does not credit the receiver. Current receiver role, keeper assignment and branch access are rechecked at decision time. Confirming changes the pending voucher to POSTED and creates both entries inside the same transaction; its reservation is removed before computing spendable cash. Rejecting records a reason and bumps the sender version while releasing its reservation. Both paths compete through pending-status CAS and sender versions. Confirmed/rejected replay has no second movement; contradictory decisions conflict. A pending voucher may receive today's posting date at confirmation if its requested date has since been closed; no posted financial field is edited.

The new methods were absent at the first test run (10 failures; the independent refund side of one race already passed). Final focused run: 3 files, 34 passed, 0 failed/skipped (14 opening/handover cases, 8 core posting cases, 12 exact-money cases). Cases include duplicate confirmation, competing reservations, refund-versus-handover, confirm-versus-reject, branch-grant withdrawal, immediate admin demotion, unopened negatives, bank overdraft, concurrent opening and both-box rollback on a closed date. Backend no-emit typecheck passed, exit 0.

## Step 6 — Daily close

Step 5 commit: `8c75f9f3`. Daily preview computes opening entries before the date plus that day's entries with Decimal. Closing saves expected/count/difference, records only a nonzero difference as an adjustment, and creates a shortage for the custody owner or branch-box closer. It preserves later entries when counting an earlier date. A mismatched cached balance is refused for review instead of being hidden by a count. A difference needs a reason; a future close is refused.

Current owner/keeper/admin and branch access are checked. One box/date has one close; replay with the same count/reason has no effect and a conflicting count is refused. Box version and closed-through CAS commit the close, entries, adjustment and shortage together. Closed dates block all posting directions. Pending cash cannot be consumed by a shortage; later handover confirmation or payment correction uses today's posting date when its original date is closed.

The first close suite failed all 11 tests because closeDay was absent. Final suite: 11 passed, 0 failed/skipped. It includes exact/shortage/overage, keeper responsibility, guessed boxes and withdrawn grants, earlier-day counts preserving later entries, all posting-direction guards, concurrent counts, reserved-cash refusal, pending handover confirmation after closing and a real payment correction after closing. Backend no-emit typecheck passed, exit 0.

## Step 7 — Scoped reads and API

Step 6 commit: `fb048603`. Added authenticated branch-scoped treasury routes for boxes, statements, vouchers, safe destination metadata, handovers, badges, close preview/history, admin shortages/settlement, box settings and keepers. Every read reloads the active database user and current branch grants. Staff see only own custody or kept branch/bank boxes; receiving a handover exposes its sender and amount but masks the other custody ID/balance/entries. Shortages remain admin-only. Statements retain exact opening/closing/running balances across pages and date ranges. Reads never create custody or audit/money rows.

All treasury mutations resolve one explicit branch and reject All even with one accessible branch. New box/keeper/settings changes use current-admin checks. Bank-only overdraft is enforced; pending handovers prevent box deactivation. Keepers must currently access the branch. Shortage settlement is a full receipt into the receiving admin custody for cash (or the normal bank/OTHER route), with a stable source and settlement CAS. New branches now seed exactly three unopened default boxes inside their creation transaction without vouchers, while the existing single-active-branch release guard remains intact.

Before API implementation all 11 real HTTP cases failed. An invalid new-box request then exposed an uncaught Zod error returning 500; the endpoint boundary now converts it to a clear 400. Final HTTP suite: 11 passed, 0 failed/skipped. Branch service/routes plus actual branch/auth architecture checks: 4 files, 27 passed, 0 failed/skipped. Backend no-emit typecheck passed, exit 0. Coverage includes accountant/employee guessed IDs, old admin token after demotion, deactivation and grant revocation after a successful read, keeper receiver/removal, All read-only, foreign branches, admin box rules, one settlement voucher, read-only row snapshots, statement pages and atomic branch defaults.

## Step 8 — Reports and checks

Step 7 commit: `c5803d36`. Added scoped balance, period movement, cash-flow source reconciliation, shortage and daily-close history report endpoints. Native USD/LBP balances are separate; the USD equivalent explicitly uses today's current USD/LBP rate and states when a needed rate is missing. Voucher movement USD figures retain saved source rates. Both sides of internal transfers net to zero. Reconciliation lists historical/import exclusions, missing/mismatched/duplicate source vouchers and posting-date differences for closed-period corrections; openings, adjustments and other receipts (including staff settlements) are separate from customer/supplier/refund document totals. The existing cash-flow screen will consume this as its treasury view in step 9.

Eight independent read-only SQL checks now extend ledger-invariants: box-entry sums; entry/source/reversal shapes; customer lifecycle; refund vouchers; supplier lifecycle; opened negatives; pending ages; open shortages. Pending/shortage lists are review exceptions rather than financial defects. Maintenance has bilingual labels, exact values and links to affected box/voucher/customer/supplier screens.

The first report suite failed on absent modules; further red tests proved orphan sources and report endpoints were missing, and the maintenance label test failed before labels/links. Final DB/report/API run: 2 files, 23 passed, 0 failed/skipped (11 report/invariant cases and 12 API cases). Maintenance UI/composition/route checks: 3 files, 17 passed, 0 failed/skipped. Frontend build/typecheck, including backend project build, passed, exit 0. Tests plant stale balances, missing entries, duplicate/missing live receipts, changed source snapshots, missing refunds/payouts, removed payouts without reversals and orphan business references. The database refuses an impossible opened negative box without changing any constraint. Good-data checks and read-only row snapshots pass; current-rate valuation changes while saved voucher USD stays fixed.

Final step 9 focused frontend run: 9 files, 91 passed, 0 failed/skipped. Frontend typecheck (including backend project build) passed, exit 0. git diff --check passed. Chrome review servers are no longer listening on 3028/5178.


## Review fix — custody boxes counted from creation

Owner-approved review fix: a personal custody box could go below zero without any check flagging it. New migration `20261207100200_custody_counted_from_creation`. It backfills unopened custody boxes with a balance of zero or more as opened at creation, by their owner, using the scanner-safe `UPDATE ... WHERE "openedAt" IS NULL AND "kind" = 'CUSTODY'`. Migration `20261207100000_treasury` is unchanged. A custody box that is already below zero stays unopened. It is listed in a ninth treasury check, an exception list named "Custody below zero — review", and an admin may open only those boxes by count. New custody boxes are created opened at 0 by their owner. For any other custody box, openBox is refused with `TREASURY_CUSTODY_COUNTED`, and the desktop hides its Open button.

Money can leave a custody box only when the cash is there. This covers supplier payments and purchases, refunds, voids and reversals, and handovers. Staff keep the existing refusal. An admin who chose no box gets "You do not hold enough cash. Choose the branch cash box to pay from." in English and Arabic. If the cash is there but held by a pending handover, the existing reserved-cash message is shown. The desktop supplier payment, supplier purchase and refund dialogs already showed the box selector to admins, so they did not change.

New suite `treasury-custody-db` (5 cases):
- a new box opens at 0;
- an admin supplier cash payment is refused with an empty custody and posts from the chosen branch box;
- a staff payment, then a handover, confirmation and void, stays at or above zero at every step;
- the backfill runs on a planted healthy box and a planted negative one, and the negative one is listed and can be opened by count;
- of two concurrent 60 payouts from 100, exactly one succeeds and 40.00 remains.

The migration scanner test covers the new migration and what it contains. Existing tests that paid suppliers from an empty admin custody, and asserted the old negative balance, now fund custody or choose the branch box (corrections, reports, supplier-payables, sync worker). The reports test expects nine checks, and one reports case no longer opens an already-counted custody.

Gate:
- Plain `npm test` (database URLs unset): 475 files passed, 58 skipped (533); 3908 tests passed, 716 skipped (4624).
- `test:ci` in a fresh tmpfs `hc-phase3a-ci` container, which was removed afterwards: 533/533 files, 4624/4624 tests, 0 skipped, 787 s. Migrate, relay generate/migrate/typecheck, declaration emit, typecheck and lint each exited 0.
- Phone: 74/74 files, 550/550 tests; phone typecheck passed.
- Electron and frontend typechecks passed. graphify was updated.
