# Sidebar navigation restructure — design

Date: 2026-12-12 · Branch: `develop` · Size: one project, three parts.

## Why

The sidebar is a flat list with label-only headings. The dashboard is one
long page with 11 sections, and settings is one long page with 9 panels.
The owner wants the sidebar to work like a big ERP: groups that open as
dropdowns, a separate dashboard for each area, and settings split up the
same way.

## Goals

- Every sidebar group is a dropdown (for example, Sales opens Sales Orders,
  Returns and Barcode Scanner).
- One **Dashboards** dropdown that lists a separate dashboard page for each
  area.
- One **Settings** dropdown that lists a separate page for each settings
  area.
- Every existing page can be reached from the sidebar.

## Non-goals

- No new dashboard widgets or backend endpoints. A Finance dashboard is
  left for later.
- No change to role rules beyond removing one role check that does nothing.
- No change to the mobile app.

## Anti-goals

- A change to navigation must never make a hidden route visible to the
  wrong role.
- Old links and bookmarks must not break: `/`, `/settings` and
  `/pricing-cards/*` keep working.

## Sidebar tree (decided)

```
Dashboards ▾   Overview (/) · Sales · Customers · Suppliers · Inventory · After-Sales
Sales ▾        Sales Orders · Returns · Barcode Scanner
Customers ▾    Customers · Transactions · Receivables · Deposits
Suppliers ▾    Suppliers · Bills & Payments · Receiving
Inventory ▾    Products · Brands · Categories · Stock Levels · Transfers ·
               Place Stock · Price Rules · Labels
Finance ▾      Funds box · Expenses · Cheques · Currency Exchanges · Accounting (admin)
After-Sales ▾  Repairs & Warranty
Reports
Settings ▾     General · Branches · Price Cards · Phone Sync ·
               Backup & Maintenance · Updates · Diagnostics   (admin; employees see Updates only)
```

## Approaches considered

- **Dashboards:** (a) one Dashboards dropdown, (b) a dashboard item inside
  each module, (c) tabs on one page. **Picked (a), the owner's choice.**
  (c) was dropped because tabs can't each have their own sidebar link or
  bookmark.
- **Settings:** (a) one Settings dropdown with a page per area,
  (b) a single page with in-page tabs. **Picked (a), the owner's choice.**

## How it works (builder's calls, open to correction)

- **Data model:** in `navigation.ts`, a group can hold items. Single links
  such as Reports stay as plain items. Role filtering stays in
  `isItemVisible`. A group is hidden when the user can see none of its
  items.
- **Dropdowns:**
  - The group that holds the current route opens automatically.
  - Whether each group is open is saved in `localStorage`.
  - A chevron shows the state, and the header uses `aria-expanded`.
  - In the collapsed icon rail, clicking a group icon opens a pop-out
    menu with that group's items.
- **Badges:** item badges stay as they are. A closed group shows the total
  of its items' badges.
- **Dashboard pages:**
  - Overview stays at `/` with the today rail, KPIs, cheque alerts,
    alerts, quick actions, branches and activity.
  - The others live at `/dashboards/{sales,customers,suppliers,inventory,service}`:
    - Sales: sales chart, sales analytics, month-end
    - Customers: customer analytics
    - Suppliers: supplier analytics
    - Inventory: inventory cards and product analytics
    - Service: service analytics
  - They reuse the existing section components, the filter bar and the
    error boundaries.
  - Each page fetches only its own queries.
- **Settings pages:**
  - Each area gets its own route: `/settings/general` (business, tax,
    exchange rate), `/settings/branches`, `/settings/price-cards`,
    `/settings/sync`, `/settings/backup` (backup and maintenance),
    `/settings/updates` and `/settings/diagnostics`.
  - Each page reuses the existing panels unchanged.
  - `/settings` redirects to General for admins and to Updates for
    everyone else.
  - **Price Cards keeps its own `/pricing-cards/*` URLs.** They were moved
    out of Settings on purpose in v2.1.0, and other pages link to them.
    The Settings dropdown simply links to `/pricing-cards`, and the old
    `settings/pricing-cards/*` redirects stay as they are.
- **Active link:** only the closest-matching item is highlighted. This
  stops `/inventory/transfers` from also lighting up Stock Levels.
- **Clean-up:** remove the role check on Funds box that allows all three
  roles anyway.

## Order of work

1. Change the nav data model, add the dropdown sidebar and the missing
   links, and update `Sidebar.test.tsx`.
2. Split the dashboard into pages and add the routes.
3. Split settings into pages, add the redirects and update
   `SettingsPage.test.tsx`.
4. Run targeted tests and `graphify update .`, then check it in the app.

## Left to the builder

The exact icons, the pop-out menu styling (following the Aurora look), and
the Arabic labels for new items. Arabic labels follow the existing
terminology.
