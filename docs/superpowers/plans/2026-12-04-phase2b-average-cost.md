# Phase 2B average cost implementation plan

**Goal:** Keep one USD inventory value per product, save stock costs on sales and returns, show losses and current receivables, and keep every cost field admin-only.

**Architecture:** Extend the existing Serializable stock writer. Inventory value is authoritative; six-decimal HALF_UP shares allocate deductions, and the final allocation takes the residual. Location-only changes carry zero value. A small cost-adjustment ledger records transit shortages without inventing physical stock movements. Reports sum saved total costs. Existing price/label rules continue to read `costPrice`.

**Tech stack:** Existing Prisma/PostgreSQL, Decimal, Express, React/Tailwind, React Native and Vitest; no new npm dependency.

**Spec:** User attachment `262b748a-7287-4251-9751-a9fa1a94a1ce/Pasted text.txt`, followed by the approved authoritative-value rules and the clarification that sequential $1,000/3 deductions are `333.333333, 333.333334, 333.333333`.

## Constraints and review focus

- Work only in `HomeConnect-phase2b` / `feature/phase-2b-average-cost`, based on `3ee87d9d`; own dependencies, no links, no worktree deletion.
- Development data only in local `homeconnect_test_phase2b`; authenticated URLs remain in memory. Final CI uses only the specified owned PostgreSQL 16 tmpfs container and workflow database setup.
- No existing migration/scanner edits, drops or replacement constraints. Nullable-column backfills use `WHERE <new column> IS NULL`. Old movement/fulfillment/return costs remain null.
- Never ask a current admin for a password. Keep fresh role/grant checks, branch isolation and explicit All stock write refusal.
- Preserve `costPrice`, labels, selling-price and VAT rules. USD cost conversion uses the purchase's own exchange rate, with six-decimal precision.
- Test rounding remainders, zero quantity/value, concurrent writers, partial returns/reversals after intervening purchases, legacy null costs and location-only transfers.
- Test raw HTTP/sync/export payloads for employee, accountant and demoted-admin cost leaks, including nested records, cached replies and errors.
- Reuse existing components, blue branding, light desktop, bilingual/RTL layout; cover loading, empty, error and no-access states. Capture made-up-data screenshots at desktop and narrow widths.
- Targeted tests only during implementation; run complete plain, CI, phone and four-typecheck gates at the end. No push, merge, release, phone update or live database.

## 1. Schema and backfill

Files: `backend/prisma/schema.prisma`, new `20261207090000_average_cost/migration.sql`, `backend/prisma/average-cost-migration-db.integration.test.ts`, `backend/src/test/phase2b-database.ts`.

- [x] Observe the missing migration/scanner test fail, then add product value/quantity/average/basis/backfill fields; nullable movement, fulfillment and return cost snapshots; damaged-return recovery fields; and a restrictive append-only cost-adjustment table.
- [x] Backfill USD, LBP at latest prior rate, no-cost, unassigned and in-transit products. Fail atomically when a needed rate is missing. Preserve old history and all existing constraints.
- [x] Verify real migration behavior and unchanged scanner, generate client, typecheck and commit.

## 2. Central valuation and writers

Files: new `inventory/inventory-cost.ts` and tests; `inventory/branch-stock.service.ts`; inventory/product/import writers; receiving/purchase services; transfer service; new cost DB integration tests.

Interface: valuation inputs distinguish `AVERAGE`, `PURCHASE`, `SAVED` and `LOCATION`; `costUsd` is total signed value, `unitCostUsd` a rounded presentation ratio, and snapshots carry a basis. Product CAS includes old quantity and value.

- [x] Test per-sale remaining-value shares, fridge sequence, terminal residual, saved additions/removals, negative-value/quantity refusal and no price/label changes before implementation.
- [x] Extend every writer. Purchase receipts pass ex-VAT USD price; unpriced arrivals/gains use current value share. Placement and transit send/receive/cancel change no valued units/value; shorts write `TRANSFER_LOSS` adjustments.
- [x] Confirm the strict purchase API cannot link an already-posted receiving; preserve that boundary with a behavioral test rather than adding that workflow.
- [x] Verify simultaneous sales and movement/value reconciliation; typecheck and commit.

## 3. Saved sale costs, returns and reversal

Files: `sales-order-inventory.service.ts` and repository; sales return/reversal services and repositories; cost integration tests.

