# Phase 2B verification record

Base: `develop` at `3ee87d9d`. Worktree: `HomeConnect-phase2b`, branch `feature/phase-2b-average-cost`.

The owner's approved rule makes inventory value authoritative. All shares round HALF_UP to six decimals. Three successive one-unit deductions from value 1,000 and quantity 3 cost `333.333333`, `333.333334`, `333.333333`; the owner explicitly selected this formula over the earlier example's ordering. Average is the rounded value/quantity ratio and is null at zero quantity. Reports sum saved total costs, never rounded unit ratios times quantities.

## 1. Schema and backfill

- New migration: `20261207090000_average_cost` (transactional; old migrations and SQL scanner unchanged).
- New scanner test first failed because the migration did not exist. The real database tests then verified USD, LBP, missing cost, unassigned, in-transit and zero-quantity products, including nonterminating FX conversion. Old movement, fulfillment and return-item costs remain null, and old quantities/prices remain unchanged.
- Missing prior LBP rate raises a clear exception; the transaction leaves no partial new columns.
- A scanner failure on two complex expressions was corrected by using scanner-compatible, NULL-guarded SQL expressions; no scanner or allowlist change.
- Command: `node node_modules/.cache/home-connect/phase2b-dev.mjs node_modules/vitest/vitest.mjs run backend/prisma/average-cost-migration-db.integration.test.ts --no-file-parallelism` — 3 passed, 0 failed, 0 skipped.
- Prisma generate and backend no-emit typecheck exited 0. All 97 migrations deployed successfully to the newly created, owned local `homeconnect_test_phase2b`.
- Root and phone dependencies installed independently from existing lockfiles/cache with `npm.cmd ci --ignore-scripts --offline`; no lockfile changes or new package.

The later authoritative-average rule also applies to MISSING stock: positive valued quantity with zero value has average `0.000000` and basis MISSING; zero quantity has a null average. Missing cost remains explicitly flagged.

The strict purchase API accepts no existing receiving ID/item ID. Phase 2B will test that boundary rather than add a late-invoice linking workflow.

## 2. Central inventory costing

- Local Decimal context uses precision 50 and HALF_UP; product value is authoritative. Central product compare-and-set updates quantity, value, average and basis together inside the existing Serializable transaction.
- Purchases use their own ex-VAT price and FX; standalone receiving and manual/count/opening changes use the value ratio. Location transfers and placement change no value; transfer shortages write a separate signed TRANSFER_LOSS inventory entry.
- Receiving voids use their original movement total. Sale/return snapshot wiring follows in step 3.
- Real database tests cover the fridge, approved three-sale ordering, last-unit dust, concurrent cross-branch sales, transfer send/receive/short/cancel and idempotence, exact saved costs, refusal of negative/orphan value, LBP own-rate conversion, and strict refusal of an earlier-receiving link.
- Targeted seven-file run: 108 passed, 0 failed, 0 skipped. Backend no-emit typecheck exited 0.
- One mock assertion compared Decimal constructors instead of money. It now compares the exact `630.000000` value while retaining all argument and transaction assertions.

## 3. Saved sale costs and returns

- Fulfillments save the deduction's positive total, display unit cost and basis. Manual restoration and cancellation use the complete saved total.
- Partial returns allocate from the original fulfillment total; the final net units consume the exact remaining cost. Negative reversal items offset both prior quantity and cost. Later purchases do not change these snapshots.
- Legacy null-cost fulfillments/returns use the current value share and save ESTIMATED snapshots on the newly posted item and movement.
- New real-service tests first failed for missing snapshots and restoration at the later average. After implementation: seven database cases passed, including three returns totaling exactly 1,000, a reversal followed by full return, cancellation and receiving voids.
- Targeted four-file verification: 69 passed, 0 failed, 0 skipped. Backend typecheck exited 0. The stock unit-test fixture now returns the real movement's mandatory cost shape; production has no compatibility fallback for missing new movement cost.

## 4. Damaged-return loss and recovery

- Damaged and quarantined return items record their saved total as loss without entering stock. Unrecovered reversal negates that loss without a physical movement.
- The new return-to-stock endpoint requires a current admin, selected original order branch and reason; it restores the saved cost, clears the recorded loss and saves actor, reason, date and unique movement. No password prompt is introduced.
- Serializable retry plus item compare-and-set permits exactly one recovery, including simultaneous requests. Reversing recovered goods removes them at their saved cost; a reversed return cannot recover.
- Real HTTP tests first observed missing loss/endpoint. Targeted verification: 27 passed across the saved-cost database and sale inventory service files, 0 failed/skipped. Backend typecheck exited 0.

