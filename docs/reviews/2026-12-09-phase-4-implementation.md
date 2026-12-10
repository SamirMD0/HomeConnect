# Phase 4 accounting implementation evidence

Status: Steps 2–11 implemented and the Step 11 final gate passed with zero failures and zero skips (see the last section). Not pushed or merged; awaiting owner review. The owner review `2026-12-09-phase-4-owner-review.md` is binding and supersedes the Step 1 proposals.

## Workspace and decisions

- Worktree `D:\User\Documents\HomeConnect-phase4`, branch `feature/phase-4-accounting`, parent local develop `cafe7250f658c8339e3522a1a27d40eb418121b6`.
- Step 1 map commit `113a4fcda6fab11905ac1bc7e12895f8859f9149`.
- Pinned source: Odoo Community 18.0 l10n_lb_account, commit `4bbcc57986a5948c846ed284020720fcf4c66c12`, manifest 1.0, LGPL-3. Shop subaccounts are identified explicitly; source names are preserved separately from display names.
- No live database, shop PC, Neon or Render access. No push/merge. Dependency installation is local to this worktree; no node_modules link. No CSV or credentials committed.

## Step 2 — schema, chart and capture foundation

- Additive migration `20261209110000_accounting`, after the existing treasury migrations. It contains no enum modifications and no enclosing BEGIN/COMMIT; the in-app runner owns its transaction.
- 561 chart accounts/groups, including the seven approved shop leaves; 32 posting-rule keys. VAT, classes 8/9, 370003 and 473001 excluded. Defaults map expense categories to 626991 without replacing an existing mapping.
- Disabled singleton settings, captureLiveAt timestamp, home-branch default and 12 OPEN periods for 2027. Debt and plan recognition dates backfill only new NULL columns from creation timestamps in Beirut; new records default to the current Beirut business date.
- Journal entries/lines and captured evidence are immutable. Deferred balance constraints refuse unbalanced journals. Native-positive zero-USD lines are valid. Ordinary manual entries cannot use control accounts; rules require active postable leaves.
- Raw source-change triggers capture immutable before/after evidence within the source transaction while accounting is OFF; later source adapters must cover these changes with complete accounting events.
- Red test evidence: chart/migration tests failed because the new artifacts were absent; database tests failed because accounting tables/client models were absent, after correcting the fixture's required branch code.
- Green targeted check: **4 files, 173 passed, 0 failed, 0 skipped**, comprising chart seed, accounting SQL migration, accounting database invariants and SQL safety scanner tests. The migration was applied using the in-app `planApply` statement plan inside one SERIALIZABLE transaction in disposable postgres:16.
- Prisma validation passed. Backend type check and final staged diff check are recorded at the checkpoint commit after completion.

Step 2 commit: `915cb961`. Backend type check passed with no errors.

## Step 3 — posting engine

- Immutable saved events and source revision cursors; capture also while OFF. Capture-key replays preserve the original event and refuse different monetary effects.
- Exact Decimal checks, USD balance enforcement and approved FX rounding up to USD 0.05; manual journals receive no automatic rounding. Positive native/zero-USD amounts remain represented.
- Shop-wide annual JV sequence; replay allocates no extra number. Corrections append the old entry's exact reversal and the replacement; previously absorbed opening sources receive a forward-dated baseline reversal/replacement delta.
- Posting date checks/locks the source period, then selects the earliest later OPEN month when closed; periods are created on demand. Pre-start originals are opening-absorbed.
- Per-product cumulative cent arithmetic is covered over 200 fractional effects; source/inventory integration remains Step 6.
- Targeted engine/schema/money check: **3 files, 23 passed, 0 failed, 0 skipped**. This includes real transaction rollback of a business source on accounting failure, closed-month reversal, frozen capture mappings and a one-LBP zero-cent receipt. SQL scanner is rerun for the additional line-order migration before the checkpoint commit.
- Backend type check passed before the final capture-conflict guard, whose types and behavior are exercised by the following checkpoint verification.

Steps 6–11 remain pending. Final full-suite totals, final gate evidence and the complete commit list will be recorded here as work proceeds.

## Step 4 — treasury capture and postings

