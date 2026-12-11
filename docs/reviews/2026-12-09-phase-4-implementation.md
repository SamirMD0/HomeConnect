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
- The accounting screens were checked by type check, render tests and the design detector, not clicked through against a running backend. (Superseded: see "Review checks" below.)

## Review checks (2026-12-10)

Three checks were asked for before merge. All work is on `feature/phase-4-accounting`, one commit per fix, not pushed or merged:

| Commit | What |
|---|---|
| `d9d599d5` | sweep raw changes written outside money transactions |
| `d11905d2` | fewer capture round trips; 30 s default money-transaction timeout |
| `fc8e16c4` | before the opening, keep the sale when capture fails, record it, retry later |
| `d60f4955` | shop-scale benchmark script and results |
| `8067003f` | block the opening while sales would carry VAT (found in the click-through) |
| `b4b15d37` | manual journal Side/Currency columns readable (found in the click-through) |

### 1. Writes outside money transactions

Write paths to the 37 captured tables:
- **Runtime app writes** all go through `runFinancialTransaction`, which ends with `captureAccountingTransaction`.
  - Plain `prisma.$transaction` callers were checked: none write a captured table.
- **Paths that bypass it:**
  - the bundled migration executor (migrations and backfills);
  - the repair runner (deliberately left without a capture hook);
  - dev/maintenance scripts;
  - manual SQL;
  - backup restore.
- The capture trigger still records each raw change in `accounting_source_changes`; nothing links it to an event yet ("uncovered").

How uncovered changes are handled (`d9d599d5`):
- `sweepUncoveredChanges` turns uncovered changes into events.
  - It processes one savepoint per source transaction and rebuilds against the live row.
  - Groups with no money effect share one NO_MONETARY_EFFECT event, so non-money edits never block anything and never pile up.
  - Money groups get a normal event. If the rebuilt values need review, the event is stored with its diagnostics and not posted. The sweep never throws, so a capture problem cannot break a non-money edit.
- When it runs:
  - on backend start, in non-hosted mode (`capture-sweep-job.ts`);
  - before the opening preview, opening post, catch-up and completeness;
  - before month close;
  - from the admin "Retry capture" button (`POST /accounting/capture/sweep`).
- Before the opening:
  - The preview blocks on any uncovered change dated on or after the start date (`UNCAPTURED_CHANGES`).
  - Completeness lists any that remain.
- After the opening:
  - Money edits made through the app fail hard if they cannot be posted, as before.
  - Edits from outside the app are picked up by the sweep and posted by catch-up, or held for review. Catch-up skips events with diagnostics.
  - Month close refuses while uncovered changes exist in the month.
- DB tests (`capture-paths-db.integration.test.ts`), one per class:
  - in-app non-money edits are covered as no money effect, also after the opening;
  - SQL written outside capture: no-effect edits are covered, money edits post, unreadable ones wait for review;
  - a later capture is never undone by an older snapshot;
  - a swept non-money leftover blocks neither the opening preview nor completeness;
  - month close waits for unswept changes, then closes, and a bad leftover never breaks later edits.
- **Restore check:** the perf database (48,978 capture rows) was dumped with `pg_dump` and restored into a fresh database in the same container. The counts are identical: 48,978 changes, 0 uncovered, 404 events, 173 journal entries.

### 2a/2b. Speed at shop scale

Disposable database `homeconnect_perf_phase4` (`scripts/phase4-capture-benchmark.ts`, which refuses any other database).
- Seeded with made-up data: 20,800 products, 10,000 customers, 51,040 stock movements, 15,000 debts and 15,016 payments.
- Medians in ms. The results JSON is in `docs/reviews/phase4-review/`.

| Action | Before Phase 4 (triggers off) | Capture only (books not opened) | Books opened (posting) | Added with books open | Capture rows / bytes |
|---|---:|---:|---:|---:|---:|
| Counter sale (9 samples) | 75.3 | — | 169.3 | **+94** | 6 / 9 KB |
| Customer payment (9 samples) | 80.4 | — | 162.0 | **+82** | 6 / 9 KB |
| Stock transfer (9 samples) | 272.8 | — | 498.4 | **+226** | 41 / 53 KB |
| 20-line supplier purchase (3 samples) | 901.9 | 1,354.3 | 1,960.4 | **+1,058** | 102 / 147 KB |
| Brand cleanup, 500 products | 2,077.6 | 2,451.5 | 2,544.8 | +467 | 500 / 1.06 MB |
| Price change, 5,000 products | 714.1 | 5,769.9 | 5,528.8 | +4,815 | 5,000 / 10.8 MB |
| Import, 100 rows | 6,094.2 | 7,343.0 | 7,929.7 | +1,836 | 400 / 658 KB |

