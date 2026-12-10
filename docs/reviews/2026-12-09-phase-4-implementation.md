# Phase 4 accounting implementation evidence

Status: implementation in progress. The owner approved continuing Steps 2–11 in `2026-12-09-phase-4-owner-review.md`; that review supersedes the indicated Step 1 proposals. This is not a final completion claim.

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

Steps 5–11 remain pending. Final full-suite totals, final gate evidence and the complete commit list will be recorded here as work proceeds.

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
