# Mobile UI rebuild: plan (v2, screen structure first)

**Date:** 2026-11-28 · **Branch:** `feature/mobile-redesign`
**Replaces:** v1 of this file and `docs/superpowers/specs/2026-11-28-mobile-redesign-design.md`.

**Owner's direction (2026-11-28):** colour and font changes are not the redesign. The redesign is **how customers, stock, suppliers and reports appear and work**: what is on each screen, in what order, how lists read, how details open, and how actions are reached. Combine the reference kits with our own UI to get the best result.

Rules that do not change:
- same features and the same data and endpoints as the PC (no second money answer)
- the same permissions (`src/permissions/can.ts`)
- every phase ships over the air (OTA)

---

## 1. Why the current screens fail (from the code)

| Area | Today | Problem |
|---|---|---|
| Customers tab (`app/(tabs)/sell/index.tsx`) | Receivables card, then 4 action tiles, then a search box, then the list | You scroll past actions to reach the people. There are no filters, so you can't say "show me who is late". |
| Customer row | Name / phone + tier on 2 lines / balance | The phone number takes the space where status should be. The row never says *why* a customer matters (late? due soon?). |
| Customer profile (`CustomerDetailScreen.tsx`) | Hero, then 5 tiles, then a **Contact** card, then an **Account balance** card with **11 label/value rows**, then a Debts list of cards (4 fields each), then a Plans list of cards (4 fields each) | A field dump. The owner reads 30+ labels to answer "how much, how late, what's next". |
| Products (`ProductListScreen.tsx`) | Stock actions, search, **Brand dropdown**, **Category dropdown**, then the list | Four controls before the first product. The row says "12 in shared stock" as text, with no status at a glance. |
| Product detail | Photo, then a **Prices** card (6 rows), a **Product** card (4 rows), a **Stock** card (3 rows), then movements as **cards with 4 fields each** | VAT maths is shown as equal-weight rows. Movements take a full card each, so you see 2 per screen. |
| Supplier detail | Name, then an Account card (5 rows), a Contact card (3 rows), then 3 link rows that leave the page | The supplier's own purchases, bills and statement are one level deeper, away from the balance. |
| Reports list | Flat list of 20+ reports with a description each | No grouping and no numbers. It is a menu of names. |
| Report detail | Range filter, then a recursive field dump (`RecordFields`), then a table | The summary is labels, not figures. No chart. Table rows don't open anything. |

**Root cause:** every screen is built from the same two parts, `Card` + `Field` (label/value) and `QuickGrid`. Fixing that means **new screen patterns**, not new colours.

---

## 2. What the references teach (structure only)

Sources:
- Store Management kit (Gumroad)
- Stockify (Contra)
- Store Inventory Dashboard (Dribbble)
- SalesPro POS kit (CodeCanyon)
- Tuts+ free banking kit
- Mini Finance kit (Figma forum)
- Fonio (Contra)
- React Native Reusables
- gluestack dashboard app
- gluestack Pro
- Expo + NativeWind theming
- Shopify POS UI guide

Most listings show screen names and descriptions, not pixels. The patterns below are the ones that recur.

| Pattern | Seen in | We use it for |
|---|---|---|
| **KPI strip on top of every hub**: 2–4 small figures, each one a filter | Fonio, Store Mgmt, product-management app, SalesPro dashboard, gluestack Pro | Customers, Stock, Suppliers hubs |
| **Status chips + filter sheet** instead of dropdowns; search stays on top | Fonio (filter sheet: category, status, period), product-management app (stock-status sheet with Clear/Apply) | All lists |
| **Status in the row**: coloured stock label (Full / Limited / Out), due status | product-management app, SalesPro "Due list" | Customer rows, product rows |
| **Profile = identity + money + actions + sections in place**: history, spend, notes and tags on one page | Shopify POS customer profile and blocks, Fonio card detail (action buttons under the hero) | Customer and supplier profiles |
| **Due ledger and collection as their own flow** | SalesPro (Due list, Due user ledger, Due collection) | Receivables and Take payment |
| **Purchases / invoices / returns as sub-lists of a supplier** | SalesPro | Supplier profile tabs |
| **Reports = grouped list + headline chart + table** | Fonio (income/expense, monthly chart), SalesPro (Loss/Profit, Due, Stock reports, dashboard charts) | Reports hub and detail |
| **Smart grid of action tiles**, launcher-only (tiles open a sheet or screen and never do work themselves) | Shopify POS | Home quick actions |
| **Bottom sheets for quick create, filter and confirm** | Fonio, gluestack Pro, Shopify modals | Filters, quick actions, scan results |
| **Segmented tabs for sibling views** | product-management app (Products / Collections / Suppliers), gluestack Tabs | Profile tabs, period pills |
| **Scan as a first-class entry** | Stockify | Raised Scan tab, scan field in Stock search |