The 3-sample "capture only" medians from the first run, with 9 samples where marked above, were:
- counter sale 170.4 ms;
- payment 127.5 ms;
- stock transfer 347.5 ms.

Baselines move about ±30% between runs.

Target check:
- **Met:** counter sale and payment add under 150 ms.
- **Not met:**
  - A stock transfer adds about 226 ms.
  - A 20-line purchase adds about 1.06 s, roughly 50 ms per line.
  - Each stock line is valued, posted and linked. Profiling already cut the purchase's capture queries from 468 to 286 (`d11905d2`), and the remaining cost is per-line posting work. Further cuts need a batched posting path; that is a design change and was not made here.
- **Bulk actions stay within their limits:**
  - `d11905d2` raised the default money-transaction timeout from Prisma's 5 s to 30 s. The 500-product brand cleanup has its own 120 s limit; it hit "Transaction not found" at 5 s before this.
  - The 5,000-price change, at 5.5 s, is not an app action: prices come from presets. It shows the cost of a bulk edit.
- Growth of `accounting_source_changes`:
  - about 1.5 KB per captured row; about 2.2 KB per row for price rows, which store whole product rows.
  - A day of 50 sales, 30 payments and a few purchases adds roughly 1–2 MB.
  - The perf database grew from 51 MB to 102 MB over all benchmark runs, including a 5,000-row price change per run.
- The real opening at this scale (start 2027-01-01):
  - preview 11.1 s;
  - post 189.5 s for 30,042 opening rows.
  - The accounting routes allow 300 s.

### 2c. Capture failures before the opening (`fc8e16c4`)

No Settings switch was built, as instructed.
- Before the opening is posted, capture runs inside `SAVEPOINT accounting_capture`.
  - On an error other than a serialization failure, only the savepoint is rolled back.
  - The business write commits.
  - A row is recorded in `accounting_capture_failures` (migration `20261210140000_accounting_capture_failures`, additive, scanner SAFE).
- The raw rows stay uncovered, so:
  - completeness lists them;
  - the opening preview blocks (`CAPTURE_FAILURES`, plus `UNCAPTURED_CHANGES`).
- "Retry capture" runs the sweep.
  - Each re-captured event carries `recapturedLate: { failureId }` in its snapshot.
  - Completeness shows a count and a per-row flag; the opening preview lists these events under their own heading.
  - The failure row is marked resolved.
- A late event goes to NEEDS_REVIEW only if a money row it rebuilds from has changed since the raw trigger "after" row. Otherwise it posts normally.
- After the opening, capture fails hard, exactly as before.
- The accounting page shows open failures with a Retry button.
- DB tests:
  - a failure before the opening is kept, recorded and retried late;
  - a row that moved on goes to review;
  - after the opening, capture fails hard.

**How this weakens R15, stated plainly:**
- A late re-capture is rebuilt from the database as it is when the sweep runs, not as it was at sale time. The comparison with the raw "after" row covers only rows the transaction changed.
- Rows it only read are read live in both paths. For example:
  - a product's average cost used for cost of sales;
  - an exchange rate;
  - a tax profile.
  - If one of these changed between the failure and the retry, the late event uses the newer value and is not flagged.
- The window is only between a failure and the retry, and only before the opening. The opening rolls back by these same events, so the opening absorbs any difference rather than the P&L.
- There is also a gap that predates these checks:
  - NEEDS_REVIEW has no admin action to resolve it.
  - Such an event blocks month close for its month until a code-level fix exists.
  - A "resolve review" action (repost after the source is corrected, or accept with a reason) is needed before go-live.

### 3. Click-through against a running backend

Setup:
- Disposable `homeconnect_click_phase4` in the temporary container.
- Backend on 127.0.0.1:3091 with its own APPDATA:
  - automatic backups off, backup folder pointing to an empty dedicated folder;
  - 0 files were written there.
- Sync off: `sync_worker_state.enabled = false`.
- Vite on 127.0.0.1:3092.
- Signed in as the seed admin; EMPLOYEE and ACCOUNTANT test users created through the API.
- Capture was backdated to 2026-11-30 on this database so the books could start 2026-12-01 and posting after the opening could be exercised today.
- 17 screenshots are in `docs/reviews/phase-4-screens/`.

