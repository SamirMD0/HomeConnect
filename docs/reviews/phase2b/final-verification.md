# Phase 2B review handoff

This records the original feature-parent gate. The subsequent 2.6.0 merge and repeated final gate are recorded in [catchup-2.6.0.md](catchup-2.6.0.md). Migration names below use their final unreleased names; earlier development deployments used the original December 4 timestamps.

Status: requested test gate passed; one separately reproduced baseline lint error remains unchanged.

Worktree: `D:\User\Documents\HomeConnect-phase2b`, branch `feature/phase-2b-average-cost`, base `3ee87d9d`.

## Commits

| Step | Commit | Change |
| --- | --- | --- |
| 1 | `f2d5c6ed` | Schema, guarded backfill and migration tests |
| 2 | `be23ea7b` | Authoritative value, central stock transaction and writers |
| 3 | `309491f1` | Saved fulfillment/return totals and reversal allocations |
| 4 | `595871a1` | Damaged-return loss and one-time audited recovery |
| 5 | `50d6094e` | Saved-cost reports, losses, USD valuation and current debt |
| 6 | `53d93e76` | Current-role HTTP hiding and relay capability/projections |
| 7 | `828823a8` | Read-only value checks and admin integrity screen |
| 8 | `5ece8007` | Desktop cost/debt screens, recovery controls and phone cost suppression |
| 9 | Final handoff commit (HEAD) | Final gate, compatibility fixtures and evidence |

## Migrations

- `20261207090000_average_cost`
- `20261207090100_average_cost_adjustment_basis`
- `20261207090200_average_cost_sync_capability`

Existing migrations and `sql-safety-scanner.ts` are unchanged. All three new migrations are scanned by the new migration test. Old movement, fulfillment and return snapshots stay null. Development migrations ran only against the newly created local `homeconnect_test_phase2b`.

## Full verification

| Gate | Result |
| --- | --- |
| Plain `npm test`, database URLs absent | 515 files: 467 passed / 48 skipped; 3,823 tests passed, 0 failed, 599 skipped; exit 0 |
| `npm run test:ci`, owned PostgreSQL 16 tmpfs container | 515 files, 4,422 tests passed, 0 failed/skipped; zero-skip assertion passed; exit 0 |
| Phone `npm test` | 73 files, 536 passed, 0 failed/skipped |
| Frontend typecheck | Passed in the final workflow, exit 0 |
| Backend typecheck | Passed in the final workflow, exit 0 |
| Relay typecheck | Passed in the final workflow, exit 0 |
| Phone typecheck | Passed after the final shared-policy relocation, exit 0 |
| Workflow lint | 1 existing error: `InventoryProductDrawer.tsx:10`, `react-hooks/refs`. Reproduced by linting the exact `3ee87d9d` file with unchanged rules. File and rules have no branch diff; left unchanged. |
| Container removal | hc-phase2b-ci removed and confirmed absent after every round |

Focused implementation evidence is recorded in [progress.md](progress.md). All requested test totals above are from completed runs. Lint is reported separately and is not claimed to pass.

## Stock writers and valuation

All writers use `BranchStockService.change` in the caller's Serializable transaction. The product compare-and-set includes old physical quantity, valued quantity and inventory value. Outgoing costs use the authoritative total's share, with the full final residual. `inventory-cost.test.ts` checks invalid quantities, negative/orphan value, boundary precision and saved-cost over-allocation; `inventory-cost-db.integration.test.ts` checks transactional rejection and concurrent shares.

