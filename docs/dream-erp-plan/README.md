# Home Connect · Dream ERP implementation plan

> **Read [RESTRICTIONS.md](RESTRICTIONS.md) first.** The owner’s final decisions of 2026-12-28: no mini panels for workflows, no required reasons, clean screens, meaningful colors, full error handling, no N+1 queries, ERP references and graphify. It overrides this plan and the screenshots.

## Owner’s direction

Home Connect’s architecture and backend logic are sound. Mixed features and crowded screens make the data hard for the owner to understand and harder still for clients. Use Dream ERP’s sidebar grouping, dashboards, lists, toolbars, detail pages, forms and dialogs as the model. Preserve Home Connect’s backend, data, business rules and light frosted-glass theme. Build every Dream business feature, including those missing today.

**Applications stays locked.** Keep the group, lock icon and dropdown chevron visible. The dropdown expands for inspection only. Show locked child entries, including the nested Calls menu. No application launches through the sidebar, top bar, search, shortcuts or direct links. [Phase 01](01-shell/README.md) defines the full list and exceptions.

This lock covers Chat, Calls → Voice and Video, Calendar, Email, File Manager, Notes, To Do and Workflow & Approvals. It is the only excluded group. Pages 133–168 guide component design. Reuse one login design, local admin-assisted recovery and an integrations page showing “Not connected”. Provider connections are a separate integration project.

**Refreshed 2026-12-22 against 2.14.0** (`f7d93a21`). The first version was written against 2.8.0. Smart import, M8, M9, M10 and accounts have shipped since then. Sessions B03A, B03C, B04D, B04E and B05B1 now start by checking the shipped work and build only what is missing.

**76 sequential build sessions · 30 in Stage A and 46 in Stage B.** Finish Stage A first, with one exception: the warehouse sessions B04C1–B04C3 run right after A13. Work one session at a time in the order below. The full test suites run once, at the end of the plan (B16B). Lettered and numbered subdivisions are individual build sessions with targeted checks. No parallel builds.

## Stage A · Reorganize what exists

A1–A28 change the desktop app only. B04C1–B04C3, built early between A13 and A14, are the exception: they add a feature, change the schema and touch the phone. A29–A30 restyle existing phone screens and the phone shell. Change presentation and navigation only. Keep every screen and action reachable for the same roles. Keep URLs, data, pricing, branch scope, stock effects, accounting, sync and business rules intact. No schema changes unless a display genuinely requires a missing read field. Document that exception and verify existing writes are unchanged. Complete the full existing screen inventory here.

**Merge after each area.** Merge into `develop` after A2, A6, A8, A13, B04C3, A17, A20, A22, A28 and A30. Run only targeted tests before each merge, and start the next area from the merged code. Before each session, compare the screen map with the current router and add any new screen.

