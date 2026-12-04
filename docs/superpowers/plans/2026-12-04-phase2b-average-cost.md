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

Files: `backend/prisma/schema.prisma`, new `20261204010000_average_cost/migration.sql`, `backend/prisma/average-cost-migration-db.integration.test.ts`, `backend/src/test/phase2b-database.ts`.

- [ ] Observe the missing migration/scanner test fail, then add product value/quantity/average/basis/backfill fields; nullable movement, fulfillment and return cost snapshots; damaged-return recovery fields; and a restrictive append-only cost-adjustment table.
- [ ] Backfill USD, LBP at latest prior rate, no-cost, unassigned and in-transit products. Fail atomically when a needed rate is missing. Preserve old history and all existing constraints.
- [ ] Verify real migration behavior and unchanged scanner, generate client, typecheck and commit.

## 2. Central valuation and writers

Files: new `inventory/inventory-cost.ts` and tests; `inventory/branch-stock.service.ts`; inventory/product/import writers; receiving/purchase services; transfer service; new cost DB integration tests.

Interface: valuation inputs distinguish `AVERAGE`, `PURCHASE`, `SAVED` and `LOCATION`; `costUsd` is total signed value, `unitCostUsd` a rounded presentation ratio, and snapshots carry a basis. Product CAS includes old quantity and value.

- [ ] Test per-sale remaining-value shares, fridge sequence, terminal residual, saved additions/removals, negative-value/quantity refusal and no price/label changes before implementation.
- [ ] Extend every writer. Purchase receipts pass ex-VAT USD price; unpriced arrivals/gains use current value share. Placement and transit send/receive/cancel change no valued units/value; shorts write `TRANSFER_LOSS` adjustments.
- [ ] Confirm the strict purchase API cannot link an already-posted receiving; preserve that boundary with a behavioral test rather than adding that workflow.
- [ ] Verify simultaneous sales and movement/value reconciliation; typecheck and commit.

## 3. Saved sale costs, returns and reversal

Files: `sales-order-inventory.service.ts` and repository; sales return/reversal services and repositories; cost integration tests.

- [ ] Test fulfillment total snapshots, three partial returns summing to the original cost, returns after average changes, reversal of partial returns, legacy estimated fallbacks, full restore/cancel and saved receiving void.
- [ ] Allocate returns from original saved total cost and quantity; final active return gets the unallocated residual. Reversal removes exactly its return item's saved total. Preserve existing stock, cash, VAT and receivable assertions.
- [ ] Verify and commit.

## 4. Damaged-return loss and recovery

Files: sales return services/routes/validators and return details UI/API as needed, access registry, tests.

- [ ] Test damaged/quarantined returns record saved loss without stock/value changes; current admin recovery needs a reason, restores saved value and clears loss once; repeat/concurrent recovery cannot duplicate stock.
- [ ] Implement the audited transaction and existing-component bilingual action, preserving staff password policy for original returns.
- [ ] Verify access, no cost response to staff and recovery/reversal interactions; commit.

## 5. Reports and Owed now

Files: `reports/rows/erp-reports.ts`, report repositories/services; monthly review/analysis services; shared report types and desktop report columns/copy.

- [ ] Test historical profit unchanged by new purchases, saved-cost/estimated/mixed rows and summary counts/values, losses separate from COGS, LBP valuation, unassigned/transit value, and missing cost.
- [ ] Test current linked debt/plan balance after payment, return relief and credit; paid/owed-at-sale snapshots remain unchanged and unlinked owed-now is zero.
- [ ] Sum total cost snapshots, with USD/period/scope/basis metadata. Retain all existing selling-price and VAT math.
- [ ] Verify and commit.

## 6. Visibility and sync

Files: `service-policy.ts` and its consumers; product/inventory/sales/return serializers; shared phone stock projection; PC worker capability negotiation, relay delivery and tests.

- [ ] Observe real HTTP, export, replay and sync tests reject leaks for employee, accountant and demoted admin, including nested product/movement/fulfillment/return records.
- [ ] Admins receive cost data only through a relay declaring cost support; older relays retain the old safe shape. Add no phone cost UI.
- [ ] Verify old/new compatibility and commit.

## 7. Invariants

Files: ledger-invariants service, response types and existing admin screen; tests.

- [ ] Test movement costs plus backfill/adjustments equal product value; average equals rounded value/quantity (null at zero); no orphan value; required new snapshots; missing-cost stock list. Plant each failure and verify it is caught.
- [ ] Render admin-only bilingual results with existing loading/error/empty/access states; verify and commit.

## 8. Screens

Files: existing product details and scoped report/inventory valuation components, locale strings, UI tests.

- [ ] Show average USD cost, basis, value and unchanged last purchase price with the label note only to admins; apply report labels/columns and loss presentation.
- [ ] Use better-accessibility/layout/writing/typography/colors/ui skills with existing tokens. Verify English/Arabic, RTL, keyboard, normal/narrow windows and states; save the three requested screenshots using made-up data.
- [ ] Typecheck and commit.

## 9. Final gate and report

- [ ] Plain `npm test` without database URLs: zero failures.
- [ ] Full `test:ci` in the specified owned container: zero failures/skips. Check any suspected older failure on `3ee87d9d`; remove only the owned container and verify absent, including on failure.
- [ ] Full phone suite and four type checks; record exact totals and every writer's valuation/test mapping, migrations, decisions and fridge example.
- [ ] Commit the final evidence, run local AST-only `graphify update .`, verify clean worktree, and report limits and skills/download sources.

Execution is native in this session; Claude reviews afterwards as requested. The owner's explicit continue instruction supplies execution authorization.
