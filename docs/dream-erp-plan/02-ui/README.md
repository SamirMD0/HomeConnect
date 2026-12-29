# 02 · Shared UI and data display

[Master plan](../README.md) · Previous [Navigation, layouts and locked Applications](../01-shell/README.md) · Next [Users, permissions, settings and access](../03-system/README.md)
**Depends on** 01  
**Existing touchpoints** [frontend/src/styles/index.css](../../../frontend/src/styles/index.css) · [frontend/src/components/ui](../../../frontend/src/components/ui) · [frontend/src/components/shadcn](../../../frontend/src/components/shadcn) · [frontend/src/features/dashboard/pages/DashboardPage.tsx](../../../frontend/src/features/dashboard/pages/DashboardPage.tsx)  
**Regression anchor** [frontend/src/components/ui/RowMenu.test.tsx](../../../frontend/src/components/ui/RowMenu.test.tsx)

Use Dream for placement, density and data hierarchy. Keep the Home Connect light frosted-glass theme. Keep light mode throughout. Treat gallery pages 133–168 as design references for the shared controls.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| A2–A28 · Desktop presentation only | Unchanged | Unchanged | Unchanged |
| A29–A30 · Existing phone screens and shell | Unchanged | Unchanged | Restyled together |

A1–A28 change the desktop app only. Complete both sections below in A2. Follow the [A3–A30 screen map](STAGE-A.md) in order. A29 and A30 restyle the phone and share one release. **Merge after each area.** Merge into `develop` after A2, A6, A8, A13, A17, A20, A22, A28 and A30. Run only targeted tests before each merge, and start the next area from the merged code. Apply the [checkpoint rules](../README.md#delivery-rules) throughout.

Keep existing phone behavior unchanged throughout Stage A. Preserve every phone endpoint, gateway rule, sync contract and role’s visibility. Whenever a shared backend path is touched, run the affected phone tests and `mobile-api-gateway.test.ts` alongside the targeted backend checks.

## A2 · Shared UI

### Shell, tables and query behavior

**Checklist**

- [x] Close the A1 gaps listed in [phase 01](../01-shell/README.md).
- [x] Start with approximately 12 px outer margins, 242 px rail, 12 px gutter, 58 px header and content beginning near x=266. Keep the light-gray gradient backdrop, glass sidebar, translucent cards, fine outlines, small radii and 16 px insets. Use the shop logo and existing typefaces.
- [x] Use logo blue for navigation, selected tabs, focus, links and actions. Reserve green for money in, paid, in stock and done. Use amber for attention and red for failed or destructive actions. Pair each color with text. Match 20 px titles, 14 px body and compact badges.
- [x] Extend PageHeader, Table, Pagination, RowMenu, Badge and FormField. Place Print, Export dropdown and Add New beside the heading where pictured. Put search and date range inside the panel opposite Filter, Sort By, column visibility and refresh. Match the simpler toolbar on small master lists. _Shared pieces; pages adopt them from A3._
- [x] Default to ten rows where shown, roughly 48 px high with horizontal separators. Put page size below left and numbered pages with previous and next below right. Emphasize customer or item names, mute codes, use small images or initials and a final vertical ellipsis. Preserve screenshot column order. Render dates like 11 Sep 2025 in English, localize Arabic, isolate mixed-direction IDs and align amounts consistently. _Shared pieces; column order is set page by page from A3._
- [x] Use one query for results and filtered totals, including branch, role, currency, date basis, text, filters, sort, page and size. Reset page on filtering, break sort ties by stable ID, retain state on return from detail and scope caches to the active user. Export all matching authorized rows in selected order, with explicit currency and period. Print without controls or clipped columns. _Shared pieces proven by tests; not wired to a real page yet. Printed output has not been looked at._
- [x] Use the samples for alerts, avatar fallbacks, badges, grouped actions, breadcrumbs, cards, menus, grids, imagery, typography and icons. Keep the gallery internal. _No gallery ships in the app._

**Pass when** With 21 matching rows the last page has one row and export contains 21. Filter to two results and verify page one. At narrow widths collapse the rail, wrap actions, stack cards and scroll wide tables inside their panel. Test keyboard and RTL at 200% zoom. No body-level horizontal scroll or hidden submit button.

**Targeted tests** RowMenu.test.tsx and new table tests for page reset, export order and RTL. No new DB writes.

| Full page | Related dialogs and drawers |
|---|---|
| [133 ui alerts](../../../dream%20erp%20references/full-crawl/pages/133-ui-alerts.png) | — |
| [135 ui avatar](../../../dream%20erp%20references/full-crawl/pages/135-ui-avatar.png) | — |
| [136 ui badges](../../../dream%20erp%20references/full-crawl/pages/136-ui-badges.png) | — |
| [137 ui buttons](../../../dream%20erp%20references/full-crawl/pages/137-ui-buttons.png) | — |
| [138 ui buttons group](../../../dream%20erp%20references/full-crawl/pages/138-ui-buttons-group.png) | — |
| [139 ui breadcrumb](../../../dream%20erp%20references/full-crawl/pages/139-ui-breadcrumb.png) | — |
| [140 ui cards](../../../dream%20erp%20references/full-crawl/pages/140-ui-cards.png) | — |
| [141 ui colors](../../../dream%20erp%20references/full-crawl/pages/141-ui-colors.png) | — |
| [143 ui dropdowns](../../../dream%20erp%20references/full-crawl/pages/143-ui-dropdowns.png) | — |
| [144 ui grid](../../../dream%20erp%20references/full-crawl/pages/144-ui-grid.png) | — |
| [145 ui images](../../../dream%20erp%20references/full-crawl/pages/145-ui-images.png) | — |
| [148 ui pagination](../../../dream%20erp%20references/full-crawl/pages/148-ui-pagination.png) | — |
| [152 ui typography](../../../dream%20erp%20references/full-crawl/pages/152-ui-typography.png) | — |
| [161 tables basic](../../../dream%20erp%20references/full-crawl/pages/161-tables-basic.png) | — |
| [162 data tables](../../../dream%20erp%20references/full-crawl/pages/162-data-tables.png) | — |
| [165 icon fontawesome](../../../dream%20erp%20references/full-crawl/pages/165-icon-fontawesome.png) | — |
| [166 icon tabler](../../../dream%20erp%20references/full-crawl/pages/166-icon-tabler.png) | — |
| [167 icon lucide](../../../dream%20erp%20references/full-crawl/pages/167-icon-lucide.png) | — |
| [168 icon phosphor](../../../dream%20erp%20references/full-crawl/pages/168-icon-phosphor.png) | — |

### Overlays, forms and dashboard display

**Checklist**

- [x] _Workflows are full pages since 2026-12-28: see [RESTRICTIONS.md](../RESTRICTIONS.md)._ Match centered dialogs for short forms, wide history and permission panels, side drawers for CRM and QR, full pages for long documents. Preserve labeled required fields, populated edit state, close and cancel, bottom actions, focus return, Escape and recoverable validation errors. Retain entered data on failure. Avoid double submit. _Shared dialog, drawer and form pieces; pages adopt them from A3._
- [ ] Cover accordion, collapse, popover, progress, tabs, keyboard-reorderable drag, copy, range, lightbox, editors, selects and pickers. Check nested overlays and scrollable long forms. _Open: no rich-text editor was added. The other controls exist._
- [ ] Build dashboard panels from existing feature queries. Keep range, export and contextual create actions above the grid. Display period and units, legends, accessible values and comparison period. Link View All to the matching filtered list. Distinguish zero, unavailable, no permission, loading, failure with retry, empty dataset and no matches. _Open: the panel and its states exist and are tested, but no dashboard is connected to them yet._

- [x] Standardize detail pages with a back link preserving filters, identity and status header, grouped facts, related lists, activity and print actions. Keep edit forms distinct from read views. Match 174 for profiles, 207 for documents and 195 for histories. _Shared pieces proven by tests; no real detail page changed yet._

**Pass when** Keyboard focus returns to the opener after cancel. Invalid input survives a save error. The filtered chart agrees with its register.

**Targeted tests** ConfirmPopup.test.tsx, dashboard.routes.test.ts and branch-report-scope-db.integration.test.ts for affected drilldowns.

| Full page | Related dialogs and drawers |
|---|---|
| [134 ui accordion](../../../dream%20erp%20references/full-crawl/pages/134-ui-accordion.png) | — |
| [142 ui collapse](../../../dream%20erp%20references/full-crawl/pages/142-ui-collapse.png) | — |
| [146 ui modals](../../../dream%20erp%20references/full-crawl/pages/146-ui-modals.png) | [bottom modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--bottom-modal.png) · [btw modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--btw-modal.png) · [btw second modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--btw-second-modal.png) · [center modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--center-modal.png) · [full screen](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--full-screen.png) · [large modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--large-modal.png) · [left modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--left-modal.png) · [lg screen](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--lg-screen.png) · [long content](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--long-content.png) · [md screen](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--md-screen.png) · [medium modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--medium-modal.png) · [right modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--right-modal.png) · [sm screen](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--sm-screen.png) · [small modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--small-modal.png) · [standard modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--standard-modal.png) · [top modal](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--top-modal.png) · [xl screen](../../../dream%20erp%20references/full-crawl/modals/146-ui-modals--xl-screen.png) |
| [147 ui offcanvas](../../../dream%20erp%20references/full-crawl/pages/147-ui-offcanvas.png) | [offcanvas bottom](../../../dream%20erp%20references/full-crawl/modals/147-ui-offcanvas--offcanvas-bottom.png) · [offcanvas button](../../../dream%20erp%20references/full-crawl/modals/147-ui-offcanvas--offcanvas-button.png) · [offcanvas dark](../../../dream%20erp%20references/full-crawl/modals/147-ui-offcanvas--offcanvas-dark.png) · [offcanvas left](../../../dream%20erp%20references/full-crawl/modals/147-ui-offcanvas--offcanvas-left.png) · [offcanvas link](../../../dream%20erp%20references/full-crawl/modals/147-ui-offcanvas--offcanvas-link.png) · [offcanvas right](../../../dream%20erp%20references/full-crawl/modals/147-ui-offcanvas--offcanvas-right.png) · [offcanvas top](../../../dream%20erp%20references/full-crawl/modals/147-ui-offcanvas--offcanvas-top.png) |
| [149 ui popovers](../../../dream%20erp%20references/full-crawl/pages/149-ui-popovers.png) | — |
| [150 ui progress](../../../dream%20erp%20references/full-crawl/pages/150-ui-progress.png) | — |
| [151 ui nav tabs](../../../dream%20erp%20references/full-crawl/pages/151-ui-nav-tabs.png) | — |
| [153 ui dragula](../../../dream%20erp%20references/full-crawl/pages/153-ui-dragula.png) | — |
| [154 ui clipboard](../../../dream%20erp%20references/full-crawl/pages/154-ui-clipboard.png) | — |
| [155 ui rangeslider](../../../dream%20erp%20references/full-crawl/pages/155-ui-rangeslider.png) | — |
| [156 ui lightbox](../../../dream%20erp%20references/full-crawl/pages/156-ui-lightbox.png) | — |
| [157 form elements](../../../dream%20erp%20references/full-crawl/pages/157-form-elements.png) | — |
| [158 form select2](../../../dream%20erp%20references/full-crawl/pages/158-form-select2.png) | — |
| [159 form editors](../../../dream%20erp%20references/full-crawl/pages/159-form-editors.png) | — |
| [160 form pickers](../../../dream%20erp%20references/full-crawl/pages/160-form-pickers.png) | — |
| [163 chart apex](../../../dream%20erp%20references/full-crawl/pages/163-chart-apex.png) | — |
| [164 chart js](../../../dream%20erp%20references/full-crawl/pages/164-chart-js.png) | — |