Walked:
- Setup: start date and home branch.
- Opening preview: debits 3,166 = credits 3,166; owner capital 2,500.
- Posted `JV-2026-000001`; catch-up posted 2 later entries.
- Business actions after the opening, created through the API:
  - a counter sale (450);
  - a customer cash payment (100);
  - a cash expense (40);
  - a customer cheque (150), deposited to the bank;
  - an issued supplier cheque (200).
- Reconciliation: zero differences in every section, with both bridges shown:
  - R2: the cheque wallet holds 150 in clearing;
  - R3: issued supplier cheque OUT-2001, 200, not cleared; supplier screen −466, bridge −200, ledger −666.
- Journal, ledger (cash 1,010) and trial balance (5,522 / 5,522 for the period; 3,916 / 3,916 closing).
- P&L (revenue 750, expenses 40, profit 710).
- Balance sheet (3,876 = 666 + 3,210).
- Customer statement (closing 50).
- A manual journal (`JV-2026-000010`, Dr Miscellaneous / Cr Owner current account, 25) and its reversal (`JV-2026-000011`).
- Catch-up and Retry capture: complete; 8 posted, 4 in the opening, 14 with no money effect, 0 problems.
- Print preview of the trial balance: the app chrome is hidden and the period/printed stamp shows.
- Roles:
  - All 21 `/api/v1/accounting/*` routes return 403 for EMPLOYEE and for ACCOUNTANT.
  - In the UI the accountant has no Accounting link, and `#/accounting` redirects to the dashboard (`ProtectedRoute allowedRoles={['ADMIN']}` plus the page's own admin check).

Found and fixed:
- **Every sale after the opening was refused** with "The stored accounting source needs admin review; nothing was saved (SALE)".
  - Cause: the seed and migration `20260906150000_seed_default_tax_configuration` give every install an 11% default tax profile. The shop has no sales VAT, so after the opening a taxed sale is refused by design.
  - Fix (`8067003f`): the opening preview now blocks (`SALES_TAX_PROFILE`) while the default or any in-use product tax profile has a rate above zero. Posting is blocked too. Tested in `opening-db.integration.test.ts`.
  - **Owner action needed:** there is no screen to change the default tax profile. Before the books are opened on the shop PC, its default profile must be zero-rated. Nothing was changed on the shop PC or the live database. The click database was switched to `LB_ZERO` with SQL.
- **Manual journal columns** (`b4b15d37`): at 1440 px the Side and Currency selects shrank to their arrows, so you could not see Debit or Credit. Widths are rebalanced and the row fits.

Seen, not changed (outside Phase 4 or cosmetic):
- A delivered sale created through the API did not move stock: stock stayed at 3 and no cost of sales was posted. Ledger and records still agree. This is existing sales/fulfilment behaviour.
- With the books opened on the start date, the trial balance shows the opening entry in the Period column, not the Opening column.
- Journal and statement lines show raw source codes such as `DEBT` and `TREASURY_VOUCHER` instead of friendly names.
- The printed trial balance shows its title twice: the panel heading and the print stamp header.
- Months: December 2026 cannot be closed until it ends, so close and reopen with a reason were not clicked. They are covered by `period-manual-db.integration.test.ts`.
- The first accounting page before setup opens on Reconciliation with "Choose the home branch" rather than on Setup.

### Tests and gate for the review checks

- **Targeted runs:**
  - The accounting suite with DB tests: 77 passed / 5 timed out at 5 s while the click backend and Vite were running. The two affected files rerun alone: 7/7 passed.
  - One earlier combined run had 6 failures, in capture-db and reports-db. Each passed alone, and the next three full runs were clean (79/79, 79/79, 82/82). Both events are recorded here as load-related flakiness.
  - `opening-db.integration.test.ts`: 4/4.
  - Frontend accounting tests: 3/3.
- **Full gate**, run after all six commits with the click servers stopped:
  - `npm run test:ci` in the temporary Docker `postgres:16` on 127.0.0.1:55432 (database `homeconnect_ci_phase4_phase5_phase6`, relay `homeconnect_relay_ci`): **572 files, 4,816 tests passed; 0 failed, 0 skipped files, 0 skipped tests**, in 940 s.
  - `npm run lint`: exit 0, 0 errors, 234 warnings (unchanged from Step 11).
  - `npm run typecheck` (frontend, backend, relay): exit 0.
  - `npm run typecheck:electron`: exit 0.
  - `npm run build`: exit 0.
  - `npm run audit:migration-drift` on a freshly migrated database (the tmpfs container stopped once, between test:ci and this step, and was re-created): 0 allowlisted rows, no unknown drift.
  - SQL safety scanner: all five Phase 4 migrations SAFE, with 718, 1, 2, 10 and 2 statements. The new one is `20261210140000_accounting_capture_failures`.
  - Vitest rewrote 8 snapshot files to LF line endings with identical content; they were restored. The worktree was left clean.

## Last round before merge (2026-12-11)

The owner approved a last round ("Yes, last round"). There is one commit per item, nothing is pushed or merged, and the worktree is left clean.

| Commit | Item |
|---|---|
| `5de38644` | 1. Default sales tax profile in Settings, plus a one-click product reset |
| `f77be991` | 2. Resolve NEEDS_REVIEW events from the completeness list |
| `dc76082a` | 3. Polish: opening column, source names, one print title, setup first |
| — | 4. Investigation only; no code change |
| `dfd22125` | Gate: two DB test fixes found by the full run (see Gate) |

### 1. Default tax profile screen (go-live blocker)

- **The panel.** Settings has a new admin-only "Sales tax / ضريبة المبيعات" panel. It shows the note "This shop is not VAT-registered: use 0% / المحل غير مسجّل في الضريبة: استخدم 0%".
  - A picker lists every active profile, LB_ZERO included. A profile whose rate is not in effect today is listed but disabled.
  - A non-zero default is marked "Not zero-rated".
- **The bulk reset.** "Set all products to the default profile" first shows how many active products carry their own profile, and which of those profiles are above 0%.
  - The server repeats the count before it writes. If the number changed, it refuses and asks the admin to confirm again.
  - The reset clears `products.taxProfileId`, so each product follows the default.
- **The link.** The opening preview's SALES_TAX_PROFILE blocker now links to it: "Fix in Settings", which opens `#/settings?section=tax`.
- **Rules.** There is no password prompt. Both actions are logged: `TAX_DEFAULT_PROFILE_CHANGED` and `TAX_PRODUCTS_SET_TO_DEFAULT`. No migration touches tax data, and both writes run only when an admin clicks.
- **Existing sales are not changed.** Checked in code:
  - Every sale item stores its own `taxRateSnapshot`, `taxCodeSnapshot`, `vatAmount` and `lineTotalIncVat`. Order delivery stores `deliveryTaxRateSnapshot` and `deliveryVatAmount`.
  - `recalculateOrder` totals from those stored item snapshots. Invoices, receipts and returns read the stored values; the return reversals negate stored amounts.
  - The profile is read again only when a line is added or edited, or when the delivery fee or delivery treatment changes. That is the normal "re-price this line" path, on orders that can still be edited; the item routes also refuse orders linked to a debt or plan.
  - The DB test checks this directly: the hash of all `sales_order_items` rows is the same before and after both actions.
- **Owner step on the shop PC.** With clicks only:
  1. Settings → Sales tax: pick LB_ZERO and click Save default.
  2. If the panel lists products with their own profile, click "Set all products to the default profile", then Confirm.
  3. Open the opening preview again. The SALES_TAX_PROFILE blocker is gone.
- **Tests:**
  - `tax-settings.routes.test.ts` (3): EMPLOYEE and ACCOUNTANT are refused on all three routes before the service runs; an admin succeeds without a password; input is validated.
  - `opening-db.integration.test.ts` (+2): the picker plus the bulk reset clear the blocker; a count mismatch is refused; stored sale items are unchanged; both log rows are written. A default whose rate has ended is refused.
  - `TaxSettingsPanel.test.tsx` (4) and `SettingsPage.test.tsx`: the note, the list with LB_ZERO, the count before confirming, and the panel hidden from non-admins.

### 2. Resolve NEEDS_REVIEW (go-live blocker)

Each NEEDS_REVIEW row in Setup & completeness now has two admin actions. Neither edits a posted entry.

- **a) Rebuild and post.**
  - Builds the source again from the rows as they are now, using the same adapter as capture (`buildTargetPosition`, extracted unchanged from `flushChanges`).
  - Stores the result as a new event that starts from the position before the reviewed event, then posts it. Posting reverses the source's last posted entry and posts the new position, as for every correction.
  - Refused with a message, and nothing saved, when:
    - the source still has diagnostics or has no adapter;
    - a later event exists for the same source;
    - the event is not an unresolved review event.