| Writer | Brief rule and valuation | Coverage |
| --- | --- | --- |
| Known-price supplier purchase, existing product | (a) Full ex-VAT line total at the purchase's own FX, `PURCHASE` | `inventory-cost-db.integration.test.ts`: real LBP purchase; `saved-cost-db.integration.test.ts`: later purchase cannot alter saved COGS |
| Quick-add product on supplier purchase | (a) Same priced receiving path | `branch-stock-writers-db.integration.test.ts`: quick-add purchase receives only into its document branch; purchase conversion unit/DB cases |
| Standalone supplier receiving | (b) Current value share; zero/MISSING when unavailable | `saved-cost-db.integration.test.ts`: incoming saved total and later void; `branch-stock-arrivals-db.integration.test.ts`: real receiving and branch opening |
| Later invoice for an earlier receiving | (c) Unsupported by the strict API; no new workflow | `inventory-cost-db.integration.test.ts`: real HTTP rejects an earlier-receiving link |
| Sale fulfillment, including concurrent sales | (d) Current share saved on movement and fulfillment | `saved-cost-db.integration.test.ts`: exact saved total; `inventory-cost-db.integration.test.ts`: fridge, three sales, concurrency; existing fulfillment suite |
| Manual removal | (d) `AVERAGE` share | `inventory-cost-db.integration.test.ts`: rounded shares and final residual; `branch-stock-db.integration.test.ts`: over-removal refusal |
| Damage/loss | (d) `AVERAGE` share, separate report loss | `branch-stock-db.integration.test.ts`: damage/count sequence; `erp-reports.test.ts` and saved-cost report/loss cases |
| Stock count decrease | (d) `AVERAGE` share, separate loss | `branch-stock-db.integration.test.ts`: exact count deltas; central cost unit and DB invariants |
| Unassigned write-off | (d) `AVERAGE` share, separate loss | `branch-stock-db.integration.test.ts`: place 1 + 12 and write off 1; cost and loss report cases |
| Manual sale restoration | (e) Full saved fulfillment total; legacy null estimated | `saved-cost-db.integration.test.ts`: full saved restoration after a later purchase; branch writer location cases |
| Sale cancellation | (e) Full saved fulfillment total | `saved-cost-db.integration.test.ts`: cancellation in caller transaction |
| Sellable return | (e) Original saved line cost; last net returned units consume residual | `saved-cost-db.integration.test.ts`: three one-unit returns, later-purchase/reversal sequence and legacy null fallback |
| Sellable-return reversal | (e) Exact saved return total | `saved-cost-db.integration.test.ts`: reversal after later purchase and legacy null history; original-location refusal tests |
| Supplier receiving void | (e) Exact original incoming movement total | `saved-cost-db.integration.test.ts`: void after average changes; old-null and branch shortfall cases |
| Damaged/quarantined return posting | Saved original cost becomes loss; no stock/value entry | `saved-cost-db.integration.test.ts`: both dispositions and unrecovered reversal |
| Admin recovery of damaged/quarantined goods | (e) Saved cost restored once; loss credit on recovery date | `saved-cost-db.integration.test.ts`: HTTP reason/current-admin checks, repeat/concurrent recovery and recovered reversal |
| Manual stock addition | (f) `AVERAGE`, or zero/MISSING | `inventory-cost.test.ts`: provisional and missing shares; inventory and branch stock sequences |
| General return-to-stock action | (f) `AVERAGE`; separate from a linked damaged-return recovery | `branch-stock-db.integration.test.ts`: employee return in the manual sequence; central cost tests |
| Count gain | (f) `AVERAGE`, or zero/MISSING | `branch-stock-db.integration.test.ts`: exact count deltas; central cost tests |
| Initial/later branch opening and batch counts | (f) `AVERAGE`, or zero/MISSING | `branch-stock-db.integration.test.ts`: zero/later/batch openings and overlapping batch; branch writer batch idempotence |
| Catalogue CSV import count reconciliation | (f) `AVERAGE`, or zero/MISSING | `branch-stock-writers-db.integration.test.ts`: import opening in selected branch and lost-reply repeat |
| Placement of unassigned units | (f) `LOCATION` on both legs; no value/valued-quantity change | `inventory-cost.test.ts`: location-only placement; branch placement/concurrency tests |
| Transfer send | (g) `LOCATION`; sent units remain valued in transit | `inventory-cost-db.integration.test.ts`: transit sequence; transfer DB suite |
| Transfer receive | (g) `LOCATION`; no product value change | Same transit sequence and receiving/opening tests |
| Transfer shortage | (g)/(d) Separate `TRANSFER_LOSS` entry at current share | `inventory-cost-db.integration.test.ts`: receipt shortage; separate loss report cases |
| Sent-transfer cancellation | (g) `LOCATION`; full value stays unchanged | `inventory-cost-db.integration.test.ts`: cancellation and repeated receipt; transfer DB suite |