- Transaction-end capture runs after the complete financial aggregate in the same SERIALIZABLE transaction. Raw source changes receive immutable coverage; unknown monetary sources remain diagnostic while OFF and block the business write after activation. Customer and inventory adapters are completed in the following checkpoints.
- Expense/owner movements and exchanges own their related vouchers, preventing duplicate cash or expense journals. Reversals preserve the original entry and its saved account mapping. Generic voucher reversals reclassify cash only if the actual reversal box differs.
- Pending/rejected handovers have no journal. Confirmed handovers use the confirmation business day for accounting. Daily-close deficits create staff receivables. Shortage settlement/write-off adapters retain the original carrying value.
- Cheque deposit position moves collect to clearing and remains through clearing; the finalized bank voucher closes clearing. Written-cheque relief uses the saved supplier payment book value and separate clearing FX. Cheque lifecycle regression tests retain the existing treasury behavior.
- Exact capture migration converts NUMERIC fields to JSON strings before decoding, preventing precision loss beyond JavaScript's safe integer range. A database regression stores 9999999999999999.99 exactly.
- PostgreSQL raw-query serialization/deadlock conflicts are preserved through capture/posting and recognized by the existing transaction retry handler. Red/green regression evidence: the new SQLSTATE test initially failed, then all **8 retry/idempotency tests passed**. Rollback fixtures use the same bounded retry policy.
- Targeted checkpoint: **10 files, 59 passed, 0 failed, 0 skipped** (accounting engine/chart/money/schema/migration/capture, saved treasury sources, retry helpers, incoming and outgoing cheque regressions). A cold-start run had 58 passes and one 5-second timeout; the complete rerun used a 60-second test allowance and passed. The disposable postgres:16 container applied all migrations and was removed afterward. No database credentials were saved or printed.
- Backend type check passed; SQL safety and the final staged diff are checked again immediately before the checkpoint commit.
- SQL safety checkpoint: **1 file, 167 passed, 0 failed, 0 skipped**. Combined with the treasury/accounting checkpoint: **11 files, 226 passed, 0 failed, 0 skipped**.

Step 5 tests have been written and run red: independent obligations and advance application correctly fail because their adapters are not yet installed. The draft-sale fixture also exposed a missing existing delivery-VAT snapshot field, which is corrected before implementation verification.

Step 4 commit: `2d0404f6`.

## Step 5 — customer ownership and corrections

- A confirmed sale owns the full goods and separately saved delivery revenue. Draft receipts remain advances; confirmation releases them without recognizing linked debt/plan revenue again. Independent debts and whole plans use their saved recognition date, not maturity or installment dates.
- Complete stored payment allocations settle receivables at saved book values and retain held overpayments as advances. Advance application/refund uses original carrying value and separate FX. Voiding a funding receipt reverses its applications and its cash once.
- Legacy prepaid delivery recognizes the full price, releases held deposits, and leaves only the unpaid receivable. Moved deposit allocations do not rewrite the receipt's original liability treatment. Reverting delivery moves no cash; voiding a previously applied deposit reopens the delivered receivable.
- Returns own their cash/store-credit disposition and receivable relief. A reversal becomes a revision of the original return source, so the engine appends the exact original journal reversal; changed cash recovery then posts a replacement reclassification to the actual receiving box or the original refund payer's staff receivable. Store-credit applications use 419110.
- Imports and synthetic imported settlements post OPENING_CORRECTION against capital, with no cash or sales revenue. Branch/party moves append control-account reclassifications while preserving historical cash/revenue dimensions and all original rows. KEEP_ONLY duplicate cancellation uses the persisted merge audit's cancelled-debt IDs, preserving previously earned revenue against capital; no description-based guess is used.
- Capture dates come from the owning stored document rather than the final child-row insertion. Related prepaid parents are recaptured after deposit allocation changes. Transaction-local activity/correction audit evidence supplies the acting user and is retained in the immutable snapshot.
- A branch-transfer regression exposed the business service's SET CONSTRAINTS ALL IMMEDIATE. Journal insertion now defers only its two balance constraints before inserting the header and nested lines; commit still validates balance.
- Red/green database regressions covered missing customer adapters, draft advance release, owning-document dates, prepaid deposit voiding, KEEP_ONLY equity correction and acting-user attribution.
- Targeted accounting/customer/schema check: **11 files, 52 passed, 0 failed, 0 skipped**. Existing customer/financial/sales service regressions: **6 files, 110 passed, 0 failed, 0 skipped**. Combined checkpoint: **17 files, 162 passed, 0 failed, 0 skipped**. Temporary containers were removed after each check.
- Accounting ESLint check passed. Backend type check passed before the final added plan/advance-void assertions and is repeated immediately before committing this checkpoint.

## Step 6 — supplier and stock side

