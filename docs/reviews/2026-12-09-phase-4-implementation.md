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

Steps 3–11 remain pending. Final full-suite totals, final gate evidence and the complete commit list will be recorded here as work proceeds.