Product stock settings do not write quantities or value; quantity changes use the inventory ledger.

The final-gate fixture updates retain all existing stock/debt assertions: direct seeds include valued quantities, null-cost fulfillments explicitly predate the phase, and the sync feed has exact new-field expectations plus staff omission checks. The valuation regression uses a real priced receipt and then edits only last purchase price to prove value is unchanged. All 90 tests in the six affected database files passed before the complete retry.

## Worked example

The real stock-transaction test starts with 10 fridges at $300: quantity 10, value $3,000. A purchase of 5 at $340 makes quantity 15, value $4,700 and displayed six-place average $313.333333.

Selling 3 saves **$940.000000** on the deduction, with unit display ratio $313.333333. Quantity becomes 12 and value exactly $3,760. Buying 8 at $290 adds $2,320: quantity 20, value $6,080 and average $304.000000. The earlier saved $940 cost and its period's profit do not change.

Per the owner's clarification, successive one-unit sales from quantity 3/value $1,000 cost `333.333333`, `333.333334`, `333.333333`. Three one-unit returns against one saved three-unit/$1,000 line cost `333.333333`, `333.333333`, `333.333334`. Both sequences consume exactly $1,000 and pass the exact average-ratio invariant.

## Screens and access evidence

Made-up data only; browser API requests were intercepted, with no backend running. No new package was installed. The owned Vite preview used only `127.0.0.1:5175` and has been stopped. The temporary frontend harness was removed.

- [Product costs, admin](screenshots/product-cost-admin.png)
- [Profit with estimated lines and separate losses](screenshots/profit-estimated-lines.png)
- [Inventory valuation, LBP and unassigned stock, transit and missing costs](screenshots/inventory-valuation.png)
- [Product cost, small RTL](screenshots/product-cost-admin-rtl-small.png)
- [Profit, small RTL](screenshots/profit-estimated-lines-rtl-small.png)
- [Valuation, small RTL](screenshots/inventory-valuation-rtl-small.png)
- [Integrity checks at 320px RTL](screenshots/integrity-rtl-320.png)
- [Recovery dialog at 320px RTL](screenshots/recovery-dialog-rtl-320.png)

Product/profit/valuation checked at 1440, 900 and 640px, including RTL. Integrity and recovery additionally checked at 320px. No page overflow or browser errors in the completed checks. Keyboard focus trap/restoration, Escape, required reason validation, exact recovery request body and print exclusion passed. Initial/loading/empty/error/no-access states and hiding cached cost figures from non-admins passed. A screen-reader walk with assistive software was not run; semantic roles, accessible names and announcements were checked in markup/browser assertions.

## Decisions and limits

- Inventory value is authoritative; the owner's later average-ratio rule also means positive zero-valued MISSING stock has average `0.000000`, and zero quantity has null average.
- A recovery credits the loss on its recovery date, preserving earlier months; the return item itself stores the reduced outstanding loss. This date treatment was not explicitly specified in the brief.
- The current purchase API cannot link an already-posted receiving; the strict rejection is tested. No late-invoice workflow was added.
- There is an existing credit-application ledger model, but no application API. Reports read its existing rows; tests seed that model without adding a credit workflow.
- `costPrice` and all label, selling-price, floor, VAT and treasury rules remain their existing sources. Phone purchase entry still accepts the supplier document's entered price, but no longer prefills it from the product's hidden last cost. Cost/profit analytics and product-cost displays are absent from every phone screen, including admin phones.

## Skills