- **b) Accept as no ledger effect.**
  - Needs a reason (1–500 characters).
  - Allowed directly when the event's position did not change. When it did, the admin must tick "This event changes the ledger position; nothing will be posted for it", and the server refuses without `confirmed: true`.
  - Nothing is posted.
- **Record.** Who, when and why go to the new additive table `accounting_event_resolutions`, created by migration `20261211100000_accounting_event_resolutions`.
  - It has a unique `eventId`, an action check (REBUILT or ACCEPTED_NO_EFFECT), and a check that an acceptance has a non-blank reason.
  - The reviewed event itself is not changed.
- **Effect elsewhere.**
  - A resolved event shows as **Resolved / تمت المعالجة**, with its resolution in the Notes column.
  - It no longer counts in completeness, the opening's EVENTS_NEED_REVIEW blocker or month close.
  - Routes: `POST /accounting/events/:id/rebuild` and `POST /accounting/events/:id/accept`. Both are admin-only; EMPLOYEE and ACCOUNTANT get 403.
- **DB tests** in `review-resolution-db.integration.test.ts` (3):
  - **Accept.** February will not close while the event waits. A blank reason is refused. Acceptance posts nothing: the journal-line hash and entry count are unchanged. The row shows RESOLVED with the reason and user, the preview blocker clears, a second answer is refused, and February closes.
  - **Rebuild.** The receivable goes from 60 to 90 with a reversal plus a new entry. Every journal line that existed before is byte-for-byte unchanged. Accepting needed confirmation because the position changed. A second rebuild is refused. January and February then close.
  - **Unbuildable source.** A stock value written without a cost source is refused, and no event or resolution is saved.