- Owner decision applied: the shop is not VAT-registered, so purchase VAT is part of product cost exactly once (receipt cost and last purchase price use the VAT-inclusive line total). This is the only change to existing cost behaviour; the existing LBP purchase database test was updated to the owner rule (USD 22.20 for 2 × 993,450 LBP at 89,500; last price 993,450 LBP).
- Receipts post Dr 370001 / Cr 370002 GRNI at saved cost; invoices Dr GRNI / Cr 401101, netting same-command purchases. Invoice-vs-receipt differences above 0.05 go to COGS 611701 "purchase price difference", or are owned by a saved I26 COST_ADJUSTMENT (Dr inventory / Cr GRNI) when one exists. MANUAL non-stock lines post to their saved expense leaf (default 626991).
- Transfers carry a saved send-time accounting value (`accountingLocationCostUsd`); the average-cost engine is unchanged. Unassigned stock is attributed to `accountingSettings.homeBranchId` with location UNASSIGNED. Per-product cumulative cents plus a global cent-allocation pool keep 370001 equal to the rounded six-decimal shop value (R14).
- Migration `20261210110000_accounting_inventory_sources` is additive: nullable columns, FKs, an index and the `accounting_valuation_pools` cursor table.
- **Root cause of the $10 GRNI mismatch:** a saved COST_ADJUSTMENT referencing an invoice changes that invoice's matched goods value, but the capture only grouped changes by their own owner, so the invoice position was never recomputed (it kept GRNI 100 + COGS 10 while the adjustment credited GRNI 10). `dependentOwners` now adds the referenced invoice. A second defect of the same kind: `currentGrniExact` (the control seed) omitted the adjustment's own GRNI credit; it now includes it, matching the adapter and the pool seed.
- **Performance regression found and fixed:** the existing 100-row onboarding contract (< 5 s) took 11.7 s. Each product-value event recorded every changed stock movement of the transaction as evidence (7.6 MB of snapshots for 100 products). Product valuation now reads only its own product's changed rows. Sources that never had and still have no monetary effect are covered together by one compact `NO_MONETARY_EFFECT` coverage event per flush; their raw rows stay immutable in `accounting_source_changes`. The 100-row batch and product import also get the codebase's existing bounded-batch `timeoutMs: 120_000`.
- Test isolation: valuation pools are shop-wide cursors, so the accounting fixture reseeds them inside its rolled-back transaction; inventory assertions use deterministic per-product lines plus a baseline-relative global R14 check. The customer-merge FK coverage list now names `journal_lines` (merge never moves journal lines; it appends reclassifications). The debt-route mock transaction now provides the two methods capture needs.
- Targeted checkpoint (disposable postgres:16 on 127.0.0.1:55432): accounting, suppliers, inventory, stock transfers, treasury, sales, customers, financial, products and prisma suites — **191 files, 1,588 passed, 0 failed, 3 skipped** (skips are flag-gated suites outside this checkpoint; the final gate runs with zero skips). SQL safety scanner + bundled-migration tests: **2 files, 171 passed**. Backend type check and ESLint on changed files passed.

Step 6 commit: `82685c8c`.

## Step 7 — opening, catch-up and completeness

- `startDate` is a setting (first of a month, default 2027-01-01) and may not be before the business date capture went live; the refusal names the first allowed month. Start date and home branch lock once the opening is posted.
- **Preview** = current operational control balances (cash/bank boxes split into 540003 clearing and 540010/540011 to collect, receivables 411111, advances 419101, store credit 419110, payables 401101 with issued-but-uncleared supplier cheques added back per R3, staff 428001, inventory 370001 by product/branch/location with R14 cents, GRNI 370002 by branch) **minus** the captured effects (lines − beforeLines) of every event dated on or after the start date. Native amounts roll back exactly; LBP balances are valued at the official USD→LBP rate effective on the start date. Owner capital 101301 is the per-branch plug.
- Blockers: invalid/early start date, missing home branch, saved changes on/after the start with no event (`UNCAPTURED_CHANGES`), captured events needing review, missing LBP rate, already posted. The preview carries a SHA-256 hash; posting recomputes it inside the locked transaction and refuses if balances moved.
- **Post** (admin, once): writes the OPENING journal on the start date, sets `openingEntryId`, then catches up in the same transaction. **Catch-up** posts every captured event dated on/after the start, or captured after the opening, in capture order; a second run posts nothing.
- Engine correction found while testing (follows R13 and the opening method): previously any event dated before the start was treated as absorbed in the opening, even one captured *after* the opening was posted, which would have dropped it from the books. Now only events captured up to the opening cut-off are absorbed; later back-dated events post on the start date (first open month). The cut-off is the newest `capturedAt` at posting, taken from the same clock that stamps events (the app and database clocks differ by about a second in Docker). The existing engine test was split into both cases.
- **Completeness** classifies every captured event as POSTED, OPENING_ABSORBED, NO_MONETARY_EFFECT, WAITING_FOR_OPENING, MISSING or NEEDS_REVIEW and lists uncaptured saved changes; `complete` is true only with no MISSING, NEEDS_REVIEW or uncaptured rows.
- Routes `/api/v1/accounting/{settings,opening/preview,opening,catch-up,completeness}`: admin role, then the account is re-read inside the transaction (no password prompt). They are mounted only when `HOSTED_MODE` is not `true`, so the hosted relay never serves the books.
- Known limit for review: inventory per branch/location in the opening is split by quantity; the engine afterwards moves value by actual movements, so reconciliation compares inventory per product (Step 9), not per location.
- Tests: opening preview/post/hash/catch-up/back-dated/completeness/settings-lock database test, start-date unit test, admin-only and validation route test, hosted-mode 404 test. Accounting directory: **16 files, 67 passed, 0 failed, 0 skipped** (run with the accounting/treasury DB flags). ESLint and backend type check passed.

