# Sidebar Navigation Restructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the flat sidebar into dropdown groups, split the one-page
dashboard into an Overview plus five module dashboards (all under a
Dashboards dropdown), and split the one-page settings into separate pages
(all under a Settings dropdown).

**Architecture:**
- `NAVIGATION` keeps its `sections → items` shape, so `PageJump` and the
  accounting test keep working. Every section becomes a dropdown unless it
  is marked `flat`.
- Dashboard pages share one filter hook and one shell component. Each page
  calls only its own data hooks.
- Settings becomes a single `settings/:sectionId` route driven by a
  config table of sections and their existing panels.

**Tech Stack:** React 18, react-router v6, TanStack Query, Tailwind,
lucide-react, Vitest (`renderToStaticMarkup` tests).

**Spec:** `docs/superpowers/specs/2026-12-12-sidebar-navigation-design.md`

## Global Constraints

- All work goes on `develop`. Commit only with the owner's go-ahead.
- Run targeted tests only (`npx vitest run <files>` in `frontend/`). The
  full `test:ci` run is not needed here.
- Every nav label is bilingual `{ en, ar }`, and Arabic follows existing
  terms.
- Role gating stays in `isItemVisible`. A section is hidden when it has no
  visible items.
- Old URLs keep working: `/`, `/settings`, `/pricing-cards/*` and
  `/settings/pricing-cards/*`.
- Keep the Aurora light-only styling and reuse existing classes from
  `Sidebar.tsx`.
- After the code changes, run `graphify update .` from the repo root.

## Review Focus

1. **Nested routes**, such as `/inventory/transfers`, `/treasury/cheques`
   and `/products/brands`, must highlight exactly one link: the deepest
   match. Tested in Task 1.
2. **An employee on an admin settings URL**, such as
   `/settings/backup`, is sent to `/settings/updates` and never sees the
   backup panel. Tested in Task 3.
3. **An unknown settings section**, such as `/settings/nope`, redirects to
   `/settings`. Tested in Task 3.
4. **Waiting counts must stay visible** when their group is closed. A
   closed group shows the total on its header. Tested in Task 1.
5. **Stored open-group state that is corrupt or missing**, such as bad
   JSON in localStorage or no storage at all, must not crash the sidebar.
   It falls back to "only the active group is open". Tested in Task 1.

---

### Task 1: Dropdown sidebar and the new nav tree

**Files:**
- Modify: `frontend/src/layouts/navigation.ts`
- Modify: `frontend/src/layouts/Sidebar.tsx`
- Create: `frontend/src/layouts/useOpenGroups.ts`
- Test: `frontend/src/layouts/Sidebar.test.tsx`

**Interfaces:**
- Produces:
  - `NavigationSection` gains `icon: LucideIcon` and `flat?: boolean`.
    A flat section renders its items as plain links with no dropdown.
  - `findActiveSection(currentPath: string, role?: NavigationRole): NavigationSection | undefined`
    returns the section that holds `findActiveItem`.
  - `readOpenGroups(raw: string | null): string[]` turns bad input into
    `[]`.
  - `useOpenGroups(activeSectionId?: string): { isOpen(id: string): boolean; toggle(id: string): void }`.
    It stores the open groups in localStorage key
    `homeconnect.sidebar.openGroups` as a JSON array of section ids. The
    active section is always open.
- Paths Tasks 2 and 3 must create:
  - `/dashboards/sales`, `/dashboards/customers`, `/dashboards/suppliers`,
    `/dashboards/inventory`, `/dashboards/service`
  - `/settings/general`, `/settings/branches`, `/settings/sync`,
    `/settings/backup`, `/settings/updates`, `/settings/diagnostics`

**Nav tree.** These are the exact keys and paths. Icons and Arabic labels
are the builder's call.