**Components we can lean on** (React Native Reusables / gluestack shape, rebuilt on our NativeWind 4):
- Tabs
- Accordion / Collapsible
- Progress
- Select
- Dialog / Sheet
- Skeleton
- Toggle group

We take patterns, not code. Their bottom-sheet and swipe gestures need `react-native-gesture-handler` (an APK). We get the same result with a tap sheet plus long-press, OTA.

---

## 3. App-wide patterns (the new building blocks)

Every area screen is made from these four layouts. No more `Card` + `Field` dumps.

### 3.1 Hub layout (Customers, Stock, Suppliers)
```
┌──────────────────────────────────┐
│ Customers                 🔍  ⋯  │  title + search icon + menu (sheet)
│ ┌────────┐┌────────┐┌────────┐   │  KPI strip: each tile = a filter
│ │$48,210 ││$9,340  ││$2,100  │   │
│ │Owed    ││Overdue ││This wk │   │
│ └────────┘└────────┘└────────┘   │
│ [All][Late 52][Due soon][Prepaid]│  status chips (counts) · ⚙ filter sheet
│ 🔍 Name or phone                  │  sticky when scrolling
│ ─────────────────────────────────│
│ (R) Rami Haddad        $1,250 ●  │  rows (§3.2)
│ ...                              │
│                      [+ New] FAB │  one primary create action
└──────────────────────────────────┘
```
- Actions that used to be tiles above the list move to a **FAB** (the main create action) and the **⋯ menu sheet** (the rest).
- Tapping a KPI tile applies its filter and highlights the matching chip.
- Brand, category, branch and sort go in the **filter sheet**, with active filters shown as removable chips.

### 3.2 Row anatomy (one component, three variants)
```
(avatar/photo)  Primary name                     Amount / Qty
                one meta line (why it matters)   status pill
```
- Exactly 2 lines. The meta line is chosen by status, not fixed: "3 late · since 2 Oct", "Due 30 Nov", "Last paid 12 Nov".
- **Long-press** opens a quick-action sheet: Pay, Call, WhatsApp, Statement for customers; Adjust, Count, Print label for products.
- Arabic names render RTL inside the row. Amounts always use tabular numerals on the right.

### 3.3 Profile layout (customer, supplier, product)
```
┌──────────────────────────────────┐
│ ←                        ⋯       │
│ (R)  Rami Haddad                 │  identity: avatar, name, chips
│      Barja · 📞 · WhatsApp       │  contact as icons, not a card
│                                  │
│  $1,250  owed                    │  money hero
│  ████████▓▓▓░░  overdue · plans  │  breakdown bar (one bar, 2–4 parts)
│  [Late $400] [Next 30 Nov $150]  │  max 3 chips
│                                  │
│ (Pay) (Order) (Statement) (Prepaid) │  action row, round buttons
│ [Activity] [Plans] [Info]        │  tabs, content swaps in place
│ ...                              │
└──────────────────────────────────┘
```

### 3.4 Report layout
```
[Today][Week][Month][Custom]      sticky period pills
 $12,430 sales  ▲ 8%            headline + compare
 ┌Orders┐┌Avg┐┌Cash┐┌Credit┐    KPI tiles
 ▁▂▅▃▇▆▄  chart (bars by day / donut share)
 Table: sticky first column, tap a header to sort, tap a row to open
 that customer, product or supplier
 [PDF] [Share]                    icon buttons in the header
```