Step 7 commit: `784b030b`.

## Step 8 — month close/reopen and manual journals

- **Close** (admin only): the opening must be posted; the month must be on/after the start and already ended; every captured event up to its last day must be posted or explained (no MISSING or NEEDS_REVIEW in completeness). The period row is locked FOR UPDATE, so it serializes against postings, which lock it FOR SHARE. Closing writes a CLOSE event. Sources saved later for a closed month post on the first day of the next open month (R13, already in `postingDate`); nothing posted is changed.
- **Reopen** (admin only): needs a non-blank reason (the database check also refuses a blank one); writes a REOPEN event with the reason. `GET /periods` lists every month from the start to today with status and the full close/reopen history (who, when, why).
- **Manual journals** (admin only): non-blank reason (stored as the memo), at least two lines, exact balance in USD with no automatic rounding (the difference is named), an open month on or after the start (never moved silently), not in the future, active leaf accounts only and **no control account** (refused in the service with a clear bilingual message, and again by the existing database trigger). LBP lines carry the admin's USD value; the rate is derived. `requestId` makes the post idempotent.
- **Corrections** are full reversals (`REVERSAL`, linked by `reversalOfId`) in an open month on/after the original; a second reversal is refused; the original entry is never edited.
- Completeness now classifies an event inside the opening as OPENING_ABSORBED before looking at its review notes: once absorbed, its notes cannot change the books, so they must not block a month close.
- Routes: `GET /periods`, `POST /periods/close`, `POST /periods/reopen`, `POST /manual-journals`, `POST /manual-journals/:entryId/reverse`, all behind the same admin check (no password prompt).
- Tests: close/reopen/R13-forwarding/history and manual journal rules/LBP/idempotency/reversal database tests (isolated from shared-database leftovers by starting the books in 2032); route test covers non-admin refusal for every new path and a blank reopen reason. Accounting directory: **17 files, 69 passed, 0 failed, 0 skipped**. ESLint and backend type check passed.

Step 8 commit: `e4215110`.

## Step 9 — reports, reconciliation and source sampling

- Reports (admin only, USD with native amounts kept): **journal** (entries in date/number order with lines, reversal links, author), **ledger** (one account, optional party/box/product/branch filter, opening plus running USD balance and a running native balance when the account has one currency), **trial balance** (opening, period debit/credit, closing; `balanced` flag), **profit and loss** (class 7 revenue, class 6 expenses), **balance sheet** (by account nature; the not-yet-closed class 6/7 result is shown inside equity; `balanced` flag), **customer/supplier statements** from the ledger per currency.
- **Reconciliation** compares ledger control balances with the operational records by box/account, customer/account/currency, supplier/currency, staff/currency, inventory per product (plus the cent-allocation pool and the shop total), and GRNI per branch. Each row shows operational, bridge, expected, ledger and difference; `zero` is true only when every difference is zero.
  - **R2 bridge** per cheque wallet: wallet balance = ledger cheques to collect + ledger cheques in clearing (deposited cheques listed).
  - **R3 bridge** per supplier and currency: supplier screen balance + issued-not-cleared cheque payments = ledger payable (cheque numbers listed).
  - Inventory is reconciled per product, not per branch/location: the opening splits value by quantity, and afterwards the engine moves value by actual movements (Step 7 note).