## 5. Reports and current debt

- Profit sums saved fulfillment totals minus signed saved return totals and cost adjustments, with explicit ACTUAL/ESTIMATED/MIXED flags, estimated-line counts/value and missing-cost products. Six-place totals are summed before cents are displayed. Review and analysis use that same calculation.
- Losses are separate: damage, count loss, unassigned write-off, damaged/quarantined returns and transfer shortages. Recovery credits use the recovery date, preserving earlier months rather than silently restating their loss. The item itself still shows its current outstanding loss as required.
- USD valuation includes LBP-priced products, unassigned stock and in-transit value separately; location values use shares of authoritative product value. Missing cost is disclosed. Potential retail profit is unknown when retail price or cost is missing.
- Owed now reads linked debts/installments after non-voided allocations, signed return relief and existing credit-application rows; unlinked sales are zero. Paid/Owed at sale snapshots remain unchanged. There is no credit-application API in the current code, so its existing ledger model is seeded for the report test; no new application workflow is added.
- Follow-up migration `20261207090100_average_cost_adjustment_basis` preserves the basis when a transfer loss is posted, so a later purchase cannot relabel it. Existing migrations are unchanged; new column backfill is NULL-guarded. Both new migrations pass the unchanged scanner. All 98 migrations deployed only to the owned local Phase 2B database.
- New tests first observed missing COGS/estimated flags, excluded LBP valuation, absent current debt and export fields. Targeted eight-file verification: 88 passed, 0 failed, 0 skipped. Includes real debt/plan payments, voided payments, return relief and credit applications. Backend typecheck exited 0.

## 6. Cost visibility and sync

- A shared recursive read policy removes cost/value/profit fields for every non-admin PC JSON response, nested records and relay records/action results. Dates/Decimal objects retain their normal serialization. Existing admin-only report/CSV routes remain guarded.
- Admin-token requests recheck the current role rather than trusting the 30-second session cache. Tests first reproduced a warm-cache demotion leak, then verified immediate cost removal. Employee/accountant cache behavior is unchanged.
- Admin products/inventory and fulfillment records include the canonical snapshots. The system sync source carries them, but per-device projections remove all costs for non-admin roles, including legacy product shapes and cached results from a former admin.
- New relays declare `inventoryCostUsd: true`. The transport strips costs from all payloads until that exact affirmative response. Gaining or losing support replaces the snapshot once. Migration `20261207090200_average_cost_sync_capability` adds the NULL-guarded default-false state; old migrations remain unchanged. All 99 migrations applied only to the owned local database; all three new files pass the scanner.
- Targeted eleven-file unit run: 205 passed, 0 failed/skipped. Combined migration/core/saved-cost database run: 32 passed, 0 failed/skipped, including real HTTP employee/accountant/demoted-admin access, exports and sync denial. Backend and relay typechecks exited 0.
- Some combined local database runs timed out while the saved-cost file passed alone. The new database fixtures now share and close the service Prisma client instead of leaving a second service pool open. The combined 32-case run then passed without changing assertions or increasing timeouts. No temporary timing instrumentation remains.

## 7. Inventory value checks and admin screen

- Added read-only checks for starting value plus movement/adjustment totals; the exact rounded value/quantity average; value without units; valued units versus on-hand plus transit; required new fulfillment/return snapshots; and missing-cost stock as an exception list.
- Database tests accept good data and catch planted one-micro-dollar drift, bad/null averages, orphan value, quantity drift and missing new snapshots, while exempting old null-cost history. The fridge, three-sale final unit and each successive return also pass the checks.
- The existing admin integrity panel has bilingual labels/fields, six-place diagnostic values in bidi isolation, explicit loading/empty/error/no-access states and visible keyboard focus. It hides old results while checking and hides all results from non-admins.
- Targeted database run: 35 passed across three files, 0 failed/skipped. Focused UI, route and composition run: 21 passed across three files. Backend no-emit check exited 0. Full frontend TypeScript project diagnostics passed using the same parsed configuration/program options; the standard frontend CLI check is still required at the final gate.
- Compiler progress tracing confirmed slow source loading rather than a type error. Temporary diagnostics remain only in ignored local cache and contain no credentials. The focused database fixtures avoid rerunning unrelated whole-ledger reports; a separate composition test verifies the full report retains the cost checks.


