# 04 · Catalog, inventory and warehouses

[Master plan](../README.md) · Previous [Users, permissions, settings and access](../03-system/README.md) · Next [Customers, sales documents and returns](../05-sales/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 01–03  
**Existing touchpoints** [frontend/src/pages/products](../../../frontend/src/pages/products) · [frontend/src/pages/inventory](../../../frontend/src/pages/inventory) · [frontend/src/pages/suppliers/SuppliersPage.tsx](../../../frontend/src/pages/suppliers/SuppliersPage.tsx) · [backend/src/features/service/products](../../../backend/src/features/service/products) · [backend/src/features/inventory](../../../backend/src/features/inventory) · [backend/src/features/stock-transfers](../../../backend/src/features/stock-transfers) · [backend/src/features/suppliers](../../../backend/src/features/suppliers)
**Regression anchor** [backend/src/app-branch-scope-meta.test.ts](../../../backend/src/app-branch-scope-meta.test.ts)

Use Product, ProductExternalIdentifier, ProductImage and Category through ProductsService. ProductBranchStock is authoritative for physical stock in each branch. BranchStockService manages quantities, StockTransfersService handles existing StockTransfer and StockTransferLine records, and StockMovement retains history. Use applyInventoryCost for one weighted average per product across all branches. No sales-tax input, output VAT or VAT return. Both purchase entry modes in 06 feed VAT-inclusive cost.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Product, cost-missing flag, category, brand, unit, supplier and stock read/write changes | Synced | Allowed | Now |
| Existing interbranch transfer and history projection | Synced | Denied on transfer routes | Now via existing sync |
| Warehouse, capacity, allocations, stock exceptions and authorized sale source reads | Synced | Allowed | Now |
| Inventory dashboard, history PDF, smart import review and exports | PC-only | Denied | Desktop |

**Staff phone impact.** Product visibility, pricing permissions and branch quantities affect synced records. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.


Work through the sessions below in order. Apply the [checkpoint rules](../README.md#delivery-rules) to each change.

## B04A · Catalog and immediate creation

**Checklist**

- [ ] 024–027. Above the product table show Total Products, In Stock, Low Stock and No Stock for the same scope. Display code, image and product, SKU, category, brand, unit, quantity, status, selling price, purchase price and action. Detail modal shows last update, margin, both prices, classification, quantity and description. Respect cost access in every representation.
- [ ] 203–204. Use breadcrumb and cancel/save header. Left column holds basic name, SKU, barcode, category, brand and description, then selling and cost price, quantity, unit and reorder level. Right column holds upload and live status. Reuse current import, images, identifiers, pricing and label flows. Treat opening quantity as a stock event. Route subsequent corrections to adjustment.
- [ ] Provide searchable category with slug, brand and unit with short name masters. Show usage counts and active state. Use matching create and populated edit dialogs. Normalize existing values before enforcing uniqueness. Retain inactive references on old products.
- [ ] Only ADMIN and ACCOUNTANT add products. They go live immediately, without draft or review. Employees see “ask an admin”. Only ADMIN can edit or set pricing. Hide restricted inputs and reject forged prices.

**Pass when** A SKU added by an accountant is immediately searchable from POS and phone. The server refuses product creation by an employee. Only an admin can edit or reprice it. No sales tax field appears.

**Targeted tests** products-create-role-db.integration.test.ts, categories-db.integration.test.ts and sync-db.integration.test.ts.

Additional captures · [13 products](../../../dream%20erp%20references/13-products.png)

| Full page | Related dialogs and drawers |
|---|---|
| [024 products](../../../dream%20erp%20references/full-crawl/pages/024-products.png) | [product details modal](../../../dream%20erp%20references/full-crawl/modals/024-products--product-details-modal.png) |
| [025 categories](../../../dream%20erp%20references/full-crawl/pages/025-categories.png) | [add category modal](../../../dream%20erp%20references/full-crawl/modals/025-categories--add-category-modal.png) · [edit categories modal](../../../dream%20erp%20references/full-crawl/modals/025-categories--edit-categories-modal.png) |
| [026 brands](../../../dream%20erp%20references/full-crawl/pages/026-brands.png) | [add brand modal](../../../dream%20erp%20references/full-crawl/modals/026-brands--add-brand-modal.png) · [edit brands modal](../../../dream%20erp%20references/full-crawl/modals/026-brands--edit-brands-modal.png) |
| [027 units](../../../dream%20erp%20references/full-crawl/pages/027-units.png) | [add unit modal](../../../dream%20erp%20references/full-crawl/modals/027-units--add-unit-modal.png) · [edit units modal](../../../dream%20erp%20references/full-crawl/modals/027-units--edit-units-modal.png) |
| [203 add product](../../../dream%20erp%20references/full-crawl/pages/203-add-product.png) | — |
| [204 edit product](../../../dream%20erp%20references/full-crawl/pages/204-edit-product.png) | — |

## B04B · Branch inventory and adjustments

**Checklist**

- [ ] List supplier, email, phone, country and status with create and edit. Keep branch quantity separate from item metadata.
- [ ] 028 and 031. Show inventory by code, product, SKU, branch, quantity, brand and unit. Keep management focused on product, SKU, branch, quantity, last update and state. Reuse product, branch and quantity dialogs. History shows product and code above dated rows with unit, signed change, resulting balance and reason, plus PDF, print and pagination. The signed quantities pictured under Purchase Price need a quantity label.
- [ ] Show current, difference, updated quantity, reason and adjustment date by product, SKU and branch. Reconcile reported shortages through B04D, preserve history and correct mistakes by reversal. Never allow negative sellable stock.

**Pass when** An adjustment from 12 by −2 leaves 10 in only that branch. Check history, zero and low stock, hidden cost and duplicate submission.

**Targeted tests** branch-stock-db.integration.test.ts, branch-stock-writers-db.integration.test.ts and branch-stock-sync-db.integration.test.ts.

Additional captures · [10 inventory](../../../dream%20erp%20references/10-inventory.png)

| Full page | Related dialogs and drawers |
|---|---|
| [028 inventory](../../../dream%20erp%20references/full-crawl/pages/028-inventory.png) | [add inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--add-inventory-modal.png) · [edit inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--edit-inventory-modal.png) · [history inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--history-inventory-modal.png) |
| [029 suppliers](../../../dream%20erp%20references/full-crawl/pages/029-suppliers.png) | [add supplier modal](../../../dream%20erp%20references/full-crawl/modals/029-suppliers--add-supplier-modal.png) · [edit supplier modal](../../../dream%20erp%20references/full-crawl/modals/029-suppliers--edit-supplier-modal.png) |
| [031 manage stock](../../../dream%20erp%20references/full-crawl/pages/031-manage-stock.png) | [add stock modal](../../../dream%20erp%20references/full-crawl/modals/031-manage-stock--add-stock-modal.png) · [edit stock modal](../../../dream%20erp%20references/full-crawl/modals/031-manage-stock--edit-stock-modal.png) |
| [032 stock adjustment](../../../dream%20erp%20references/full-crawl/pages/032-stock-adjustment.png) | [add adj modal](../../../dream%20erp%20references/full-crawl/modals/032-stock-adjustment--add-adj-modal.png) · [edit adj modal](../../../dream%20erp%20references/full-crawl/modals/032-stock-adjustment--edit-adj-modal.png) |

## B04C · Warehouses, transfers and overview

**Owner decision, 2026-12-23.** A warehouse is not a branch. It is a storage place inside one branch, and its stock counts in that branch's total. Never set one up as a Branch record. New Sale still assumes the warehouse is a branch (`backend/src/features/sales/new-sale/new-sale.service.ts` and `new-sale.validator.ts`, and the wording in `NewSalePage.tsx`); correct that in B04C1.

**Owner decision, 2026-12-25. High priority.** Build the warehouse right after A13, from screens to logic, on the PC and the phone. It does not wait for the rest of Stage A or for B04A and B04B. It is split into four sessions; the fourth stays in its original place.

| Session | Scope | When |
|---|---|---|
| **B04C1** | Logic: warehouse records inside a branch, quantity per warehouse, moves, every stock writer, New Sale source, sync and gateway | After A13 is merged |
| **B04C2** | PC: Warehouse page under Inventory, stock by place, moves, receiving, place in New Sale, returns and adjustments | After B04C1 |
| **B04C3** | Phone: stock by place, moves, receiving where the phone has it, New Sale source, offline replay | After B04C2 |
| **B04C4** | Interbranch transfer display, capacity rings, sparklines and overview | Stage B, after B04B |

**Proposed design, to confirm with the owner before B04C1**

- The branch total stays the authority. Only warehouse quantities are stored. Shop floor = branch total − its warehouses, so existing stock starts on the shop floor, nothing has to be split first, and a branch without a warehouse works as today.
- No warehouse quantity goes below zero, and warehouses never add up to more than the branch total.
- A move between shop floor and warehouse changes no branch total, cost or accounting entry, and keeps a history with who and when.
- Every stock writer names a place: receiving, sale, return, adjustment, count, transfer out and in, missing stock, import. The default is the shop floor.
- **Owner decision, 2026-12-25: the seller chooses.** When the shop floor does not have enough, New Sale never takes from the warehouse by itself. It shows what each place holds and the seller picks the place, on the PC and the phone. The server refuses a sale whose chosen place is short.
- **Owner decision, 2026-12-25: all staff may move stock** between the shop floor and a warehouse in their own branch, on the PC and the phone, with no approval step. Creating and editing warehouses is admin only (suggested to the owner, who did not object).

**Release order.** The PC update goes first, because the phone needs its new routes. The phone update needs the owner's separate go-ahead. Older phones must keep working and see the branch total.

**B04C1 built, 2026-12-25.** Logic only, no new screen on the PC or the phone.

- Added: warehouses inside a branch (name, contact, phone, optional capacity, on/off), quantity per warehouse, moves with history, routes under `/api/v1/inventory/warehouses`, an optional warehouse on every stock writer and New Sale line, phone sync records (`warehouse`, `warehouse_stock`, `warehouse_move`), the queued phone action `warehouse.move`, and a maintenance check that warehouses never exceed their branch. One migration that only adds.
- The live relay does not need a deploy. Older phones ignore the new records and keep seeing branch totals.

Choices made where an action names no place or a place is short:

- Nothing comes out of a warehouse unless it is named. Sale, manual removal, damage, Missing report and transfer send use the shop floor. If the floor holds too little, the whole action is refused and the message lists what each place holds.
- A count with no warehouse counts the whole branch, as before. It changes the shop floor and is refused below what the warehouses hold. A count or import that names a warehouse counts that warehouse only.
- Voiding a receiving and reversing a return take the goods from the place they were put in, and are refused if they have since moved.
- Cancelling a sale or a sent transfer gives the goods back to the place they left. A customer return, a repaired unit and a received transfer go to the shop floor unless a warehouse is named. If the original warehouse has been switched off, goods go to the shop floor.
- An older phone that sends a sale, transfer or report while the floor is short gets a failed action with the same message.
- A return request that names a warehouse is checked when it is made. If the warehouse is switched off before approval, the goods go to the shop floor.
- A warehouse name is unique in its branch, whatever the capital letters.
- Capacity is information only. Going over it is not refused.
- A sale from another branch that is later cancelled stays on the selling branch's shop floor, as before.

Left for B04C2 and B04C3: every screen, showing places in existing lists, and sending a warehouse from the pages and the phone. Putting a repaired unit into a warehouse is not yet a phone action.

Not checked: the live or any real relay, a real phone, the running app, speed with a large catalogue, the migration on a copy of the shop's data, and the full test suite. No test names a warehouse in the product import or when placing old unassigned stock.

**B04C2 built, 2026-12-25.** PC screens only; the phone app is unchanged.

- Added: Inventory > Warehouses (list, admin Add and Edit, a warehouse's products and move history), the Move stock dialog for all staff, Shop floor and warehouses under each branch total, and one shared place choice on every stock screen, including New Sale with a "Split into two lines" button. History and documents name the warehouse used.
- Server: small additive reads (warehouse names) and `isActive` when creating a warehouse. No new migration.
- A branch without a warehouse looks and sends as before.

Choices made:

- A count starts on "Whole branch"; every other change starts on the shop floor.
- Opening counts done as a batch, and product import, use one place for the whole batch or file.
- The warehouse list keeps its filters in the browser link.

Left for B04C3: everything on the phone. Left for B04C4: capacity rings, sparklines, overview and the transfer display.

Not checked: the installed app, a real phone or relay, the shop's data, speed with a large catalogue, a staff sign-in in the browser (tests only) and the full test suite. The browser look covered the warehouse page, one warehouse, the move dialog and New Sale with made-up data.

**B04C2 reviewed, 2026-12-25.** Five faults fixed:

- Product import with a warehouse chosen showed the file's figure as the new branch total. It now shows the warehouse and the branch (10 → 12, Store A 2 → 4), and refuses if stock was moved in or out of that warehouse since the file was read.
- The paid quick sale in Scanner Hub lets the seller choose the place. When no single place holds enough it points to New Sale, which can split the line.
- A transfer or an order's stock deduction that no single place can cover now says to bring the stock together with Move stock.
- The return approvals page and the approve window name the requested warehouse, and say when it is switched off and the goods will go to the shop floor.
- A whole-branch count below what the warehouses hold says to count the warehouse first.

**B04C3 built, 2026-12-25.** The warehouse on the phone. Not yet reviewed, not published.

- **Stock by place** on the product screen, lookup, price check: shop floor and each warehouse under the branch total. A branch without a warehouse looks as before.
- **Warehouses screen** for all staff (Stock tab): list, one warehouse with its products, search and recent moves. **Move stock** for all staff works offline; each move has one id. A waiting or refused move shows on the Move screen.
- **Place choice** (default Shop floor) on New Sale lines, receiving, supplier invoice with received stock, add/remove stock, count, transfer send and receive, customer return (sellable items), Missing and Not sellable. An action sends a warehouse only when one was chosen. Return approvals show the warehouse asked for.
- **Choices made:** creating and editing a warehouse is offered only to an admin phone connected to the PC on shop Wi-Fi; there is no offline action for it. That admin also sees the Warehouses tile before the branch has any warehouse. A transfer saved as a draft keeps no place; it is chosen when sending. Phone figures are those of the last sync and are not lowered by the phone's own unsent actions, the same as branch stock today.
- **PC changes that go out with it:** a queued "create and send" transfer can name places by product (`stock-transfers.routes.ts`, `stock-transfers.service.ts`, `worker-actions.ts`), and a return request sent to phones names the warehouse asked for (`sales-return-records.ts`). No migration, no relay deploy.
- **Delivery:** update the PC first. The phone part is JavaScript only, so an over-the-air update is enough; no new app file is needed. A phone updated before the PC has its queued send with places refused.
- **No re-reading needed:** the phone already stores record kinds it does not know, so warehouses received before the update appear after it.
- **Left for B04C4:** capacity rings, sparklines, overview, transfer display. Putting a repaired unit back into a warehouse stays PC only, because the phone has no such action.
- **Not checked:** no screen was looked at (no browser preview, emulator or real phone); the live relay was not used; the full test suite was not run.

**Move stock page and optional reasons built, 2026-12-28.** The two "First, before A15" items of `../RESTRICTIONS.md`. Reviewed and six faults fixed the same day, not released.

- **Move stock** is a full page (`inventory/warehouses/move`), opened from the warehouse list, a warehouse and a product. Several products move in one request (`POST /inventory/warehouses/moves/batch`, at most 200 lines): all or none, and a repeat never moves twice. `GET /inventory/warehouses/places` reads the figures of all chosen products at once. Both are closed to the phone gateway.
- **Reasons** are optional on server, PC, phone and the phone-to-PC check. Empty or missing is stored as a short automatic text. Database rules and old migrations are unchanged. Where typed text meant "I know this goes past a limit", there is now an explicit box (below-minimum price, late return, custom rate, changed bill total, credit limit). Old phones and screens that send only a reason are still accepted.
- **ERP comparison (rule 7):** looked at Dream 033 Stock Transfer and its add window, and relied on the Odoo, ERPNext and SAP Fiori checks recorded in the restrictions file. Taken: Dream's From and To side by side, one document with a product table, validate once. Left out: Dream's small window, its single product per transfer, its transfer date and Pending / In Transit statuses (a move inside a branch is immediate).
- **Query counts, 1 line against 50:** move into a new place 16 and 16, move changing existing places 18 and 18, places read 6 and 6.
- **Checked:** targeted tests for backend, PC screens, sync worker and the whole phone suite; database tests on a throwaway `homeconnect_test_phase2a`; typecheck of backend, frontend, relay and phone; the Move stock page in the browser with made-up data at 1440 px and 1024 px (empty, many lines, long names, too much stock, refused save).
- **Not checked:** the full test suite; phone screens on a phone or emulator; PC screens other than Move stock by eye; a lost connection in the real browser (covered by tests only). `inventory-cost-db` and `saved-cost-db` need the `phase2b` database and were not run. One onboarding timing test is over its 5 second limit on this laptop (about 5.4 to 6 s).
- **Known limits:** the browser Back button skips the unsaved-lines warning (as on New Sale); typed quantities are lost on reload, the chosen places and products are kept. An older PC refuses an empty note from a newer phone with a clear message, and a queued action has to be sent again. `REQUIRED_API_VERSION` was not raised; that belongs to the release.

**Checklist** (B04C1–B04C3 unless marked)

- [ ] Build 030 as optional locations inside each branch. Show name, contact, phone, creation date, capacity in pieces, used pieces, utilization and status. Match the paired add and edit dialogs. Existing units start on the shop floor. Reject unbalanced allocations. A branch without locations keeps direct branch counts. Capacity is a count of pieces, with no separate location cost pool.
- [ ] In one transaction, reconcile location quantities to ProductBranchStock on placement, receipt, deduction, reversal and transfer. Location moves leave the branch total unchanged. Never create a warehouse average cost.
- [ ] (B04C4) Reuse the existing interbranch transfer flow. Display product, SKU, source, destination, quantity, date and status. Require distinct authorized branches, positive quantity and sufficient stock.
- [ ] (B04C4) Show warehouse capacity rings, stock and value sparklines, category bars, stock levels, suppliers, value trend and recent stocks. Reuse the inventory dialog.

**Pass when** A branch of ten split six and four rejects a split of six and five. Moving one between locations leaves ten. Transferring four of ten leaves six and four with unchanged combined cost and average. Retrying has no additional effect.

**Targeted tests** stock-transfers-db.integration.test.ts, inventory-cost-db.integration.test.ts, transfers-db.integration.test.ts, branch-stock-writers-db.integration.test.ts, new-sale-db.integration.test.ts, sync-db.integration.test.ts, worker-db.integration.test.ts and mobile-api-gateway.test.ts, plus the phone's sales and stock tests in B04C3.

Additional captures · [11 inventory dashboard](../../../dream%20erp%20references/11-inventory-dashboard.png) · [12 warehouse](../../../dream%20erp%20references/12-warehouse.png)

| Full page | Related dialogs and drawers |
|---|---|
| [002 inventory dashboard](../../../dream%20erp%20references/full-crawl/pages/002-inventory-dashboard.png) | [add inventory modal](../../../dream%20erp%20references/full-crawl/modals/002-inventory-dashboard--add-inventory-modal.png) |
| [030 warehouse](../../../dream%20erp%20references/full-crawl/pages/030-warehouse.png) | [add warehouse modal](../../../dream%20erp%20references/full-crawl/modals/030-warehouse--add-warehouse-modal.png) · [edit warehouse modal](../../../dream%20erp%20references/full-crawl/modals/030-warehouse--edit-warehouse-modal.png) |
| [033 stock transfer](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) | [add transfer modal](../../../dream%20erp%20references/full-crawl/modals/033-stock-transfer--add-transfer-modal.png) · [edit transfer modal](../../../dream%20erp%20references/full-crawl/modals/033-stock-transfer--edit-transfer-modal.png) |

## B04D · M9 stock exceptions

**Checklist**

**Shipped in 2.10.0** on PC and phone. Check each point below and build only what is missing.

- [ ] Provide per-product and branch lists for count correction, Waiting for stock, Not sellable and Missing – to check. Show reporter, time, reason, state and admin-only cost. Count corrections and transfers use existing services. Waiting lines feed purchasing without negative sellable stock.
- [ ] Keep unsellable units owned until returned to sale or written off. A staff missing report removes counted units once. Only admins close with a reason and an outcome of found, late invoice or loss. Never delete history. Flag unresolved rows red after seven days on the admin dashboard.

**Pass when** A missing unit cannot sell twice. Found restores it once. A late invoice consumes the existing deduction. Loss posts once. Out-of-stock demand reaches purchasing with zero negative balances.

**Targeted tests** branch-stock-writers-db.integration.test.ts, inventory-cost-db.integration.test.ts, branch-stock-sync-db.integration.test.ts and stock-exceptions-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [028 inventory](../../../dream%20erp%20references/full-crawl/pages/028-inventory.png) | [add inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--add-inventory-modal.png) · [edit inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--edit-inventory-modal.png) · [history inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--history-inventory-modal.png) |
| [031 manage stock](../../../dream%20erp%20references/full-crawl/pages/031-manage-stock.png) | [add stock modal](../../../dream%20erp%20references/full-crawl/modals/031-manage-stock--add-stock-modal.png) · [edit stock modal](../../../dream%20erp%20references/full-crawl/modals/031-manage-stock--edit-stock-modal.png) |
| [032 stock adjustment](../../../dream%20erp%20references/full-crawl/pages/032-stock-adjustment.png) | [add adj modal](../../../dream%20erp%20references/full-crawl/modals/032-stock-adjustment--add-adj-modal.png) · [edit adj modal](../../../dream%20erp%20references/full-crawl/modals/032-stock-adjustment--edit-adj-modal.png) |
| [033 stock transfer](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) | [add transfer modal](../../../dream%20erp%20references/full-crawl/modals/033-stock-transfer--add-transfer-modal.png) · [edit transfer modal](../../../dream%20erp%20references/full-crawl/modals/033-stock-transfer--edit-transfer-modal.png) |

## B04E · Smart import and cost visibility

**Checklist**

**Shipped in 2.9.0** and extended through 2.12.0. Check each point below and build only what is missing.

- [ ] Give admins and accountants Same, Different, Possible and New review buckets. Preserve match IDs and surface red Cost missing without blocking an import. Send negative quantities to B04D as Missing – to check entries without creating negative stock.
- [ ] Expose the admin-only cost-missing filter on PC and phone, warn on affected sales in management profit. The relay support is already live.

**Pass when** Import retry creates no duplicate product or exception. An employee cannot see cost flags. The profit warning reconciles with affected sales.

**Targeted tests** products-create-role-db.integration.test.ts, management-profit-db.integration.test.ts and sync-db.integration.test.ts. Run management profit in this session.

| Full page | Related dialogs and drawers |
|---|---|
| [024 products](../../../dream%20erp%20references/full-crawl/pages/024-products.png) | [product details modal](../../../dream%20erp%20references/full-crawl/modals/024-products--product-details-modal.png) |
| [028 inventory](../../../dream%20erp%20references/full-crawl/pages/028-inventory.png) | [add inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--add-inventory-modal.png) · [edit inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--edit-inventory-modal.png) · [history inventory modal](../../../dream%20erp%20references/full-crawl/modals/028-inventory--history-inventory-modal.png) |
| [203 add product](../../../dream%20erp%20references/full-crawl/pages/203-add-product.png) | — |