- **Management P&L note** (English + Arabic) returned with the P&L and the reconciliation: timing (confirmation/obligation dates; closed-month changes move forward), cost (saved stock-out costs vs estimates from current product data), coverage (opening cut-off; legacy deposits and imports as liabilities or opening corrections) and classification (price differences, stock gains/losses, write-offs, rounding, FX). Owner capital/withdrawals are outside profit in both. The note explains the gap; it does not compute the Phase 3B figure.
- **Source tracing** (`GET /entries/:id/trace`): journal entry → captured event → covered raw source changes → whether each saved row still exists, plus a check that the entry lines equal the event position (or the exact reversal of the earlier entry).
- Tests: a database scenario with an opening, an expense, a deposited customer cheque (R2 = 100) and an issued supplier cheque (R3 = 120), plus a manual journal: every reconciliation difference is zero, both bridges are nonzero and shown, trial balance and balance sheet balance, P&L 100 − 35 = 65, statements and ledger running balances agree; after the supplier cheque clears the R3 bridge disappears and it is still zero. A second test posts 80 expenses, 40 reversals and 80 debts and traces a deterministic sample of **200 entries** back to their events and saved rows (all match). Route test covers non-admin refusal for every report path.
- Accounting directory, run file-by-file as the CI gate does (`--no-file-parallelism`): **18 files, 71 passed, 0 failed, 0 skipped**. With two parallel workers against the one shared test database, long serializable fixtures that update the single settings row hit 5 s timeouts in unrelated files; the gate never runs DB files in parallel. ESLint and backend type check passed.

Step 9 commit: `c12f2662`.

## Step 10 — admin screens and sync exclusion

- **Accounting page** (`/accounting`, admin only in the route guard, the sidebar and the page itself; desktop only, the phone app is untouched). Ten sections in one page with a bilingual section bar: Reconciliation (default), Journal, Ledger, Trial balance, Profit & loss, Balance sheet, Statements, Manual journal, Months, Setup & completeness. Existing Aurora style: logo blue for brand and open states, green only for money in and done states (posted, balanced, zero differences), red for real problems, light theme only. Every label is English / Arabic; amounts are tabular and end-aligned with native currency shown beside USD.
- **Printable**: every report section has a Print button and a print-only heading with the range, branch and print time; filters, tabs and action buttons are hidden in print (existing `report-print-root` print stylesheet).
- **Setup**: start date and home branch (locked once the opening is posted), the opening preview with blockers, totals, the owner-capital plug per branch and every row (today / captured since start / opening / USD), and a two-step confirm to post once. Then catch-up and completeness with a status filter and counts.
- **Months**: close with a confirm step, only for ended months once the opening is posted; reopen needs a reason; full history (who, when, why) per month.
- **Manual journal**: control accounts are not offered (the server refuses them anyway); live debit/credit totals with the exact difference; LBP lines take the admin's USD value; `requestId` per form makes double submits harmless. Manual entries can be reversed from the journal with a date and reason.
- **Reconciliation** shows every family with its difference count, a "differences only" filter, the R2 wallet bridge and the R3 issued-cheque bridge as separate tables, and the management P&L note in both languages.
- **Hidden staff fields**: every field Phase 4 adds (accounting ids, settings, accounts, rules, entries, lines, events, periods, valuation pools and positions, per-location accounting cost) is added to the hidden list in `shared/branch-stock-projection.ts`, so staff responses never carry them. None of these names exist on `main`, so no existing response changes.
- **Sync boundary**: a new `withoutAccountingFields` removes those fields at every depth for **every role, admin included**. It runs on everything the PC worker sends to the relay and again on every record and result the relay serves to a device. The relay capability list is unchanged.
- Tests: `sync-exclusion.test.ts` (nested records, arrays, results and error details; every staff role; a fake relay that accepts admin cost data still receives no accounting field) and `accounting-frontend.test.tsx` (nav item admin-only, EMPLOYEE and ACCOUNTANT refused without loading books, all ten sections bilingual with print controls). Sync, relay and shared suites: **33 files, 292 passed** (the 42 skips are database-gated suites that run in the Step 11 gate). Frontend accounting and layout tests: **3 files, 20 passed**. Frontend type check, backend type check and ESLint passed (four existing warnings on untouched lines). Design detector: no findings after one fix (notice tone colours).
- Not checked in a live browser: the screens were verified by type check, render tests and the design detector, not by a click-through against a running backend.

