# Phase 2B verification record

Base: `develop` at `3ee87d9d`. Worktree: `HomeConnect-phase2b`, branch `feature/phase-2b-average-cost`.

The owner's approved rule makes inventory value authoritative. All shares round HALF_UP to six decimals. Three successive one-unit deductions from value 1,000 and quantity 3 cost `333.333333`, `333.333334`, `333.333333`; the owner explicitly selected this formula over the earlier example's ordering. Average is the rounded value/quantity ratio and is null at zero quantity. Reports sum saved total costs, never rounded unit ratios times quantities.

## 1. Schema and backfill

- New migration: `20261204010000_average_cost` (transactional; old migrations and SQL scanner unchanged).
- New scanner test first failed because the migration did not exist. The real database tests then verified USD, LBP, missing cost, unassigned, in-transit and zero-quantity products, including nonterminating FX conversion. Old movement, fulfillment and return-item costs remain null, and old quantities/prices remain unchanged.
- Missing prior LBP rate raises a clear exception; the transaction leaves no partial new columns.
- A scanner failure on two complex expressions was corrected by using scanner-compatible, NULL-guarded SQL expressions; no scanner or allowlist change.
- Command: `node node_modules/.cache/home-connect/phase2b-dev.mjs node_modules/vitest/vitest.mjs run backend/prisma/average-cost-migration-db.integration.test.ts --no-file-parallelism` — 3 passed, 0 failed, 0 skipped.
- Prisma generate and backend no-emit typecheck exited 0. All 97 migrations deployed successfully to the newly created, owned local `homeconnect_test_phase2b`.
- Root and phone dependencies installed independently from existing lockfiles/cache with `npm.cmd ci --ignore-scripts --offline`; no lockfile changes or new package.

The later authoritative-average rule also applies to MISSING stock: positive valued quantity with zero value has average `0.000000` and basis MISSING; zero quantity has a null average. Missing cost remains explicitly flagged.

The strict purchase API accepts no existing receiving ID/item ID. Phase 2B will test that boundary rather than add a late-invoice linking workflow.