---

## 4. Area designs

### 4.1 Customers

**Hub (`sell/index`)**
- KPI strip: **Owed**, **Overdue**, **Due this week**. The data comes from the existing receivables summary, the same source `ReceivablesCard` uses.
- Chips: All · Late · Due soon · Prepaid · Paid up · Archived.
- Filter sheet: branch, tier, sort (balance ↓, name, last payment, oldest late).
- Row: letter avatar with a **status ring** (red late, amber due soon, none when fine), name, a status-driven meta line, and the balance on the right (red when overdue).
  - The phone number moves to the long-press sheet and the profile.
- FAB: **Take payment**.
- ⋯ menu: New order, Orders, Prepaid, Receivables, Customer reports.
- The current tiles above the list are removed.

**Profile (`sell/customer/[id]`)**: the 11-row balance card becomes:
- Hero: **Balance due**, with one breakdown bar for *single debts / installment plans / overdue / deposits held*.
- Chips: overdue amount, next due date and amount, last payment.
- Action row: Pay · New order · Statement · Prepaid (admin). Call and WhatsApp sit as icons in the header.
- Tabs:
  - **Activity**: one timeline of debts, payments and orders. Each entry is one line with the amount on the right, grouped by month.
  - **Plans**: each installment plan as a row with a **progress bar** ("4 of 12 paid · next 30 Nov $150") and a status pill. Tap opens the plan.
  - **Info**: branch, phone, address, notes, as compact rows.
- Debts and plans are no longer cards of 4 fields. Each one is a single row with progress.

**Statement**:
- Month-grouped ledger with sticky month headers and a running balance in the right column.
- Opening and closing balance pinned at the top and bottom.
- PDF and Share in the header.

**Receivables**:
- Aging bar (0–30 · 31–60 · 61–90 · 90+, from the existing `receivables-aging` report). Tapping a bucket filters the list below.
- Same row component.

**Orders / Payments / Receipt**:
- Orders list: the same hub layout (KPI: today, this week, unpaid; chips by status).
- Order detail: header (customer, date, status), total hero, line items as product rows (photo, qty × price), payments as timeline rows, docked action.
- Payment flow: pick the customer (search sheet), a big amount field with USD/LBP pills, how the payment is split across debts, a review sheet, then confirm.
- Receipt: a "paper" card with Share and Print.

**Prepaid**:
- List with chips (Waiting · Ready · Converted). Each row shows the deposit paid against the item price as a progress bar.

### 4.2 Stock

**Hub (`stock/index`)**
- KPI strip: **Low**, **Out**, **Stock value** (admin only, from the `inventory-valuation` report figure). Each is a filter.
- The search field has a **scan button inside it**. Scanning a barcode jumps to the product.
- Chips: All · Low · Out · Not tracked.
- Filter sheet: Brand, Category, sort. These replace the two dropdowns.
- **List / Grid toggle**:
  - List row: photo 48, name, SKU on the meta line, a stock pill (`12` green / `2 low` amber / `Out` red) and the price on the right.
  - Grid: 2-up photo cards (3-up on wide screens) with price and stock pill, for browsing.
- FAB: **Scan**. ⋯ menu: Count, Receive, Low-stock report.
- `StockActions` tiles above the list are removed.

**Product (`stock/product/[id]`)**
- Photo header, full width, tap to zoom.
- Name, then a **price hero** (cash price incl. VAT).
  - Chips: installment price, monthly payment.
  - "Price breakdown" collapsible: ex-VAT, VAT, currency. Hidden by default.
- Stock block: big quantity with a status pill and a **gauge bar** against the reorder level.
- Action row: Adjust · Count · Receive · Print label.
- Movements: a timeline of **one-line rows**, such as "+5 Received · 12 Nov · 18→23", with the reason on tap. This replaces the 4-field cards and fits 6–8 per screen instead of 2.
- Info collapsible: brand, category, barcode, status, notes.