| Section id (heading) | Items `key → path` |
|---|---|
| `dashboards` (Dashboards) | `dashboard → /` (Overview), `dash-sales → /dashboards/sales`, `dash-customers → /dashboards/customers`, `dash-suppliers → /dashboards/suppliers`, `dash-inventory → /dashboards/inventory`, `dash-service → /dashboards/service` (After-Sales) |
| `sales` | `sales-orders → /sales-orders`, `returns → /sales-returns`, `scanner → /scanner` |
| `customers` | `customers`, `ledger`, `receivables`, `prepaid`: paths unchanged |
| `suppliers` | `suppliers → /suppliers`, `supplier-ledger → /supplier-ledger`, `receiving → /inventory/receiving` |
| `inventory` | `products → /products`, `brands → /products/brands`, `categories → /products/categories`, `inventory → /inventory` (Stock Levels), `transfers → /inventory/transfers`, `place-stock → /inventory/place-stock`, `pricing-presets → /pricing-presets`, `labels → /products/labels` |
| `finance` (Finance) | `treasury → /treasury` (no `requiresRole`), `expenses → /treasury/expenses`, `cheques → /treasury/cheques`, `exchanges → /treasury/exchanges`, `accounting → /accounting` (ADMIN) |
| `service` (After-Sales) | `service → /service` |
| `reports` (`flat: true`) | `reports → /reports` |
| `settings` (Settings) | `settings-general → /settings/general`, `settings-branches → /settings/branches`, `pricing-cards → /pricing-cards`, `settings-sync → /settings/sync`, `settings-backup → /settings/backup`, `settings-updates → /settings/updates` (all roles), `settings-diagnostics → /settings/diagnostics`. Everything except Updates is ADMIN-only. |

**Sidebar behaviour:**
- **Active item:** `activeKey = findActiveItem(pathname, role)?.key`, and
  an item is active when `item.key === activeKey`. This replaces the
  per-item `isPathActive` check.
- **Expanded mode:**
  - Each non-flat section renders a header `<button aria-expanded>` with
    the heading (en, plus ar with `dir="rtl"`), the section icon and a
    chevron.
  - A closed section does not render its item links.
  - A closed section shows the sum of its items' badge counts on the
    header.
- **Collapsed rail:**
  - Each non-flat section is one icon button with
    `aria-label`/`title` `"<en> / <ar>"`, plus `", N waiting"` when its
    badge total is above 0.
  - Clicking it opens a `Popover` (from `components/ui`, as `PageJump`
    uses) that lists the section's items.
  - Flat sections render as normal item links.

- [ ] **Step 1: Update `Sidebar.test.tsx` for the new behaviour**

Keep the existing helper tests. Change or add these:
- `'renders every section heading in expanded mode'`: unchanged.
- `'collapsed rail shows one button per group'`: the HTML contains
  `aria-label="Customers / الزبائن"` and
  `title="Customers / الزبائن"`, and does not contain `>Sales<`.
- `'opens the group that holds the current page'`: on path `/products`,
  the HTML contains `href="/products/brands"` and does not contain
  `href="/sales-orders"`.
- `'hides ADMIN-only items from EMPLOYEE accounts'`: render at
  `/settings/updates`. Expect `href="/settings/updates"`. Expect neither
  `href="/settings/backup"` nor `href="/pricing-cards"`. Render at
  `/treasury`, where the Finance group is open, and expect no
  `href="/accounting"`.
- `'never marks two links active for a single path'`: loop over `/`,
  `/ledger`, `/products`, `/products/brands`, `/inventory/transfers`,
  `/treasury/cheques`, `/reports` and `/settings/general`. Each must have
  exactly one `aria-current="page"`.
- `'marks a nested route as active on its parent item'`: unchanged
  (`/products/abc-123` → `href="/products"`).
- `'rolls waiting counts up to a closed group'`: with `returnsWaiting.count = 2`
  on path `/`, collapsed, expect
  `aria-label="Sales / المبيعات, 2 waiting"`. Expanded on
  `/sales-orders`, expect
  `aria-label="Returns / المرتجعات, 2 returns waiting"`.
- `'shows the unlinked supplier bills count'`: on `/suppliers` with
  `bills.count = 3`, expect
  `aria-label="Suppliers / المورّدون, 3 unlinked bills"` and
  `>3</span>`.
- `readOpenGroups`:
  - `readOpenGroups('not json')` returns `[]`.
  - `readOpenGroups(null)` returns `[]`.
  - `readOpenGroups('["sales"]')` returns `['sales']`.
  - `readOpenGroups('{"a":1}')` returns `[]`.
- `findActiveSection('/treasury/cheques', 'ADMIN')?.id` is `'finance'`.

- [ ] **Step 2: Run the test and check that it fails**

Run: `cd frontend && npx vitest run src/layouts/Sidebar.test.tsx`.
Expected: FAIL. The new hrefs and group buttons are missing, and
`readOpenGroups`/`findActiveSection` are not defined.

- [ ] **Step 3: Build the nav tree, the helpers and `useOpenGroups`**

