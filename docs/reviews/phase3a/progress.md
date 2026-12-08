# Phase 3A implementation evidence

Base: develop `80520794`; isolated branch `feature/phase-3a-treasury` in `D:\User\Documents\HomeConnect-phase3a`. Main checkout's uncommitted accounting assessment is preserved.

Owner clarifications are recorded in the spec: staff may record today-only debt/plan payments, corrections remain admin-only; zero is allowed only for OPENING vouchers; historical payment/supplier-payment exclusions survive corrections and replacements, with actual cash corrections requiring explicit admin adjustment.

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