Used existing `writing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `better-interface`, `better-layout`, `better-ui`, `better-writing`, `better-accessibility`, `better-typography` and `better-colors`. No skills downloaded; no download sources to list.

## Safety and cleanup

No live database, push, merge, release or phone update. Development data is confined to the owned local `homeconnect_test_phase2b`; existing databases/worktrees were not deleted. All owned CI containers were removed, including failed rounds; both databases inside them disappeared with their tmpfs container. No other container, image, volume or database was changed. The temporary frontend harness was removed and preview stopped. Automatic approval review rejected recursive removal of the ignored local test helpers/logs/APPDATA folders with "blocked by policy"; those ignored files remain, with no saved database password. The development database remains for review.

## Files by area

Paths are relative to the worktree.

### Phone screens and their checks

- `Mobile Scanner/src/lookup/screens/ProductDetailScreen.tsx`
- `Mobile Scanner/src/lookup/screens/ProductListScreen.tsx`
- `Mobile Scanner/src/lookup/screens/ReportDetailScreen.tsx`
- `Mobile Scanner/src/reports/report-detail-model.test.ts`
- `Mobile Scanner/src/reports/report-detail-model.ts`
- `Mobile Scanner/src/reports/reports-hub.test.ts`
- `Mobile Scanner/src/reports/reports-hub.ts`
- `Mobile Scanner/src/reports/reports-table.test.ts`
- `Mobile Scanner/src/screens/PurchaseLineEditor.tsx`
- `Mobile Scanner/src/stock/PriceCheckScreen.tsx`

### Schema and migration verification

- `backend/prisma/average-cost-migration-db.integration.test.ts`
- `backend/prisma/migrations/20261207090000_average_cost/migration.sql`
- `backend/prisma/migrations/20261207090100_average_cost_adjustment_basis/migration.sql`
- `backend/prisma/migrations/20261207090200_average_cost_sync_capability/migration.sql`
- `backend/prisma/schema.prisma`

### Central stock and receiving

- `backend/src/features/inventory/branch-stock-db.integration.test.ts`
- `backend/src/features/inventory/branch-stock-writers-db.integration.test.ts`

- `backend/src/features/inventory/branch-stock.service.ts`
- `backend/src/features/inventory/inventory-cost-db.integration.test.ts`
- `backend/src/features/inventory/inventory-cost.test.ts`
- `backend/src/features/inventory/inventory-cost.ts`
- `backend/src/features/inventory/inventory.repository.ts`
- `backend/src/features/inventory/inventory.service.ts`
- `backend/src/features/inventory/receiving/supplier-receivings.service.test.ts`
- `backend/src/features/inventory/receiving/supplier-receivings.service.ts`

### Read-only integrity checks

- `backend/src/features/maintenance/invariants/branch-stock-invariants-db.integration.test.ts`

- `backend/src/features/maintenance/invariants/inventory-cost-invariants-db.integration.test.ts`
- `backend/src/features/maintenance/invariants/inventory-cost-invariants.ts`
- `backend/src/features/maintenance/invariants/ledger-cost-composition.test.ts`
- `backend/src/features/maintenance/invariants/ledger-invariants.ts`

### Backend reports

- `backend/src/features/reports/analysis/analysis.service.test.ts`
- `backend/src/features/reports/analysis/analysis.service.ts`
- `backend/src/features/reports/analysis/analysis.types.ts`
- `backend/src/features/reports/monthly-review/monthly-review.service.test.ts`
- `backend/src/features/reports/monthly-review/monthly-review.service.ts`
- `backend/src/features/reports/monthly-review/monthly-review.types.ts`
- `backend/src/features/reports/rows/erp-reports.test.ts`
- `backend/src/features/reports/rows/erp-reports.ts`
- `backend/src/features/reports/rows/report-rows.service.ts`
- `backend/src/features/reports/shared/inventory-loss-report.ts`
- `backend/src/features/reports/shared/period-profit.ts`
- `backend/src/features/reports/shared/reports-envelope.ts`

### Sales, saved costs and returns

- `backend/src/features/sales/returns/damaged-return-recovery.service.ts`
- `backend/src/features/sales/returns/sales-return-reversals.service.ts`
- `backend/src/features/sales/returns/sales-returns.repository.ts`
- `backend/src/features/sales/returns/sales-returns.routes.ts`
- `backend/src/features/sales/returns/sales-returns.service.ts`
- `backend/src/features/sales/returns/saved-cost-db.integration.test.ts`
- `backend/src/features/sales/sales-orders/sales-order-inventory.repository.ts`
- `backend/src/features/sales/sales-orders/sales-order-inventory.service.test.ts`
- `backend/src/features/sales/sales-orders/sales-order-inventory.service.ts`
- `backend/src/features/sales/sales-orders/sales-orders.repository.ts`

### Catalogue, imports and cost policy

- `backend/src/features/service/authorization/service-policy.test.ts`
- `backend/src/features/service/authorization/service-policy.ts`
- `backend/src/features/service/products/product-import.service.ts`
- `backend/src/features/service/products/products.service.ts`

### Transfers

- `backend/src/features/stock-transfers/stock-transfers.service.ts`

### Supplier purchases

- `backend/src/features/suppliers/purchases/supplier-purchases.service.test.ts`
- `backend/src/features/suppliers/purchases/supplier-purchases.service.ts`

### Sync and relay

- `backend/src/features/sync/sync-db.integration.test.ts`

- `backend/src/features/sync/branch-stock-projection.test.ts`
- `backend/src/features/sync/sync-feed.service.test.ts`
- `backend/src/features/sync/sync-feed.service.ts`
- `backend/src/features/sync/worker/relay-client.test.ts`
- `backend/src/features/sync/worker/relay-client.ts`
- `backend/src/features/sync/worker/worker-push.test.ts`
- `backend/src/features/sync/worker/worker-push.ts`
- `backend/src/relay/app.ts`
- `backend/src/relay/relay-visibility.test.ts`
- `backend/src/relay/relay.routes.test.ts`
- `backend/src/relay/store.ts`

### Current-session access control

- `backend/src/lib/user-session-status.ts`
- `backend/src/middleware/auth.middleware.test.ts`
- `backend/src/middleware/auth.middleware.ts`

### Desktop screens and their checks

- `frontend/src/features/dashboard/components/layout/BilingualLabel.tsx`
- `frontend/src/features/inventory/components/CostBasisBadge.tsx`
- `frontend/src/features/maintenance/components/LedgerInvariantsPanel.test.tsx`
- `frontend/src/features/maintenance/components/LedgerInvariantsPanel.tsx`
- `frontend/src/features/products/components/ProductCostSummary.tsx`
- `frontend/src/features/products/components/ProductDetailsDrawer.tsx`
- `frontend/src/features/products/components/products.components.test.tsx`
- `frontend/src/features/products/types/product.types.ts`
- `frontend/src/features/products/utils/product-cost-format.test.ts`
- `frontend/src/features/reports/components/AnalysisPortal.tsx`
- `frontend/src/features/reports/components/CostReportMetadata.tsx`
- `frontend/src/features/reports/components/CostReportNotes.tsx`
- `frontend/src/features/reports/components/InventoryValuationNotes.tsx`
- `frontend/src/features/reports/components/MonthlyReview.tsx`
- `frontend/src/features/reports/components/ReportDataTable.tsx`
- `frontend/src/features/reports/components/ReportStates.tsx`
- `frontend/src/features/reports/components/cost-report-labels.ts`
- `frontend/src/features/reports/components/report-columns.tsx`
- `frontend/src/features/reports/report-columns-parity.test.ts`
- `frontend/src/features/reports/reports.registry.ts`
- `frontend/src/features/reports/types/analysis.types.ts`
- `frontend/src/features/reports/types/inventory-cost.types.ts`
- `frontend/src/features/reports/types/monthly-review.types.ts`
- `frontend/src/features/reports/types/report-rows.types.ts`
- `frontend/src/features/sales-orders/api/sales-orders.api.ts`
- `frontend/src/features/sales-orders/components/DamagedReturnRecoveryPanel.test.tsx`
- `frontend/src/features/sales-orders/components/DamagedReturnRecoveryPanel.tsx`
- `frontend/src/features/sales-orders/types/sales-orders.types.ts`
- `frontend/src/pages/ReportDetailPage.test.tsx`
- `frontend/src/pages/ReportDetailPage.tsx`
- `frontend/src/pages/sales-orders/SalesReturnPage.tsx`

### Build and test gate

- `package.json`

### Shared projections, report definitions and formatting

- `shared/branch-stock-projection.ts`
- `shared/cost-visibility.ts`
- `shared/money-format.ts`
- `shared/report-catalog.ts`
- `shared/report-columns.ts`

### Migrated test fixtures

- `backend/src/test/return-policy-fixture.ts`

The final session message records the post-commit Graphify refresh and clean-worktree check.
