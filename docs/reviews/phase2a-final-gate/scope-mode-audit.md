# Branch scope mode audit

The request boundary now preserves `all` for a missing header on GET, HEAD and OPTIONS. A missing header on a write resolves to `single` only with exactly one currently accessible active branch. Explicit `all` is unchanged and remains refused by the stock writer. Explicit branch headers still recheck access.

All 17 reported assertions were reproduced: mode was the only difference and the branch ID arrays were identical. Thirteen read assertions now pass through the corrected application behavior. Four write assertions changed mode only: two payment corrections, one supplier purchase and one supplier payment. The purchase receipt-check expectation remains `all`. The receiving duplicate-check fixture also now expects the restored read scope; its create expectation stays `single`.

Every production branch-scope mode reader is listed below (19 source locations; one controller expression reads it twice). A full `.mode` search also covered differently named receivers. Other occurrences belong to PIN/connection modes, purchase-line modes, date-range modes and pricing encodings, not BranchScope. No frontend, phone or shared source reads BranchScope.mode.

| Source | Reader | Effect |
|---|---|---|
| backend/src/features/dashboard/shared/shared-load.ts:25 | scopeKey | Cache/in-flight identity only. GET missing-header key is restored; no data or authorization difference. |
| backend/src/features/inventory/branch-stock.service.ts:49 | writeBranch | Rejects explicit All and multi-branch writes. Sole-branch missing-header writes still reach this as single. |
| backend/src/features/inventory/stock-read.service.ts:24 | catalogSelection | Chooses scoped quantity vs admin master total for stock filters. |
| backend/src/features/inventory/stock-read.service.ts:36 | policy | Validates a selected branch against fresh grants. |
| backend/src/features/inventory/stock-read.service.ts:37 | policy | All admin stock reads include inactive branches; staff stay limited to active grants. |
| backend/src/features/inventory/stock-read.service.ts:59 | getMany | Selected quantity vs master/permitted total. |
| backend/src/features/inventory/stock-read.service.ts:74 | movements | Unassigned filter requires current admin and All. |
| backend/src/features/inventory/stock-read.service.ts:76 | movements | All admin history includes inactive branches and null-location movements. |
| backend/src/features/inventory/stock-read.service.ts:92 | products | Chooses quantity expression for inventory lists. |
| backend/src/features/inventory/stock-read.service.ts:99 | products | Selected-branch onboarding filter. |
| backend/src/features/inventory/stock-read.service.ts:108 | products | Selected-branch onboarding status. |
| backend/src/features/inventory/stock-read.service.ts:116 | summary | Selected quantity vs admin master total for aggregation. |
| backend/src/features/inventory/inventory.service.ts:88 | getProductInventory | Opening status for one branch vs any visible branch. |
| backend/src/features/inventory/inventory.service.ts:123 | getInventorySummary | Carries mode into the authorized awaiting-deduction scope; query filtering uses branch IDs. |
| backend/src/features/reports/rows/report-rows.controller.ts:32 | reportScope | Stock reports receive authorized inactive branches and admin-only unassigned visibility. Non-stock reports return the original scope. |
| backend/src/features/reports/rows/report-rows.service.ts:78 | calculateGet | Inventory report presentation says branch or all-branches. Shared catalog purchase/cost-change reports retain all-branches metadata and global data. No non-stock calculation changes. |
| backend/src/features/reports/rows/report-rows.repository.ts:175 | movements | Admin All stock reports may include null-location movements. |
| backend/src/features/reports/rows/erp-reports.ts:312 | inventory valuation | Adds admin-only unassigned location rows in All. |
| backend/src/features/reports/rows/erp-reports.ts:351 | inventory reorder quantities | Includes admin-only unassigned quantity in All. |

Outside stock and stock reports, financial reads filter through `scopeWhere`/authorized branch ID arrays; write selection checks the number of IDs, not mode. Parent checks use ID membership. Branch labels and breakdowns use the ID count. Those IDs and authorization checks are unchanged. Sync feed/worker code constructs All scopes for system snapshots but does not read mode to authorize quantities.

The real HTTP regression uses one active branch with quantity 1, an inactive branch with quantity 14, and unassigned quantity 2. For both desktop and the phone gateway, an admin with no branch header gets total 17, unassigned 2, inactive quantity 14 and all three movements, including the unassigned-only history filter. Existing real-client tests keep explicit All writes refused.

Audit commands: `rg -n '\.mode\b' backend/src --glob '*.ts' --glob '!*.test.ts'` plus the corresponding frontend/shared/phone searches and a search for bracket/destructured mode access.