**Scanner flows (Price check / Count / Receive / Adjust)**
- A full-screen camera with a scan frame. The result slides up as a **sheet**:
  - **Price check**: photo, price hero, stock pill, docked **Scan next**. The camera stays live behind the sheet.
  - **Count / Receive**: product, a big qty stepper (±1, typed entry), Add. A **session bar** at the bottom shows "14 items · 63 units" and opens the session list to review and edit before submit.
  - **Adjust**: current qty → new qty with the difference shown (+/−), a reason as chips, then confirm.
- Targets are at least 56 dp for gloved hands. Scanning gives a sound or visual flash (haptics later with the APK).

### 4.3 Suppliers

**Hub (`suppliers/index`)**
- KPI strip: **We owe**, **Paid this month**, **Unsent bills** (outbox). Each opens its view.
- Chips: All · We owe · Credit · Archived.
- Row: initials, name, company or last purchase date on the meta line, and the balance on the right (amber when we owe, green when we hold credit).
- FAB: **Pay supplier**.
- ⋯ menu: Bill photo, Bills inbox, Pending bills, Supplier reports.

**Profile (`suppliers/detail/[id]`)**: the 3 link rows that left the page become tabs.
- Hero: **We owe** (or **Credit in our favour**), with a breakdown bar of *billed / paid / credits*.
- Action row: Pay · Bill photo · Call · Statement PDF.
- Tabs:
  - **Purchases**: rows with date, item count and total; tap for detail.
  - **Bills**: a **photo-thumbnail grid** with status badges (sent / pending / matched).
  - **Statement**: month-grouped ledger with a running balance, the same component as the customer statement.
  - **Info**: company, phone, email, branch, notes.
- The existing `detail/[id]/purchases|bills|statement` routes stay working and open the matching tab.

**Bills inbox / Pending bills**:
- A thumbnail grid grouped by status.
- Tap opens a full-screen preview with a docked action: Match, Retry or Delete.

### 4.4 Reports

**Hub (`more/reports`)**
- **Pinned** row on top: the owner's 4 most-used reports as tiles with a **live headline figure**, using existing first figures (`cloud-figures` FIRST_FIGURES) where they exist and the name only otherwise.
- **Grouped sections** replace the flat list. Each section is a horizontal row of tiles, and descriptions are removed (still available as an (i) in the report):
  - **Sales**: Sales summary, by product, by customer, gross profit, monthly review.
  - **Money**: cash flow, customer payments.
  - **Customers**: receivables aging, did not pay, paid, debts, new customers, financial integrity.
  - **Suppliers**: paid, not paid, products bought, cost changes.
  - **Stock**: valuation, low stock & reorder.
- Search stays, as an icon that opens the search field.
- **Reports also live in context**: each hub's ⋯ menu lists its own reports (Customers → aging, not paid, debts; Stock → valuation, low stock; Suppliers → paid, not paid).

**Report detail (`more/report/[id]`)**: the §3.4 layout.
- Period pills replace the range form. **Custom** opens a date sheet.
- The summary is built from `summaryFor` and shows as a **headline + up to 4 KPI tiles**. This replaces the recursive `RecordFields` dump.
- **One chart per report**, SVG, no new library:
  - bars by day/month for sales, cash flow and payments
  - donut share for by-product, by-customer and valuation
  - aging bars for receivables
  - none for list-type reports
- Table:
  - sticky first column, tap a header to sort, zebra rows
  - **tap a row to drill down** to the customer, product or supplier profile
  - totals row pinned at the bottom
- PDF export and Share move to header icons.

### 4.5 Home and shell (only what these areas need)

- **Home** becomes the cross-area front page:
  - money hero (Customers owe)
  - a **"Needs attention" feed**: late customers, low/out stock, unsent bills, items waiting for the PC. Each item is one row that opens a filtered hub.
  - pinned reports
  - the Shopify-style action grid of launchers only
- **Tabs** stay: Home · Customers · [Scan] · Stock · Suppliers. Reports stays reachable from Home, the hubs and More.

---

## 5. Look (secondary, kept short)

The look serves the structure, so it stays simple:
- flat surfaces with hairline borders
- large radii, pill chips and buttons
- status colour used only for meaning: green money in, amber attention, red late
- the logo blue for primary actions
- Plus Jakarta Sans with tabular numbers