### 3. Polish

- **Trial balance.** The opening entry (kind OPENING) is always in the Opening column, also when the period starts on the books' first day. The DB test checks that period debits exclude it. P&L and the balance sheet are unchanged.
- **Source names.** The journal, ledger, statements and completeness show bilingual source names instead of codes. For example, "Customer debt / دين زبون" replaces DEBT, and "Treasury voucher / سند خزينة" replaces TREASURY_VOUCHER.
  - Stored memos such as "DEBT / حركة محاسبية" are shown with the name. Posted entries themselves are not rewritten.
  - An unknown code still shows as it is.
- **Print title.** Each report title prints once. The print stamp now carries only the period and the print time, under the section's own title.
- **Landing.** Until the opening entry is posted, the accounting page opens on Setup & completeness. Afterwards it opens on Reconciliation.

### 4. Investigation: the delivered API sale that moved no stock

This is not a fault, and not Phase 4's. Marking a sale delivered never moves stock, in the API or in the desktop UI.

- Stock leaves through a separate, explicit step: "Deduct stock" in the order's Inventory panel (`POST /sales-orders/:id/deduct-stock`). The dashboard counts "Orders awaiting stock deduction".
- That step writes a `SALE_FULFILLMENT` stock movement. The inventory adapter posts it to COGS against stock, which `inventory-sources-db.integration.test.ts` covers.
- My click-through API calls marked the sale delivered but never called deduct-stock, so neither stock nor COGS moved. The UI path is fine.

### Gate

Run after all commits, with no click servers running, on a new temporary Docker `postgres:16` at 127.0.0.1:55432 (tmpfs; removed afterwards).

- **`npm run test:ci`: 575 files and 4,833 tests passed, with 0 skipped files and 0 skipped tests**, in 748 s.
- Two earlier runs did not pass, and both are fixed:
  1. **The relay database was not migrated** in the new container: 1 suite failed with "relay_devices does not exist". Fixed by running `npm run relay:migrate:deploy`.
  2. **A slow run (5,207 s) failed 4 tests:**
     - Three were 5–10 s timeouts on the busy machine.
     - One was a wrong assertion in my new trial-balance check: it compared the netted Opening column with gross opening debits, and the shared CI database holds other suites' entries.
     - Commit `dfd22125` fixes the assertion and gives the capture-path DB tests 30 s.
- `npm run lint`: 0 errors, 234 warnings (unchanged).
- `npm run typecheck` and `npm run typecheck:electron`: exit 0.
- `npm run build`: exit 0.
- `npm run audit:migration-drift`: 0 allowlisted rows, no unknown drift.
- SQL safety scanner: all six Phase 4 migrations are SAFE. Statement counts are 718, 1, 2, 10, 2 and 3; the new `20261211100000_accounting_event_resolutions` has 3.
- Vitest rewrote 8 snapshot files to LF line endings, content identical; they were restored.