## 8. Desktop screens and phone cost suppression

- Admin product details show the shared average, canonical inventory value, basis, valued units, unchanged last purchase price and label-price note. HALF_UP display rounding uses decimal digits/integer cents, with boundary tests.
- Profit, valuation, review and analysis render saved/estimated basis and separate loss figures. Product rows have basis badges; valuation lists missing costs and transit value separately. Customer reports and phone debt columns distinguish Paid/Owed at sale from Owed now. New figures have English/Arabic labels, bidi-isolated numbers and contained keyboard-scrollable tables.
- Damaged-return recovery is outside the customer print document, requires the selected original branch and a reason, and has loading/error/validation states. Recovered/reversed lines cannot offer another action. Existing modal focus trap/restoration and Escape behavior were verified with a browser.
- Existing phone cost reports, valuation tile, product/price-check cost displays and purchase-picker last-cost prefill were removed to honor the explicit no-phone-cost-screen rule. Report menus/search/deep links, charts and PDF columns suppress cost views; useful debt/payment/reorder figures remain. Admin sync capability and raw-data access rules are unchanged. Phone Pressable imports remain the established src/ui/Pressable.
- A new integrity return link was corrected to the actual /sales-returns/:returnId route after a failing regression assertion. Diagnostic timestamps now occupy their own line at narrow widths.
- Targeted desktop verification: 146 passed across six files, 0 failed/skipped. Targeted phone report verification: 27 passed across three files. Standard frontend and phone no-emit typechecks exited 0.
- Actual-app screenshots use only intercepted, made-up API responses, Vite on 127.0.0.1:5175 and installed Edge; no backend was started. Product/profit/valuation checked at 1440, 900 and 640px, including RTL, with no browser errors or page overflow. Scoped integrity/recovery browser checks additionally cover 320px, initial/loading/empty/error/no-access, six-place diagnostic values, cached-role hiding, blank reason validation, exact request body, keyboard focus trap/restoration, Escape and print exclusion. Captures are in screenshots/. The temporary frontend harness and owned preview server were removed/stopped.
- Used existing planning, test-first, debugging, verification and better-interface/layout/ui/writing/accessibility/typography/colors skills. No skill download or npm package added.


## 9. Final gate (in progress)

- First plain run found the branch's new cost-policy import violated the relay's dependency-free boundary, plus a worker-start timeout. The policy implementation now lives in the already-permitted pure stock projection; the public cost-policy module re-exports it, and the relay imports only that pure module. The original isolation assertion is unchanged. Isolation plus the timed-out supplier UI file passed together: 10 tests.
- Second plain `npm test`, with DATABASE_URL and RELAY_DATABASE_URL absent: 467 test files passed, 48 skipped (515 total); 3,823 tests passed, 0 failed, 599 skipped (4,422 total); no unhandled errors; exit 0. Full phone suite before the pure relocation: 73 files / 536 passed, 0 failed/skipped. CI and final phone/typecheck confirmation follow.

- Workflow typechecks (frontend, backend, relay) passed. Full phone rerun after the pure projection relocation: 73 files, 536 passed, 0 failed/skipped; phone typecheck exit 0.
- Workflow lint has one error at unchanged InventoryProductDrawer.tsx:10 (react-hooks/refs), reproduced by linting that exact file from 3ee87d9d with the unchanged rules. It remains outside scope; no rule was disabled. The CI runner permits only that exact proven baseline error, rejecting any new/different error.
- First complete test:ci: 515 files; 4,413 passed, 9 failed, 0 skipped. Its owned container was removed and absence confirmed. All failures were traced to this phase: five direct stock fixtures lacked valued quantities; the shared legacy return fixture lacked migrated quantity/date state; sync expected the pre-cost admin feed shape; and an old valuation test treated last-price edits as revaluation. Fixtures now initialize canonical state and date null-cost fulfillments as old history; sync asserts exact new admin fields and staff omission; valuation uses a known-price receipt and proves changing costPrice to 99 does not change its $2 average. Production stock/value guards and old assertions remain intact. A fresh owned container runs those six affected files before the full retry.

- Focused six-file database retry passed: 90 tests, 0 failed/skipped. The full test:ci retry follows in the same owned container.

- Final complete test:ci retry: 515 files and 4,422 tests passed, 0 failed, 0 skipped; assert-zero-skips passed; exit 0. The owned hc-phase2b-ci was removed and confirmed absent. No other container, image, volume or database was changed.