Dark is a true near-black, in the spirit of the gluestack Pro reference. Light stays the default until every area is done. The theme plumbing from the uncommitted work (`src/theme/palette.ts`, `ThemeProvider.tsx`) is kept. No further colour or font work is planned until the structure ships.

---

## 6. Build order (each phase ships OTA and is checked in the browser preview)

**Phase 0: Pattern kit (no screen changes yet)**
- Build `HubScreen`, `KpiStrip`, `StatusChips` + `FilterSheet`, `EntityRow` (customer, product, supplier variants with long-press sheet), `ProfileHeader` + `MoneyHero` + `BreakdownBar`, `ActionRow`, `Tabs`, `Timeline` (month-grouped, running balance), `ProgressRow`, `ThumbGrid`, `ScanSheet` + `SessionBar`, `ReportChart` (bars, donut, aging), and the upgraded `ReportTable` (sticky column, sort, drill-down, totals).
- Show every piece in the Design preview screen with real-shaped sample data: long Arabic names, $0, huge amounts, empty, loading, error.
- Responsive rules: KPI strip 3-up, or a horizontal scroll under 360 dp; grids 2-up/3-up by width; hero figures auto-shrink; checked at 1.3× font.

**Order decided by the owner (2026-11-28): Home first, then Customers.** Phase 0 builds only the kit pieces that Home and Customers need: `KpiStrip`, `StatusChips` + `FilterSheet`, `EntityRow` (customer variant), `ProfileHeader` + `MoneyHero` + `BreakdownBar`, `ActionRow`, `Tabs`, `Timeline`, `ProgressRow`. The other pieces are built in the phase that first uses them.

**Phase 1: Home** (§4.5):
- money hero (Customers owe)
- **"Needs attention" feed**: late customers, low/out stock, unsent bills, items waiting for the PC. Each row opens the matching hub or list, filtered.
- launcher action grid (opens screens only)
- pinned reports strip (fixed picks until the reports hub exists)

**Phase 2: Customers**: hub, profile, statement, receivables, orders, order, payment, receipt, prepaid.

**Phase 3: Stock**: hub (list/grid), product, price check, count, receive, adjust.

**Phase 4: Suppliers**: hub, profile with tabs, bills inbox, pending bills, pay, bill photo.

**Phase 5: Reports and clean-up**:
- reports hub, report detail with chart and drill-down
- remove `ReadUI` `Card`/`Field`, `QuickGrid` and the legacy styles

**Working split:** this planning session owns this file and reviews each phase. A separate implementation session builds one phase at a time and stops after each phase for review.

**A screen is done only when:**
- it uses only the pattern kit, with no `Card`+`Field` dumps
- no screen text is longer than 6 words except errors
- it is checked at 360, 412 and 600 dp and at 1.3× font
- its targeted tests pass

The full `test:ci` runs only before merging a phase.

---

## 7. Data checks before building (no new endpoints assumed)

These designs use data the app already loads. Verify each item before its phase, and drop or defer it if the data isn't there. Never compute money on the phone.
1. **Customer list status** (late / due soon / last paid): does `listCustomers(..., include: 'financial')` return overdue and next-due per customer? If not, the row shows the tier only until the PC adds it.
2. **Customer Activity timeline**: debts and plans come from `getCustomerFinancial`. Are payments and orders per customer available on the phone API? If not, Activity starts as debts + plans only.
3. **KPI "Due this week"** and **"Paid this month"** (suppliers): from existing report endpoints, or deferred.
4. **Stock value KPI**: from the `inventory-valuation` report summary (admin only).
5. **Report charts**: only where the report already returns a series. No client-side re-aggregation of money.

## 8. Open decisions (owner)

1. **Sequence:** Customers first, as planned, or Stock first (staff use it most at the counter)?
2. **Swipe actions** on rows (swipe to pay or call) need one APK with gesture-handler. Is long-press enough for now?
3. **Pinned reports:** the owner picks them, or the app auto-pins the most opened?
