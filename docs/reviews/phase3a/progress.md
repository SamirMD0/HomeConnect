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