Step 10 commit: `e5fae3f1`.

## Step 11 — final gate

Gate fixes (test-side only, no behaviour change):
- `9197a3c5`: the branch-scope route registry (`backend/src/test/branch-global-routes.ts`) now classifies the 20 admin-only `/api/v1/accounting/*` routes as shop-wide (one ledger with branch tags; reports filter by branch).
- `81e4fb33`: the mocked Prisma client in `auth.service.test.ts` gains the accounting-capture surface (`$queryRaw`, `accountingSourceChange.findMany`), because every financial transaction now ends with the capture step.

Results (exact):
- `graphify update .`: rebuilt, 16,585 nodes, 53,479 edges, 522 communities (`graphify-out` is ignored by git).
- `npm test` with `DATABASE_URL` and `RELAY_DATABASE_URL` unset: **487 files passed, 84 skipped; 3,974 tests passed, 832 skipped, 0 failed** (the skips are the database-gated suites, covered by test:ci).
- `npm run test:ci` in a temporary Docker `postgres:16` on `127.0.0.1:55432` (tmpfs data, random password never printed), database `homeconnect_ci_phase4_phase5_phase6`, relay database `homeconnect_relay_ci`, all migrations applied fresh: **571 files, 4,806 tests passed; 0 failed, 0 skipped files, 0 skipped tests** (`assert-zero-skips` passed). The container was removed afterwards.
- `npm run audit:migration-drift` on that database: 0 allowlisted rows, no unknown drift.
- SQL safety scanner over all four Phase 4 migrations (`20261209110000_accounting`, `20261209120000_accounting_line_order`, `20261209130000_accounting_exact_capture`, `20261210110000_accounting_inventory_sources`): all SAFE (718, 1, 2 and 10 statements, no violations). No DROP; the only UPDATEs are `WHERE <newcol> IS NULL` backfills (`debts.recognitionDate`, `installment_plans.recognitionDate`, `expense_categories.ledgerAccountId`); no new enum values.
- `npm run lint`: exit 0, 0 errors (234 warnings, none in accounting files). `npm run typecheck` (frontend, backend, relay): exit 0. `npm run typecheck:electron`: exit 0. `npm run build`: exit 0.
- The packaged release-audit runner (`scripts/release-audit-run.ts`) was not run as a wrapper: it requires its own `hc_audit_test_ci_*` database, which conflicts with the database name this gate requires. Its parts (drift audit, test:ci, lint, type check, build) were run directly above. Installer packaging (`pack:win`/`dist:win`) was not run.
- Worktree left clean.

Owner decisions applied:
- Not VAT-registered: supplier VAT goes into product cost (the one allowed change to existing purchase behaviour).
- Books start 2027-01-01 (setting), in USD with native amounts kept; one set of books with branch tags; financial year January–December; legal form skipped (neutral owner accounts 101301 capital, 451521 current, 101401 retained earnings).
- Month close and reopen are admin-only; reopen needs a reason; history is permanent. No password prompts for a signed-in admin.
- R1 handovers post at confirmation; R2 cheque deposits move collect → clearing per wallet; R3 issued supplier cheques post at clearing, with the issued-not-cleared bridge per supplier and currency; R13 entry date is the source date if its month is open, else the first day of the next open month; R14 cumulative per-product cent posting.
- Opening = current balances minus captured effects dated on or after the start; owner capital is the plug per branch; uncovered balances block posting; catch-up runs afterwards.
- Accounting stays out of every sync payload for every role, admin phones included; the relay capability list is unchanged; the phone app is untouched.

Commits on `feature/phase-4-accounting` (oldest first): `113a4fcd` map, `915cb961` schema/chart/capture, `c273d6ee` posting engine, `2d0404f6` treasury, `84d9f535` customer side, `82685c8c` supplier/stock, `784b030b` opening, `e4215110` periods/manual journals, `c12f2662` reports/reconciliation, `e5fae3f1` screens/sync exclusion, `9197a3c5` and `81e4fb33` gate test fixes, and this document's commit.

Known limits for review:
- Inventory reconciles per product, not per branch/location (the opening splits value by quantity).
- The management P&L note explains the gap to the Phase 3B report; it does not compute the Phase 3B figure.
- VAT-in-cost applies unconditionally (no per-purchase toggle).
- Prepaid conversion and credit applications in operational receivables have no dedicated reconciliation test.
- The accounting screens were checked by type check, render tests and the design detector, not clicked through against a running backend.