Wrap every localStorage access in try/catch. Put the dropdown header and
the rail popover in `Sidebar.tsx` as small local components next to
`SidebarNavItem`.

- [ ] **Step 4: Run the sidebar, accounting and PageJump-adjacent tests**

Run: `cd frontend && npx vitest run src/layouts src/features/accounting/accounting-frontend.test.tsx`.
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `cd frontend && npx tsc --noEmit -p .`.
Expected: no errors.

- [ ] **Step 6: Commit** (with the owner's OK)

`feat(nav): dropdown sidebar groups with every page linked`

---

### Task 2: Split the dashboard

**Files:**
- Create: `frontend/src/features/dashboard/hooks/useDashboardFilters.ts`
- Create: `frontend/src/features/dashboard/components/layout/DashboardShell.tsx`
- Create: `frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx`
- Modify: `frontend/src/features/dashboard/pages/DashboardPage.tsx`
  (Overview)
- Modify: `frontend/src/App.tsx` (lazy routes)
- Test: `frontend/src/features/dashboard/pages/ModuleDashboardPages.test.tsx`

**Interfaces:**
- Consumes: the paths from Task 1.
- Produces:
  - `useDashboardFilters(): { query; setQuery; effectiveQuery: DashboardQueryParams; numbersHidden: boolean; toggleNumbers(): void }`.
    Move the existing state, the `effectiveQuery` memo and the
    `homeconnect.dashboard.hideNumbers` persistence out of `DashboardPage`
    unchanged.
  - `DashboardShell` props:
    `{ title: BilingualText; filters: ReturnType<typeof useDashboardFilters>; refreshing: boolean; generatedAt?: string; children: ReactNode }`.
    It renders the `dashboard-shell` wrapper with the `numbers-hidden`
    class, an h1 with the bilingual title, and `DashboardFilterBar` wired
    to `useRefreshDashboard()`.
  - Exports `SalesDashboardPage`, `CustomersDashboardPage`,
    `SuppliersDashboardPage`, `InventoryDashboardPage` and
    `ServiceDashboardPage`.

**What each page contains.** Each section keeps its existing
`DashboardSectionBoundary` and its props as they are today.

| Page | Hooks called | Sections |
|---|---|---|
| Overview (`/`) | overview, alerts, activity, customer, supplier, sales | `ChequeAlerts` (admin), `TodayRail`, `KpiStrip`, `TodayBanner`, `SalesByDayChart`, `QuickActions`, `BranchesOverview` (when `showBranches`), `AlertsCenter`, `ActivityFeed`. No anchor nav. |
| Sales | sales, `useMonthEnd` (admin only) | `SalesByDayChart`, `SalesAnalytics`, `MonthEndSnapshot` (admin) |
| Customers | customer | `CustomerAnalytics` |
| Suppliers | supplier | `SupplierAnalytics` |
| Inventory | product | `InventoryDashboardCards`, `ProductAnalytics` |
| Service | service | `ServiceAnalytics` |

If `DashboardAnchorNav` ends up unused, delete it and its test.

- [ ] **Step 1: Write `ModuleDashboardPages.test.tsx`**

Mock `../hooks/useDashboard` with `vi.fn()` hooks that return
`{ data: undefined, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() }`.
Mock `useAuth` and `InventoryDashboardCards`. Tests:
- `'Sales page fetches only sales data'`: render `SalesDashboardPage` as
  an ADMIN. `useSalesAnalytics` and `useMonthEnd` were called;
  `useCustomerAnalytics`, `useSupplierAnalytics`, `useServiceAnalytics`
  and `useProductAnalytics` were not.
- `'Sales page hides month-end from employees'`: as an EMPLOYEE,
  `useMonthEnd` is called with `enabled === false`, and the HTML does not
  contain the month-end heading.
- `'Customers page fetches only customer data'`: same pattern.
- One title check per page: the HTML contains `Sales Dashboard`,
  `Customers Dashboard` and so on.

- [ ] **Step 2: Run the test and check that it fails**

Run: `cd frontend && npx vitest run src/features/dashboard/pages`.
Expected: FAIL, because the module is missing.

- [ ] **Step 3: Add the hook and shell, the five pages and the trimmed Overview**

- [ ] **Step 4: Add the lazy routes `dashboards/sales|customers|suppliers|inventory|service` in `App.tsx`**

Place them next to `<Route index element={<DashboardPage />} />`.

- [ ] **Step 5: Run the dashboard tests and typecheck**

Run: `cd frontend && npx vitest run src/features/dashboard && npx tsc --noEmit -p .`.
Expected: PASS, with no type errors.

- [ ] **Step 6: Commit** (with the owner's OK)

`feat(dashboard): overview plus per-module dashboard pages`

---

### Task 3: Split settings

**Files:**
- Create: `frontend/src/pages/settings/settings-sections.ts`
- Create: `frontend/src/pages/settings/SettingsSectionPage.tsx`
- Delete: `frontend/src/pages/settings/SettingsPage.tsx`
- Rename: `SettingsPage.test.tsx` → `SettingsSectionPage.test.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: the settings paths from Task 1.
- Produces:
  - `SETTINGS_SECTIONS: Record<SettingsSectionId, { title: BilingualText; description: string; adminOnly: boolean; panels: React.ComponentType[] }>`,
    where `SettingsSectionId = 'general' | 'branches' | 'sync' | 'backup' | 'updates' | 'diagnostics'`.
  - `SettingsSectionPage`, which reads `:sectionId` from the URL.
  - `SettingsIndexRedirect`, which sends ADMIN to `/settings/general` and
    everyone else to `/settings/updates`.

**Panels in each section:**

| Section | Panels |
|---|---|
| general | `BusinessSettingsPanel`, `TaxSettingsPanel`, `ExchangeRatePanel` |
| branches | `BranchesPanel` |
| sync | `PhoneCloudSyncPanel` |
| backup | `BackupRestorePanel`, `MaintenancePanel` |
| updates | `UpdateSettingsPanel` (`adminOnly: false`) |
| diagnostics | `DiagnosticsPanel` |

**Behaviour:**
- An unknown id gives `<Navigate to="/settings" replace />`.
- An admin-only section opened by a non-admin gives
  `<Navigate to="/settings/updates" replace />`.

- [ ] **Step 1: Write `SettingsSectionPage.test.tsx`**

Keep the existing panel mocks and the PairingQrCode test. Render inside
`<MemoryRouter initialEntries={[path]}><Routes><Route path="/settings/:sectionId" element={<SettingsSectionPage />} /><Route path="/settings/updates-landing" .../></Routes></MemoryRouter>`,
or assert on the `Navigate` output in the way the repo's other redirect
tests do. Tests:
- ADMIN `/settings/general` contains `Business settings panel rendered`,
  `Tax settings panel rendered` and `Exchange rate panel rendered`, and
  does not contain `Backup panel rendered`.
- ADMIN `/settings/backup` contains `Backup panel rendered` and
  `Maintenance panel rendered`.
- EMPLOYEE `/settings/backup` does not contain `Backup panel rendered`
  (it redirects).
- EMPLOYEE `/settings/updates` renders the updates panel. Mock it as
  `Updates panel rendered`.
- `/settings/nope` renders no panel.

- [ ] **Step 2: Run the test and check that it fails**

Run: `cd frontend && npx vitest run src/pages/settings`.
Expected: FAIL, because the module is missing.

- [ ] **Step 3: Add the config, the page and the index redirect**

Wire them into `App.tsx`:
- `settings` → `SettingsIndexRedirect`
- `settings/:sectionId` → `SettingsSectionPage`

Keep the existing static `settings/pricing-cards/*` redirects. Static
segments outrank `:sectionId`.

- [ ] **Step 4: Run the settings and pricing-card tests and typecheck**

Run: `cd frontend && npx vitest run src/pages/settings src/pages/pricing-cards && npx tsc --noEmit -p .`.
Expected: PASS.

- [ ] **Step 5: Commit** (with the owner's OK)

`feat(settings): one page per settings area`

---

### Task 4: Verify in the app and refresh the graph

- [ ] **Step 1: Run the targeted test set**

Run: `cd frontend && npx vitest run src/layouts src/features/dashboard src/pages/settings src/pages/pricing-cards src/features/accounting`.
Expected: all pass.

- [ ] **Step 2: Check it in the browser preview**

Use the project's launch config. Check these, with screenshots:
- The dropdowns open and close, and the state survives a reload.
- The collapsed rail pop-out lists the group's items.
- Each `/dashboards/*` page loads with no console errors.
- `/settings` lands on General.

- [ ] **Step 3: Refresh the graph**

Run `graphify update .` from the repo root.