| Session | Area | Phase |
|---|---|---|
| A1 ✅ | Dream sidebar order, top bar, locked Applications, mini, hover, hidden, full width and RTL | [Navigation, layouts and locked Applications](01-shell/README.md) |
| A2 | Headers, toolbars, tables, filters, sort, pagination, export, cards, dialogs, drawers, detail and dashboard panels | [Shared UI and data display](02-ui/README.md) |
| A3 | Inventory · Products and imports | [02 · Screen map](02-ui/STAGE-A.md) |
| A4 | Inventory · Categories, brands and pricing | [02 · Screen map](02-ui/STAGE-A.md) |
| A5 | Inventory · Branch stock | [02 · Screen map](02-ui/STAGE-A.md) |
| A6 | Inventory · Transfers | [02 · Screen map](02-ui/STAGE-A.md) |
| A7 | Inventory · Suppliers and Purchase · Bills | [02 · Screen map](02-ui/STAGE-A.md) |
| A8 | Purchase · Receiving | [02 · Screen map](02-ui/STAGE-A.md) |
| A9 | Sales · Customers | [02 · Screen map](02-ui/STAGE-A.md) |
| A10 | Sales · Deposits, installments and collections | [02 · Screen map](02-ui/STAGE-A.md) |
| A11 | Sales · Orders and invoices | [02 · Screen map](02-ui/STAGE-A.md) |
| A12 | Sales · Returns and refunds | [02 · Screen map](02-ui/STAGE-A.md) |
| A13 | Sales · Ledger, payments and receipts | [02 · Screen map](02-ui/STAGE-A.md) |
| **B04C1** | **High priority, owner 2026-12-25** · Warehouse logic, server and sync | [04 · Warehouses](04-inventory/README.md#b04c--warehouses-transfers-and-overview) |
| **B04C2** | Warehouse on the PC | [04 · Warehouses](04-inventory/README.md#b04c--warehouses-transfers-and-overview) |
| **B04C3** | Warehouse on the phone | [04 · Warehouses](04-inventory/README.md#b04c--warehouses-transfers-and-overview) |
| A14 | Finance · Funds box and daily close | [02 · Screen map](02-ui/STAGE-A.md) |
| A15 | Finance · Expenses, cheques and exchange | [02 · Screen map](02-ui/STAGE-A.md) |
| A16 | Finance · Accounting | [02 · Screen map](02-ui/STAGE-A.md) |
| A17 | Finance · Reports | [02 · Screen map](02-ui/STAGE-A.md) |
| A18 | POS · Scanner, labels and phone printing | [02 · Screen map](02-ui/STAGE-A.md) |
| A19 | POS · Price cards and configuration | [02 · Screen map](02-ui/STAGE-A.md) |
| A20 | Support · Repairs and Warranty | [02 · Screen map](02-ui/STAGE-A.md) |
| A21 | System · Access and identity | [02 · Screen map](02-ui/STAGE-A.md) |
| A22 | System · Settings and operations | [02 · Screen map](02-ui/STAGE-A.md) |
| A23 | Main · Overview | [02 · Screen map](02-ui/STAGE-A.md) |
| A24 | Main · Sales dashboard | [02 · Screen map](02-ui/STAGE-A.md) |
| A25 | Main · Customers dashboard | [02 · Screen map](02-ui/STAGE-A.md) |
| A26 | Main · Suppliers dashboard | [02 · Screen map](02-ui/STAGE-A.md) |
| A27 | Main · Inventory dashboard | [02 · Screen map](02-ui/STAGE-A.md) |
| A28 | Main · After-sales dashboard | [02 · Screen map](02-ui/STAGE-A.md) |
| A29 | Phone restyle, part 1 · A3–A17 | [02 · Screen map](02-ui/STAGE-A.md) |
| A30 | Phone restyle, part 2 · A18–A28 and phone shell | [02 · Screen map](02-ui/STAGE-A.md) |

The [route, source and screenshot mapping table](02-ui/STAGE-A.md) covers desktop routes, embedded panels, redirects and Expo screens. Each row pairs a current path and source file with the target image IDs and presentation. Complete A28 before starting phone UI work. Finish A30 before Stage B. Existing dashboard data moves in A23–A28. New data and new module dashboards ship in Stage B.

## Stage B · Add missing features

Use the same Stage A layouts from the first implementation. Extend the current feature services and add only missing behavior. Where a session mentions a finished screen, verify it against new data without rebuilding it.

| Phase | Sessions in order |
|---|---|
| [Users, permissions, settings and access](03-system/README.md) | **B03A** Access control and screen lock (accounts shipped)<br>**B03B** Profile and local settings<br>**B03C** M8 notifications (shipped, check the rest) |
| [Catalog, inventory and warehouses](04-inventory/README.md) | **B04A** Catalog and immediate creation<br>**B04B** Branch inventory and adjustments<br>**B04C1–B04C3** Warehouse (built early, after A13)<br>**B04C4** Transfers and overview<br>**B04D** M9 stock exceptions (shipped, check the rest)<br>**B04E** Smart import (shipped, check the rest) |
| [Customers, sales documents and returns](05-sales/README.md) | **B05A** Customers, quotes, orders and shared editor<br>**B05B1** Cash sales and delivery (New sale shipped)<br>**B05B2** Credit notes, cancellation, returns and refunds<br>**B05C** Automatic recurring invoices<br>**B05D** Invoice templates and sales analytics |
| [Purchasing, receiving and vendors](06-purchase/README.md) | **B06A** Vendor records and purchase orders<br>**B06B** Receiving and purchase VAT<br>**B06C** Purchase returns and performance |
| [Finance, treasury, tax and reports](07-finance/README.md) | **B07A** Funds box forms and registers<br>**B07B** Budgets and VAT included in cost<br>**B07C** Statements and dashboard |
| [Point of sale and printing](08-pos/README.md) | **B08A** Cart and checkout<br>**B08B** Order history, returns and register<br>**B08C** Labels and receipts |
| [HR, payroll and recruitment](09-hr/README.md) | **B09A** People and organization<br>**B09B** Time and leave<br>**B09C** Payroll<br>**B09D1** Requisitions, sourcing and funnel<br>**B09D2** Candidates, interviews, offers and onboarding<br>**B09E** Performance, training and HR overview |
| [CRM, pipeline and campaigns](10-crm/README.md) | **B10A** Records and conversion<br>**B10B1** Activity and correspondence<br>**B10B2** Pipeline, campaigns and analytics |
| [Projects, tasks and capacity](11-projects/README.md) | **B11A** Projects and tasks<br>**B11B** Resources and reporting |
| [Asset lifecycle](12-assets/README.md) | **B12A** Register and custody<br>**B12B** Valuation and disposal |
| [Document repository and governance](13-documents/README.md) | **B13A** Files and versions<br>**B13B** Compliance and approvals |
| [Support, knowledge and service levels](14-support/README.md) | **B14A** Tickets and response targets<br>**B14B** Knowledge and dashboard |
| [Plans, add-ons and membership transactions](15-membership/README.md) | **B15A** Plans and add-ons<br>**B15B** Billing history |
| [Parity review and staged release](16-validation/README.md) | **B16A** Light-mode parity and locked access<br>**B16B** Reconciliation and release |

## Ownership of work after 2.8.0

The [shop roadmap](../../.claude/mobile-erp-plan/MOBILE-ERP-2-PLAN.md) supplies requirements absorbed below. There is no separate milestone track.

| Work | Single delivery owner and handoff |
|---|---|
| Smart import | Shipped in 2.9.0 and extended through 2.12.0. A3 restyles it. B04E checks what is left. |
| M8 | Shipped in 2.10.0. A1 keeps the bell in the top bar. B03C checks what is left. |
| M9 | Shipped in 2.10.0. A5 restyles it. B06A brings Waiting for stock lines into purchasing. |
| M10 | Shipped in 2.10.0 on PC and phone. A11 restyles it. B05B1 adds cash sale and delivery documents, and B05B2 return controls. B07A reconciles vouchers. B08A adds the POS cart and tenders to that same sale flow. B08B owns POS orders and registers. |

**Membership interpretation for confirmation.** Phase 15 sells service or loyalty plans and add-ons to the shop’s customers through the existing sale, debt and funds-box flow. This is the working default and does not block delivery.

## Visual baseline and sharing

Use Dream’s layout, spacing, density, data hierarchy, table and toolbar structure and overlay positions. Match the [Home Connect light theme](../../frontend/src/styles/index.css) with a light-gray gradient backdrop, glass sidebar, translucent cards and logo blue for brand and actions. Reserve green for money in, paid, in stock and done. Compare screenshots in light mode. Use light mode throughout.

The [original capture index](../../dream%20erp%20references/full-crawl/INDEX.md) contains 231 full pages and 172 overlays. The [reference folder](../../dream%20erp%20references/) adds 22 shorter captures. All 425 PNGs have a primary phase. The final phase repeats selected examples. **Share the plan together with `dream erp references/`** in the same repository-relative location. This approximately 63 MB folder is outside Git. A checkout alone leaves the image links broken.

- Three-digit numbers identify full pages. Each row links the page and its associated dialogs or side drawers. Two-digit additional captures show an alternate viewport or scroll state. Use the full page to check below-the-fold content.
- Start with [Sales Orders](../../dream%20erp%20references/04-sales-orders.png), [Products](../../dream%20erp%20references/full-crawl/pages/024-products.png), [POS](../../dream%20erp%20references/01-pos.png), [RTL](../../dream%20erp%20references/full-crawl/pages/023-layout-rtl.png) and [Applications expanded](../../dream%20erp%20references/full-crawl/pages/011-voice-call.png). The lock is a Home Connect requirement added to the pictured hierarchy.
- For every active screen reproduce the shown grouping, column sequence, toolbar, density, cards, charts, tabs, field groups, actions and overlay placement. Compare populated and empty forms against the paired captures. Use real Home Connect data, branding and locale. Keep the demo component gallery as an internal design reference.
- A screenshot establishes visible states. Lifecycle rules, formulas, proposed models, provider behavior and responsive behavior in this plan are implementation recommendations where the captures are silent. Record departures from the visual source. Examples include the mislabeled inventory delta, copied recurrence fields in delivery and credit forms, and inconsistent sample totals. Preserve the existing business rules and compute values from source records.

## Architecture and data ownership

Reviewed the [Graphify report](../../graphify-out/GRAPH_REPORT.md) at commit `c9899e28` against [frontend routes](../../frontend/src/App.tsx), [navigation](../../frontend/src/layouts/navigation.ts), [server composition](../../backend/src/app.ts) and [Prisma schema](../../backend/prisma/schema.prisma). The graph matched HEAD at review time. Graphify query and explain locate code. The schema, styles and roadmap were checked directly where the graph has no file node. Keep the [dashboard pages](../../frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx) and [dashboard services](../../backend/src/features/dashboard) connected to the same scoped data as their registers.

- Reuse the [Lebanese chart](../../backend/src/features/accounting/chart-seed.ts), [AccountingService](../../backend/src/features/accounting/accounting.service.ts) and [period close](../../backend/src/features/accounting/period-close.service.ts). One January–December book in USD. Each line keeps its branch, native currency and amount, exchange rate and LBP equivalent. Preserve LBP natively for LBP entries and derive the equivalent from the recorded rate where needed. Admin-only month close.
- Reuse [TreasuryService](../../backend/src/features/treasury/treasury.service.ts) for every money movement, with a cash box on each leg. All corrections use reversals. The [inventory cost calculation](../../backend/src/features/inventory/inventory-cost.ts) uses one weighted average per product across branches. Physical stock remains branch-specific.
- Shop rule for a non-VAT-registered business applies throughout. No sales VAT or VAT return. Include non-reclaimable purchase VAT in cost once whether itemized or embedded. Do not silently revalue historical stock.

## Phone and sync

Keep existing phone behavior unchanged throughout Stage A, except for the warehouse in B04C3. Preserve every phone endpoint, gateway rule, sync contract and role’s visibility. Whenever a shared backend path is touched, run the affected phone tests and `mobile-api-gateway.test.ts` alongside the targeted backend checks.

**One phone release for A29 and A30.** An over-the-air update reaches every staff phone on the targeted app version and channel. Never publish these sessions separately. Test both parts together on a real phone using an APK or development build. When requesting the owner’s explicit go-ahead, name the exact app version, channel and affected staff phones. Publish both parts together as one update only after approval. If a native module changes, ship a new APK instead of an over-the-air update. The same testing and approval requirements apply.

The [Expo phone app](../../Mobile%20Scanner/App.tsx) is a full client of the same backend. It reaches the authoritative shop PC through the [LAN listener](../../backend/src/features/scanner/lan-listener.ts) on port 3011 and [phone gateway](../../backend/src/features/scanner/mobile-api-gateway.ts). The [sync feed](../../backend/src/features/sync/sync-feed.service.ts) connects to the Render/Neon relay. A relay acknowledgment and a committed PC change are distinct.

The matrices specify proposed scope for changes. They do not certify current endpoint availability. Each phase maps every proposed record family and its read, write, detail, action and export endpoints. “Synced” means authorized data or commands only, with PC validation. “PC-only” excludes relay replication. Gateway permission still requires user and branch authorization. “Now” means in the owning session. “Desktop” means the feature is built on the PC without a new phone screen. A denied route needs an explicit gateway test. No unlisted endpoint ships without a row. Existing access remains unchanged unless specified.

**Shared data changes.** For changes flagged below, verify old clients can read additive fields, check both LAN and relay, publish compatible relay changes first and replay an offline command twice. Confirm one PC result, refreshed balances and no branch, cost or role leaks. Include `mobile-api-gateway.test.ts`, `sync-db.integration.test.ts` and `worker-db.integration.test.ts` when those paths change.

## Delivery rules

0. Follow [RESTRICTIONS.md](RESTRICTIONS.md) and finish its checklist before reporting a session as done.
1. At each checkpoint run only tests for changed files and the relevant database integration suites named in the session. Use `npm test -- <specific test paths>` with the matching DB flags from [package scripts](../../package.json) on a disposable test database. Confirm selected database tests ran. Also run `npm run typecheck` and `npx eslint <changed source files>`. Include the phone project’s targeted tests and typecheck for phone changes.
2. Preserve old identifiers, permissions, branch scope and historical balances. Rehearse any additive backfill on a copy. Compare the affected list, detail, print, export and dashboard. Check Arabic only where the screen still has it. Products and Inventory have been English only since 2026-12-21. Do not add Arabic back to them. Record the page IDs, evidence and exceptions.
3. **Full suites run once, at the end of the plan.** In B16B run `npm run test:ci`, `npm run test:e2e` and `npm run test:e2e:electron`, and record the results before the final merge. Until then run only the targeted tests in rule 1, including before merges into `develop`. The linked end-to-end files are regression anchors for that final run.

Documentation only. No implementation, migrations or release actions are included.