- [x] Test fulfillment total snapshots, three partial returns summing to the original cost, returns after average changes, reversal of partial returns, legacy estimated fallbacks, full restore/cancel and saved receiving void.
- [x] Allocate returns from original saved total cost and quantity; final active return gets the unallocated residual. Reversal removes exactly its return item's saved total. Preserve existing stock, cash, VAT and receivable assertions.
- [x] Verify and commit.

## 4. Damaged-return loss and recovery

Files: sales return services/routes/validators and return details UI/API as needed, access registry, tests.

- [x] Test damaged/quarantined returns record saved loss without stock/value changes; current admin recovery needs a reason, restores saved value and clears loss once; repeat/concurrent recovery cannot duplicate stock.
- [x] Implement the audited transaction and existing-component bilingual action, preserving staff password policy for original returns.
- [x] Verify access, no cost response to staff and recovery/reversal interactions; commit.

## 5. Reports and Owed now

Files: `reports/rows/erp-reports.ts`, report repositories/services; monthly review/analysis services; shared report types and desktop report columns/copy.

- [x] Test historical profit unchanged by new purchases, saved-cost/estimated/mixed rows and summary counts/values, losses separate from COGS, LBP valuation, unassigned/transit value, and missing cost.
- [x] Test current linked debt/plan balance after payment, return relief and credit; paid/owed-at-sale snapshots remain unchanged and unlinked owed-now is zero.
- [x] Sum total cost snapshots, with USD/period/scope/basis metadata. Retain all existing selling-price and VAT math.
- [x] Verify and commit.

## 6. Visibility and sync

Files: `service-policy.ts` and its consumers; product/inventory/sales/return serializers; shared phone stock projection; PC worker capability negotiation, relay delivery and tests.

- [x] Observe real HTTP, export, replay and sync tests reject leaks for employee, accountant and demoted admin, including nested product/movement/fulfillment/return records.
- [x] Admins receive cost data only through a relay declaring cost support; older relays retain the old safe shape. Add no phone cost UI.
- [x] Verify old/new compatibility and commit.

## 7. Invariants

Files: ledger-invariants service, response types and existing admin screen; tests.

- [x] Test movement costs plus backfill/adjustments equal product value; average equals rounded value/quantity (null at zero); no orphan value; required new snapshots; missing-cost stock list. Plant each failure and verify it is caught.
- [x] Render admin-only bilingual results with existing loading/error/empty/access states; verify and commit.

## 8. Screens

Files: existing product details and scoped report/inventory valuation components, locale strings, UI tests.

- [x] Show average USD cost, basis, value and unchanged last purchase price with the label note only to admins; apply report labels/columns and loss presentation.
- [x] Use better-accessibility/layout/writing/typography/colors/ui skills with existing tokens. Verify English/Arabic, RTL, keyboard, normal/narrow windows and states; save the three requested screenshots using made-up data.
- [x] Typecheck and commit.

## 9. Final gate and report

- [x] Plain `npm test` without database URLs: zero failures.
- [x] Full `test:ci` in the specified owned container: zero failures/skips. Check any suspected older failure on `3ee87d9d`; remove only the owned container and verify absent, including on failure.
- [x] Full phone suite and four type checks; record exact totals and every writer's valuation/test mapping, migrations, decisions and fridge example.
- [x] Record final evidence, limits and skills/download sources. The final session message records the post-commit local AST-only Graphify refresh and clean-worktree check.

Execution is native in this session; Claude reviews afterwards as requested. The owner's explicit continue instruction supplies execution authorization.

## 10. Catch up with 2.6.0 and repeat the final gate (2026-12-07)

Spec: owner's Phase 2B catch-up instruction; native execution remains authorized.

- [x] Merge `refs/heads/develop` at `6b66d382` without rebasing. Preserve collections and dd/mm/yyyy dates together with cost columns, phone cost suppression, bilingual labels and invariant checks. Combine additive schema relations and report-service imports too.
- [x] Rename only the three unreleased average-cost migrations to `20261207090000`, `20261207090100` and `20261207090200`; preserve SQL bytes/order and update every reference. Verify the scanner against all three names.
- [x] Run plain `npm test` without database URLs, then the complete CI gate in the owned `hc-phase2b-ci` PostgreSQL 16 tmpfs container on loopback 55432/55433. Keep random credentials in memory, follow CI setup order, assert zero skipped tests and remove only that container even on failure.
- [x] Run phone tests and frontend/backend/relay/phone typechecks. Update the local structural graph, record exact totals and conflict decisions, commit on the feature branch and verify a clean worktree.

Hard limits above remain in force except that the owner explicitly authorizes merging develop into this feature branch. No push, merge into develop, release, phone update or live database access.
