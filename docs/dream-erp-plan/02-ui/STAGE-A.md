# Stage A · Existing screen map

[Main roadmap](../README.md) · [A1 shell](../01-shell/README.md) · [A2 shared UI](README.md) · [Stage B](../03-system/README.md)

A1–A28 change the desktop app only. Complete each area in order, then restyle the phone in A29 and A30. The [desktop router](../../../frontend/src/App.tsx) supplies the paths below. Keep the hash, query parameters, guards, current workflows and back links. Each linked Dream ID supplies a layout. A borrowed layout never changes the meaning of a Home Connect record. The associated dialogs are linked beside that page in the numbered phase.

**For each desktop session** capture the current screen with fixed data, then apply A2 to every listed route and embedded view. Keep the same requests, identifiers, amounts, decisions, side effects and permissions. No new write model or business logic. If a value cannot be displayed from existing reads, document the missing field and add only that read projection. Run the changed screen tests, relevant named suites on an isolated DB, typecheck and changed-file lint. Finish with the acceptance check before opening the next session. **Merge after each area.** Merge into `develop` after A2, A6, A8, A13, A17, A20, A22, A28 and A30. Run only targeted tests before each merge, and start the next area from the merged code.

**Restrictions** · [RESTRICTIONS.md](../RESTRICTIONS.md) overrides this map from A15 on. Where a row says dialog and the work is a workflow, build a page. Making a reason optional is an allowed logic change, on the server too.

**Long names** · Owner rule: never squeeze a long name into a narrow column that wraps into many lines. Use `titleColumn` from `components/ui` in every `Table`; a name over 32 characters gets its own full-width line with the figures under it, still one row. Added to the A3–A10 lists on 2026-12-24.

**Phone and sync** · Keep existing phone behavior unchanged throughout Stage A. Preserve every phone endpoint, gateway rule, sync contract and role’s visibility. Whenever a shared backend path is touched, run the affected phone tests and `mobile-api-gateway.test.ts` alongside the targeted backend checks. Expo links identify the files for A29–A30 under [Mobile Scanner/app](../../../Mobile%20Scanner/app). Parenthesized directories are navigator groups and index is the parent path.

## A1 routing safeguards

Preserve these paths in [App.tsx](../../../frontend/src/App.tsx). The index at `/` is the A23 overview. Layout and lock behavior are covered by A1.

| Existing path | Destination or state | Dream pattern |
|---|---|---|
| `/dashboards` | `/` | [001](../../../dream%20erp%20references/full-crawl/pages/001-index.png) |
| `/settings/pricing-cards` | `/pricing-cards/templates` | [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) |
| `/settings/pricing-cards/shop-profile` | `/pricing-cards/shop-profile` | [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) |
| `/settings/pricing-cards/feature-icons` | `/pricing-cards/feature-icons` | [145](../../../dream%20erp%20references/full-crawl/pages/145-ui-images.png) |
| `/settings/pricing-cards/brand-logos` | `/pricing-cards/brand-logos` | [026](../../../dream%20erp%20references/full-crawl/pages/026-brands.png) |
| `/settings/pricing-cards/templates/:templateId` | `/pricing-cards/templates/:templateId` | [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) |
| `/*` | `/` | [129](../../../dream%20erp%20references/full-crawl/pages/129-error-404.png) |

## A3 · Inventory · Products and imports

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Left out: separate Category, Brand and Unit columns (category and brand stay in the product cell so price and stock stay on screen; there is no unit data), a date range (products have no date filter) and KPI change badges (no existing read). Add and edit stay a dialog. The list now opens at ten rows. The shared `Table`, `useListQuery`, `FormDialog` and `DetailHeader` did not fit this page (no selection, column widths or sticky column; no URL state; no field errors; no back link); A2's `PageHeader`, `TablePanel`, `TableToolbar`, `Pagination`, `list-export`, `FormSection` and `FactGroup` are used._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/products` | [pages/products/ProductsPage.tsx](../../../frontend/src/pages/products/ProductsPage.tsx) | [024](../../../dream%20erp%20references/full-crawl/pages/024-products.png) [203](../../../dream%20erp%20references/full-crawl/pages/203-add-product.png) [204](../../../dream%20erp%20references/full-crawl/pages/204-edit-product.png) | KPI strip, product grid of rows, detail modal, two-column editor and import preview. Preserve match, image, cost and pricing actions. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/stock/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/index.tsx) · [`(tabs)/stock/price-check.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/price-check.tsx) · [`(tabs)/stock/product-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/product-new.tsx) · [`(tabs)/stock/product/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/product/%5Bid%5D.tsx) · [`(tabs)/stock/product-edit/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/product-edit/%5Bid%5D.tsx)

**Targeted tests** `products-create-role-db.integration.test.ts`, `categories-db.integration.test.ts` for affected paths.

**Pass when** Imported codes, counts and pricing access agree with the old view.

## A4 · Inventory · Categories, brands and pricing

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Left out: category slug, date range, brand status and price-rule ID (no existing data). The category tree is not paged. Print prints what is on screen, so a paged list prints one page; Export has every match. Brands and Price Rules now open at ten rows. Row actions moved into the ⋮ menu. The staff-label panel sits below the register and still asks for the admin password as before. No backend change, so the named database suites were not run._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/products/categories` | [pages/products/CategoriesPage.tsx](../../../frontend/src/pages/products/CategoriesPage.tsx) | [025](../../../dream%20erp%20references/full-crawl/pages/025-categories.png) | Category list with usage counts and add/edit dialog. |
| `/products/brands` | [pages/products/BrandsPage.tsx](../../../frontend/src/pages/products/BrandsPage.tsx) | [026](../../../dream%20erp%20references/full-crawl/pages/026-brands.png) | Brand list and compact edit dialog. |
| `/pricing-presets` | [pages/pricing/PricingPresetsPage.tsx](../../../frontend/src/pages/pricing/PricingPresetsPage.tsx) | [024](../../../dream%20erp%20references/full-crawl/pages/024-products.png) [054](../../../dream%20erp%20references/full-crawl/pages/054-taxes.png) | Price Rules register and grouped rate editor. Borrow the fields layout only. |

**Targeted tests** `categories-db.integration.test.ts`, `inventory-cost-db.integration.test.ts` for affected paths.

**Pass when** Product counts, brand filters and price previews are unchanged.

## A5 · Inventory · Branch stock

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Left out: warehouse, ID, unit, separate category and brand columns, date range and last-updated date on stock levels (no existing read, or not part of this list). Opening balances has no export. Print prints what is on screen, so a paged list prints one page; Export has every match. Stock levels now opens at ten rows and the movements list is paged. History from the inventory page opens in its own window; the product drawer is unchanged. Exception Review moved into the ⋮ menu and row click. Arabic text was removed from Place stock and Opening balances (inventory screens are English only). No backend change, so the named database suites were not run._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/inventory` | [pages/inventory/InventoryPage.tsx](../../../frontend/src/pages/inventory/InventoryPage.tsx) | [028](../../../dream%20erp%20references/full-crawl/pages/028-inventory.png) [031](../../../dream%20erp%20references/full-crawl/pages/031-manage-stock.png) [032](../../../dream%20erp%20references/full-crawl/pages/032-stock-adjustment.png) | Separate stock levels, adjustment form and history modal. Preserve branch and movement filters. |
| `/inventory/place-stock` | [pages/inventory/PlaceStockPage.tsx](../../../frontend/src/pages/inventory/PlaceStockPage.tsx) | [031](../../../dream%20erp%20references/full-crawl/pages/031-manage-stock.png) [033](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) | Unplaced-stock list beside a branch allocation form. |
| `/inventory/onboarding` | [pages/inventory/InventoryOnboardingPage.tsx](../../../frontend/src/pages/inventory/InventoryOnboardingPage.tsx) | [028](../../../dream%20erp%20references/full-crawl/pages/028-inventory.png) [203](../../../dream%20erp%20references/full-crawl/pages/203-add-product.png) | Opening balance steps in grouped form panels with preview. |
| `/inventory/stock-exceptions` | [pages/inventory/StockExceptionsPage.tsx](../../../frontend/src/pages/inventory/StockExceptionsPage.tsx) | [031](../../../dream%20erp%20references/full-crawl/pages/031-manage-stock.png) [032](../../../dream%20erp%20references/full-crawl/pages/032-stock-adjustment.png) | Missing and Not sellable tabs, age and status filters, report and close dialogs. Closing stays admin only. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/stock/count.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/count.tsx) · [`(tabs)/stock/adjust/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/adjust/%5Bid%5D.tsx) · [`(tabs)/stock/exceptions.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/exceptions.tsx) · [`(tabs)/stock/exception/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/exception/%5Bid%5D.tsx)

**Targeted tests** `branch-stock-db.integration.test.ts`, `inventory-db.integration.test.ts`, `stock-exceptions-db.integration.test.ts` for affected paths.

**Pass when** Displayed branch totals, adjustment history and opening balances match source records.

## A6 · Inventory · Transfers

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Added: status filter and created-date range (shop business day) on the list, with a small read-only server change; export of every match; print on list and detail. Sending and cancelling are now confirmed in dialogs, and Enter in a product search no longer saves the draft. Left out: search box, Sort By, column choice (the server has none) and per-product columns on the list (one row per transfer). From branch stays read-only and follows the top-bar switcher. The list now opens at ten rows. Sync was not touched, so `branch-stock-sync-db` was not run._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/inventory/transfers` | [pages/inventory/StockTransfersPage.tsx](../../../frontend/src/pages/inventory/StockTransfersPage.tsx) | [033](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) | Transfer list, status filters and date range. |
| `/inventory/transfers/new` | [pages/inventory/StockTransfersPage.tsx](../../../frontend/src/pages/inventory/StockTransfersPage.tsx) | [033](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) [205](../../../dream%20erp%20references/full-crawl/pages/205-add-sales.png) | NewStockTransferPage with branch selectors and line editor. |
| `/inventory/transfers/:transferId` | [pages/inventory/StockTransfersPage.tsx](../../../frontend/src/pages/inventory/StockTransfersPage.tsx) | [033](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) | StockTransferDetailPage with status, line quantities and receipt history. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/stock/transfer-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/transfer-new.tsx) · [`(tabs)/stock/transfers.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/transfers.tsx) · [`(tabs)/stock/transfer/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/transfer/%5Bid%5D.tsx)

**Targeted tests** `stock-transfers-db.integration.test.ts`, `branch-stock-sync-db.integration.test.ts` for affected paths.

**Pass when** Existing transfer IDs open the correct source, destination and status after navigation.

## A7 · Inventory · Suppliers and Purchase · Bills

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Added: supplier list and ledger on the shared table, toolbar and paging; separate Bills, Payments and All entries tabs filtered by the server; export and print of every match; identity header and tabs on the profile; a "Discard this bill?" question before a half-typed bill is closed, and Enter in a product search no longer submits it. LBP amounts in the ledger now show as LBP instead of with a dollar sign. Left out: print and export on the profile, a restyle of the bill photos tab, and any change to the statement document. Both lists now open at ten rows. Fixed in review: ledger totals no longer count removed entries, and a chosen supplier no longer follows a branch switch._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/suppliers` | [pages/suppliers/SuppliersPage.tsx](../../../frontend/src/pages/suppliers/SuppliersPage.tsx) | [029](../../../dream%20erp%20references/full-crawl/pages/029-suppliers.png) [047](../../../dream%20erp%20references/full-crawl/pages/047-vendors.png) | Supplier register and create/edit dialogs. |
| `/suppliers/:id` | [pages/suppliers/SupplierProfilePage.tsx](../../../frontend/src/pages/suppliers/SupplierProfilePage.tsx) | [047](../../../dream%20erp%20references/full-crawl/pages/047-vendors.png) [174](../../../dream%20erp%20references/full-crawl/pages/174-contact-details.png) | Identity header above bills, purchases and payment history. |
| `/suppliers/:id/statement` | [pages/suppliers/SupplierStatementPage.tsx](../../../frontend/src/pages/suppliers/SupplierStatementPage.tsx) | [056](../../../dream%20erp%20references/full-crawl/pages/056-income-summary.png) [224](../../../dream%20erp%20references/full-crawl/pages/224-purchase-details.png) | Printable balance statement with dated ledger rows. |
| `/supplier-ledger` | [pages/suppliers/SupplierLedgerPage.tsx](../../../frontend/src/pages/suppliers/SupplierLedgerPage.tsx) | [044](../../../dream%20erp%20references/full-crawl/pages/044-purchases.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) | Separate bills and payments registers with linked payment dialog. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/suppliers/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/_layout.tsx) · [`(tabs)/suppliers/bill.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/bill.tsx) · [`(tabs)/suppliers/inbox.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/inbox.tsx) · [`(tabs)/suppliers/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/index.tsx) · [`(tabs)/suppliers/invoice.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/invoice.tsx) · [`(tabs)/suppliers/payment.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/payment.tsx) · [`(tabs)/suppliers/pending-bills.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/pending-bills.tsx) · [`(tabs)/suppliers/detail/[id]/bills.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/bills.tsx) · [`(tabs)/suppliers/detail/[id]/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/index.tsx) · [`(tabs)/suppliers/detail/[id]/purchases.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/purchases.tsx) · [`(tabs)/suppliers/detail/[id]/statement.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/statement.tsx)

**Targeted tests** `supplier-payables-db.integration.test.ts`, `supplier-purchase-db.integration.test.ts` for affected paths.

**Pass when** Supplier statement totals match the filtered bills and payments.

## A8 · Purchase · Receiving

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Added: register on the shared table, toolbar and paging, with supplier and status filters applied by the server (status is one new optional read-only filter; leaving it out returns what it did before); export and print of every match; a two-column new-receipt form with a total quantity; receipt header, details and line table on the document page; a "Discard this correction?" question before a half-typed void or correction is closed. Fixed: Enter in a form field no longer posts the receipt, a double click can no longer post twice, and a chosen supplier is cleared (lines and notes kept) when the branch changes. Left out: any money value or payment column (receipts hold quantities only, so the pass condition was checked on quantities and the attached bill), date range and sorting, attaching bill photos on the new-receipt form, editing posted lines, and printing the bill photos. The register now opens at ten rows. Fixed in review: the reference search waits for a pause in typing instead of reloading the list on every letter, and under All branches the supplier filter names each supplier's branch._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/inventory/receiving` | [features/inventory/receiving/pages/SupplierReceivingListPage.tsx](../../../frontend/src/features/inventory/receiving/pages/SupplierReceivingListPage.tsx) | [044](../../../dream%20erp%20references/full-crawl/pages/044-purchases.png) | Receiving register with supplier and status filters. |
| `/inventory/receiving/new` | [features/inventory/receiving/pages/NewSupplierReceivingPage.tsx](../../../frontend/src/features/inventory/receiving/pages/NewSupplierReceivingPage.tsx) | [223](../../../dream%20erp%20references/full-crawl/pages/223-add-purchase.png) | Supplier header, received lines, evidence and totals. |
| `/inventory/receiving/:receivingId` | [features/inventory/receiving/pages/SupplierReceivingDetailPage.tsx](../../../frontend/src/features/inventory/receiving/pages/SupplierReceivingDetailPage.tsx) | [224](../../../dream%20erp%20references/full-crawl/pages/224-purchase-details.png) [225](../../../dream%20erp%20references/full-crawl/pages/225-edit-purchase.png) | Receipt preview, audit trail and permitted actions. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/stock/receive.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/receive.tsx)

**Targeted tests** `supplier-receiving-db.integration.test.ts`, `inventory-cost-db.integration.test.ts` for affected paths.

**Pass when** A saved receipt and its attachments reopen with identical quantities and value.

## A9 · Sales · Customers

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Added: register on the shared table, toolbar and paging, with the view filters in a Filter menu and search, filter, sort and page kept after visiting a profile; admin-only print and export of every matching row (no money totals); a profile header with "Account" and "Details & Notes" tabs; discard questions before a half-typed customer, an import review or a merge choice is closed; the branch shown next to each customer in pickers under All branches. Fixed: a double click on Save could create the customer three times, a background refresh could overwrite typing, a failed refresh replaced the whole profile, and the statement's default dates used the UTC day instead of the shop's. Left out: the reference's code, email, country and avatar columns (we do not record them), its left-column profile layout, and ten rows per page (the register still opens at 25). The insides of follow-up, communication, financial, service and sales sections, the statement document and the branch-transfer and delete dialogs are unchanged. Looked at with made-up data on a stand-in server, not the real backend or a printer. The two database suites were not run, as no backend code changed. Fixed in review: a customer deleted or moved elsewhere shows as not found instead of staying open, and closing an import whose final step got no answer says it may have gone through._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/customers` | [pages/customers/CustomersListPage.tsx](../../../frontend/src/pages/customers/CustomersListPage.tsx) | [034](../../../dream%20erp%20references/full-crawl/pages/034-customers.png) | Searchable register with add/edit, import and merge dialogs. |
| `/customers/:id` | [pages/customers/CustomerProfilePage.tsx](../../../frontend/src/pages/customers/CustomerProfilePage.tsx) | [034](../../../dream%20erp%20references/full-crawl/pages/034-customers.png) [174](../../../dream%20erp%20references/full-crawl/pages/174-contact-details.png) | Profile header and tabs. Retain communication, branch transfer, sales, service and activity sections. |
| `/customers/:id/statement` | [pages/customers/CustomerStatementPage.tsx](../../../frontend/src/pages/customers/CustomerStatementPage.tsx) | [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) | Print-focused statement with opening, dated rows and closing balance. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/sell/customer/[id]/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/index.tsx) · [`(tabs)/sell/customer/[id]/statement.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/statement.tsx)

**Targeted tests** `customer-merge-db.integration.test.ts`, `customer-import-db.integration.test.ts` for affected paths.

**Pass when** Customer import, merge, branch transfer and statement links still work.

## A10 · Sales · Deposits, installments and collections

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Added: the receivables and deposits pages on the shared header, toolbar, panel and paging, with their search, filters, sort and page kept between visits; the deposits register on the shared table; shared tabs on the customer account and shared tables for its invoices, plans and overdue lists; the branch named in money dialogs and on narrow rows under All branches. Fixed: money dialogs ask before discarding what was typed; a double click could save a deposit, a conversion or a follow-up twice; cancelling a deposit under All branches was sent without its branch; a failed refresh replaced the account, a debt or a plan instead of keeping it on screen. Left out: ten rows per page (both registers open at 25, as receivables did), the reference's invoice numbers and document layout, a restyle of the statement document, the follow-up timeline and the insides of the money forms, and the plain dialogs on the Transactions page (A13). The double-click block is in the screen only: creating a debt, plan or deposit, converting and delivering have no server-side repeat protection. A test renders the same made-up records and pins the amounts and dates shown; it gives the same result on the code before this session. Looked at with made-up data on a stand-in server at desktop, narrow and right-to-left widths, not the real backend or a printer. The three database suites were not run, as no backend code changed. Fixed in review: receivables starts clean each shop day and opens on Contact today whenever someone is due; Back in the new invoice, plan and deposit forms asks before dropping typed work, and Not contacted no longer drops a typed note. Server-side repeat protection is planned in B05B1._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/receivables` | [pages/AccountsReceivablePage.tsx](../../../frontend/src/pages/AccountsReceivablePage.tsx) | [036](../../../dream%20erp%20references/full-crawl/pages/036-recurring-invoices.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) | Receivables summary, aging filters and collection actions. |
| `/prepaid` | [pages/PrepaidPurchasesPage.tsx](../../../frontend/src/pages/PrepaidPurchasesPage.tsx) | [040](../../../dream%20erp%20references/full-crawl/pages/040-cash-sales.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) | Deposits register and allocation or conversion detail. |
| `/customers/:id` | [features/customer-financial/components/CustomerFinancialProfile.tsx](../../../frontend/src/features/customer-financial/components/CustomerFinancialProfile.tsx) | [036](../../../dream%20erp%20references/full-crawl/pages/036-recurring-invoices.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [210](../../../dream%20erp%20references/full-crawl/pages/210-recurring-invoice-details.png) | Profile tabs for overview, invoices, plans, deposits, payments, overdue, statement and activity. Keep schedule preview and payment allocation dialogs. |
| `/customers/:id` | [features/collections/FollowUp.tsx](../../../frontend/src/features/collections/FollowUp.tsx) | [174](../../../dream%20erp%20references/full-crawl/pages/174-contact-details.png) [195](../../../dream%20erp%20references/full-crawl/pages/195-ticket-details.png) | Collection follow-up timeline and promise dialog within the profile. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/sell/receivables.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/receivables.tsx) · [`(tabs)/sell/collect/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/collect/%5Bid%5D.tsx) · [`(tabs)/sell/customer/[id]/prepaid-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/prepaid-new.tsx) · [`(tabs)/sell/prepaid/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/prepaid/%5Bid%5D.tsx) · [`(tabs)/sell/prepaid/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/prepaid/index.tsx)

**Targeted tests** `installment-plans-db.integration.test.ts`, `collections-db.integration.test.ts`, `prepaid-convert-db.integration.test.ts` for affected paths.

**Pass when** Schedules, overdue amounts, payment promises and outstanding deposits match before and after.

## A11 · Sales · Orders and invoices

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-23. Added: the order list on the shared header, toolbar, table, row menu and paging, with Print; New sale and order detail on the shared document layout; fulfillment, stock deduction, debt and delivery shown as four separate states; long product names on their own line in order detail. Fixed: the dashboard New sale button opened the list; order dialogs lost typed work and could close while saving; a double click could send a sale or money or stock action twice; a lost connection was reported as "not saved"; server messages were replaced by generic text; New sale took the date from the computer, not the shop day; leaving New sale by a link dropped the lines without asking; switching the selling branch left a line's stock source and a payment's box behind (the screen could say "From this branch" and send another source); a failed refresh replaced the detail and invoice pages; search added a history entry per letter; arrow keys changed the day from inside menus and dialogs. The invoice now shows order status, and shows VAT only when an order has a VAT amount. Not a fault: retrying Adjust payment cannot record it twice, because the server treats the figure as the total paid. Left out: list export, Sort By, column chooser, ten rows per page (stays 25); the leave warning does not cover the browser's Back button. Reported, not changed: detail and invoice show the stored payment status, which can differ from the list and customer history after a debt is paid, and the invoice's Paid and Remaining are the figures at sale time; customer history formats LBP totals as dollars; its "View all sales orders" link passes a customer filter the list ignores; nothing opens `CreateSalesOrderDialog`. Tests compare the New sale payload with the one the old page sent, and render one order in detail, invoice and customer history. Looked at with made-up data on a stand-in server at desktop, narrow, right-to-left (direction forced in the browser) and print-media layout, not the real backend or a printer; no PDF was exported. The three database suites were not run, as no backend code changed. Review fixes 2026-12-24: a sale is dated the day it is saved; the page search, notifications and signing out also ask before leaving a sale; confirming New Sale starts a fresh one; a product added while a new one saves is kept; customer history shows LBP totals in LBP and its "View all sales orders" link now lists that customer only (these last two replace the matching reports above)._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/sales-orders` | [pages/sales-orders/SalesOrdersPage.tsx](../../../frontend/src/pages/sales-orders/SalesOrdersPage.tsx) | [035](../../../dream%20erp%20references/full-crawl/pages/035-sales-orders.png) [205](../../../dream%20erp%20references/full-crawl/pages/205-add-sales.png) [208](../../../dream%20erp%20references/full-crawl/pages/208-edit-sales.png) | Order register and the existing edit flow. |
| `/sales-orders/new` | [pages/sales-orders/NewSalePage.tsx](../../../frontend/src/pages/sales-orders/NewSalePage.tsx) | [205](../../../dream%20erp%20references/full-crawl/pages/205-add-sales.png) [217](../../../dream%20erp%20references/full-crawl/pages/217-add-cash-sales.png) | Quick sale and Invoice modes on one page. Preserve stock source per line, cash box per payment, split payments and the Cash button. |
| `/sales-orders/:id` | [pages/sales-orders/SalesOrderDetailsPage.tsx](../../../frontend/src/pages/sales-orders/SalesOrderDetailsPage.tsx) | [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) [221](../../../dream%20erp%20references/full-crawl/pages/221-delivery-note-details.png) | Document detail with debt, fulfillment, deduction and delivery visibly separate. |
| `/sales-orders/:id/invoice` | [pages/sales-orders/SalesInvoicePage.tsx](../../../frontend/src/pages/sales-orders/SalesInvoicePage.tsx) | [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) | Printable invoice with current lines and amount due. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/sell/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/_layout.tsx) · [`(tabs)/sell/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/index.tsx) · [`(tabs)/sell/new-order.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/new-order.tsx) · [`(tabs)/sell/orders.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/orders.tsx) · [`(tabs)/sell/order/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/order/%5Bid%5D.tsx)

**Targeted tests** `sales-order-stock-fulfillment-db.integration.test.ts`, `sale-overrides-db.integration.test.ts`, `new-sale-db.integration.test.ts` for affected paths.

**Pass when** The same order and fulfillment status appear in detail, invoice and customer history.

## A12 · Sales · Returns and refunds

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-25. Added: requests and accountant returns in separate tabs (admin) on the shared header, toolbar, table, row menu and paging, with a search of the loaded rows; tab, search, "Only waiting", page size and page kept after Back or reload; on the return page a shared header with status, what came off the debt, cash refund and store credit, each item's condition, and a link to the reversed original; on the order page a list of its returns. Fixed: return dialogs lost typed work on Escape or an outside click and could close while saving; a double click could send an approval, rejection, reversal or return twice; a lost connection was reported as "failed"; the return-to-stock dialog showed that as "Network Error"; approve, reject and reverse under All branches were sent without the record's branch; a failed refresh replaced the list; a deleted return stayed open; request times used the computer's time zone; a line added to the order while the return dialog was open broke the screen; a sale in LBP with no delivery fee still offered to refund one. The request bodies are pinned by tests and unchanged. Row menus are English only, like the other shared menus (dialogs stay English / Arabic). Left out: list export, Sort By, column chooser, a date range, the reference's refund ID column layout; the printed return document is unchanged. Reported, not changed: the order read has no debt / cash / credit split per return, so the order page shows the total and refund method only; both lists stop at the newest 200 on the server, so search looks only in those; closing the return dialog after a lost answer and starting again uses a new repeat key, so check the order first. Looked at with made-up data and a stand-in for the server (list, posted tab, row menu, return page, reverse dialog, narrow and right-to-left), not the real backend or a printer; the order page's return list, the start-return, approve, reject and return-to-stock dialogs were not looked at on screen; no PDF was exported. The two database suites were not run, as no backend code changed. Review fixes: each tab shows how many wait and the page opens on the one with work until a tab is picked; a second return can be marked reviewed while the list refreshes; the empty text no longer says "waiting" when all are shown; a note under 5 letters is stopped before approving; a reversal shows plain quantities._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/sales-returns` | [pages/sales-orders/ReturnApprovalsPage.tsx](../../../frontend/src/pages/sales-orders/ReturnApprovalsPage.tsx) | [038](../../../dream%20erp%20references/full-crawl/pages/038-credit-notes.png) [041](../../../dream%20erp%20references/full-crawl/pages/041-refunds.png) | Requests and posted returns in separate tabs with role-sensitive actions. |
| `/sales-returns/:returnId` | [pages/sales-orders/SalesReturnPage.tsx](../../../frontend/src/pages/sales-orders/SalesReturnPage.tsx) | [041](../../../dream%20erp%20references/full-crawl/pages/041-refunds.png) [213](../../../dream%20erp%20references/full-crawl/pages/213-credit-notes-details.png) | Return preview and item disposition, credit and cash refund breakdown. Preserve existing refund dialogs. |
| `/sales-orders/:id` | [pages/sales-orders/SalesOrderDetailsPage.tsx](../../../frontend/src/pages/sales-orders/SalesOrderDetailsPage.tsx) | [041](../../../dream%20erp%20references/full-crawl/pages/041-refunds.png) [212](../../../dream%20erp%20references/full-crawl/pages/212-add-credit-notes-invoice.png) | Start return from original lines and view linked refund. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/home/approvals.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/approvals.tsx) · [`(tabs)/home/return-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/return-new.tsx) · [`(tabs)/home/returns.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/returns.tsx) · [`(tabs)/home/return/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/return/%5Bid%5D.tsx)

**Targeted tests** `sales-return-requests-db.integration.test.ts`, `sales-return-reversals-db.integration.test.ts` for affected paths.

**Pass when** Approval status, original sale and refund amount survive reload without any extra posting.

## A13 · Sales · Ledger, payments and receipts

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

_Built 2026-12-25. Added: the ledger on the shared header, type tabs, toolbar, filter popover, table, row menu and paging (25 rows), with search, filters, tab, page size and page kept after Back or reload; a View receipt action on payment rows; a shared screen header on the receipt with the customer, amount, reference and received / voided status (the printed document is the same apart from the void date); debts, plans and their allocations now read their currency (read fields only). Fixed: pound debts, plans and allocations showed as dollars in the ledger and its dialogs; the dollar payment forms now say a pound debt is paid in dollars at today's rate; the ledger's forms lost typed work on Escape, an outside click or Close; a lost connection was reported as "failed"; a double click could create a customer twice; a failed customer search said "No matching customers"; a failed refresh replaced the ledger, a payment list or a receipt, and a deleted record stayed open; money dialogs now name the record's branch; a debt could be sent below what was already paid (now stopped with the reason); Edit was offered to staff though the server refuses it; links from alerts into the ledger kept applying after the filters were changed; a voided receipt showed the void day in UTC, not the Beirut day. Request bodies are unchanged and the ledger request is pinned by a test. Changed layout: the separate phone-width cards are gone, so at narrow widths the table scrolls sideways; the Paid column shows on wide screens only; the dead "Correct" menu entries are gone. Left out: the reference's cash-flow chart, export, Sort By and column chooser. Reported, not changed: the receipt read has no cash box, so the receipt does not show one; the ledger summary cards add dollars and pounds together on the server; the customer profile's and receivables' debt, plan and overdue lists still format pound debts as dollars; the customer pickers load at most 100 debts; reopening a payment dialog after a lost answer uses a new repeat key, so check the record first. Looked at with made-up data and a stand-in for the server (ledger at desktop, narrow and right-to-left, an open payment list, the record-payment dialog, the first step of Receive Payment, the receipt), not the real backend or a printer; the other dialogs were not looked at on screen and no PDF was exported. The two database suites passed (14 tests) on a throwaway database._

_Review fixes, 2026-12-25: the ledger totals count pound records at their dollar value (rows stay in pounds); the customer profile's debt, plan and overdue lists and the WhatsApp messages show pound debts in pounds; a filter that came from a link ends when the page is left and no longer replaces the saved one; the cash box shows again when a payment dialog is reopened under All branches; a receipt that could not load offers Retry. Seen, not changed: a plan's balance in the ledger does not take off sales returns, while the customer profile does._

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/ledger` | [pages/LedgerPage.tsx](../../../frontend/src/pages/LedgerPage.tsx) | [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [052](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) | Customer transaction list, receive-payment dialog and allocation details. Keep separate from general ledger. |
| `/payments/:paymentId/receipt` | [pages/PaymentReceiptPage.tsx](../../../frontend/src/pages/PaymentReceiptPage.tsx) | [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) | Print receipt with customer, reference, box and allocated amounts. |
| `/customers/:id` | [features/financial-ledger/components/GlobalReceivePaymentDialog.tsx](../../../frontend/src/features/financial-ledger/components/GlobalReceivePaymentDialog.tsx) | [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) | Payment form from profile with current allocation and tender controls. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/sell/payment.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/payment.tsx) · [`(tabs)/sell/receipt/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/receipt/%5Bid%5D.tsx)

**Targeted tests** `debts-db.integration.test.ts`, `treasury-payments-db.integration.test.ts` for affected paths.

**Pass when** Payment allocations and printable receipt totals agree in both currencies.

## A14 · Finance · Funds box and daily close

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/treasury` | [pages/TreasuryPage.tsx](../../../frontend/src/pages/TreasuryPage.tsx) | [005](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [052](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) | Balance cards then My Cash, boxes, handovers, closes, shortages and reports. Use a statement detail and distinct receive, pay, handover and close dialogs. |
| `/treasury/vouchers/:voucherId/print` | [pages/TreasuryVoucherPage.tsx](../../../frontend/src/pages/TreasuryVoucherPage.tsx) | [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) | Print voucher with box, amount, actor and linked source. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/home/handover.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/handover.tsx) · [`(tabs)/home/handovers-waiting.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/handovers-waiting.tsx) · [`(tabs)/home/my-cash.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/my-cash.tsx)

**Targeted tests** `treasury-custody-db.integration.test.ts`, `treasury-handover-db.integration.test.ts`, `treasury-close-db.integration.test.ts` for affected paths.

**Pass when** Custody, balance and close counts agree for each currency and branch.

_Built 2026-12-26. Added: the funds box on the shared header, tabs (My cash first, admin still opens on boxes), toolbar, table, row menu and paging; counts on the Boxes, Handovers and Staff shortages tabs; a box statement as a detail view with a back link, date range, running balance, selectable page size and voucher links; money dialogs that name the box, branch and currency and have their own button wording; a screen header on the voucher with from and to box, who recorded and decided it, and a link to its source. Fixed: money dialogs, box settings and close all lost typed work on Escape, an outside click or Close and could close while saving; a double click could send an action twice; a lost connection was reported as "failed"; server messages were replaced by generic text; amounts and dates the server would refuse are now stopped with the reason; a failed refresh replaced the page, statement or voucher; a branch change left a dialog and box open; "include settled" did not follow the address or survive Back; shortage dates used the UTC day, not the shop day; adding a keeper closed box settings and dropped a typed name. Request bodies are unchanged and pinned by tests; the printed voucher is unchanged except that the screen-only receipt link moved to the header. Close all works on one box and is all or nothing on the server, so a retry cannot close a day twice. Left out: search, export, Sort By, column chooser and the reference's cash-flow chart. Row menus are English only, like the other shared menus. Reported, not changed: the voucher read has no customer, supplier or expense-category details, so only the source type and a link are shown, and supplier payments and customer refunds have no link; the daily-close list is paged on screen only and the server has no limit on it; the shortage list stops at 500 on the server; starting a dialog again after a lost answer uses a new repeat key, so check the box first. An admin now loads open shortages on every visit for the tab count. The reconciliation table restyle also shows on its report page. Looked at with made-up data and no server (boxes, a cash group, statement, handovers, shortages, voucher, hand over and close day dialogs, at desktop, narrow and right-to-left), not the real backend or a printer; My cash, Daily closes, Reports, box settings, close all and the other money dialogs were not looked at on screen and no PDF was exported. The three database suites were not run, as no backend code changed. Review fixes (2026-12-26): picking only From no longer freezes To on that day, so a statement keeps following today; the days-not-closed line is back above the money and the tab reads "2 to do"; Confirm received and Receive settlement no longer ask for a note the server never kept; changing branch leaves a statement whose box the new branch lacks, and a removed box shows no old name or balance; the opening count keeps the figure it was typed against and offers a recount when money moves; Print voucher and the reconciliation voucher links go back where they came from. My cash, Daily closes, Reports, box settings, close all, transfer, confirm and settlement were then looked at with made-up data before these fixes, not after._

## A15 · Finance · Expenses, cheques and exchange

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/treasury/expenses` | [features/treasury/ExpensesPage.tsx](../../../frontend/src/features/treasury/ExpensesPage.tsx) | [049](../../../dream%20erp%20references/full-crawl/pages/049-expenses.png) [050](../../../dream%20erp%20references/full-crawl/pages/050-expense-category.png) | Expense list and category filter. Adding an expense and its details are full pages; only the evidence photo opens in a window. |
| `/treasury/cheques` | [features/treasury/ChequesPage.tsx](../../../frontend/src/features/treasury/ChequesPage.tsx) | [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [052](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) | Incoming and outgoing tabs and due-date filters. Adding a cheque and its details, with image, status history and actions, are full pages. |
| `/treasury/exchanges` | [features/treasury/CurrencyExchangesPage.tsx](../../../frontend/src/features/treasury/CurrencyExchangesPage.tsx) | [052](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) | Exchange history list. The two-leg currency form and the exchange details are full pages. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/home/cheques.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/cheques.tsx) · [`(tabs)/home/expense.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/expense.tsx) · [`(tabs)/home/cheque/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/cheque/%5Bid%5D.tsx) · [`(tabs)/sell/customer/[id]/cheque.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/cheque.tsx)

**Targeted tests** `expenses-db.integration.test.ts`, `cheques-in-db.integration.test.ts`, `cheques-out-db.integration.test.ts`, `currency-exchanges-db.integration.test.ts` for affected paths.

**Pass when** Evidence, due dates, status history and both currency legs remain intact.

_Built 2026-12-28, on this branch only, not released._

- **Built:** the three lists keep their filters and page in the address. Adding and opening an expense, a cheque or an exchange are full pages with their own address, and so are expense categories (admin). Cheque actions and reversals happen on the record's page. The bill photo is the only window. Old links with `?expense=` or `?exchange=` still open the record. Lists are paged by the server; 1 row and 50 rows take the same number of queries (14 to 15 by list).
- **Reasons:** optional on the server, PC, phone and phone-to-PC check. An empty note is stored as automatic text. Repeating a cheque number at the same bank is now a box that is ticked.
- **New:** `Add cheque` on the cheque page. It records through the existing customer payment, deposit and supplier payment routes, so no new money rule.
- **Fixed:** with the undeposited filter, the Received / Written tab was ignored.
- **ERP comparison:** [ERPNext](https://docs.frappe.io/erpnext/bank-reconciliation) keeps a cheque's own date apart from the day the bank clears it; taken as the status history with dated steps. [Odoo](https://www.odoo.com/documentation/17.0/applications/finance/accounting/payments/internal_transfers.html) runs a transfer between banks through a transit account; left out, both sides are saved together with the gain or loss at the official rate. Dream's search, print and export were not added.
- **Checked:** treasury, sync and the two phone model suites against a throwaway database, PC treasury tests, typechecks of all three apps, and the new pages in the browser with made-up data at 1440 and 1024 px, including long names, an empty result, refused saves and the Arabic layout.
- **Not checked:** the phone screens on a phone, attaching or viewing a real photo, printing, a lost connection in the real app (tests only), and no admin-versus-staff pass on screen.
- **Left out:** cheque photos still cannot be attached from the PC; the phone has no box to repeat a cheque number, so it is refused there as before.
- **Release order:** PC first. An older PC refuses the empty note a newer phone sends.

## A16 · Finance · Accounting

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/accounting` | [features/accounting/AccountingPage.tsx](../../../frontend/src/features/accounting/AccountingPage.tsx) | [005](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) [057](../../../dream%20erp%20references/full-crawl/pages/057-profit-loss.png) [058](../../../dream%20erp%20references/full-crawl/pages/058-income-expense.png) | Keep reconciliation, journal, ledger, trial balance, profit and loss, balance sheet and statements in separate drilldowns. Give manual journal, months and setup/completeness their own form panels. |

**Targeted tests** `accounting-engine-db.integration.test.ts`, `period-manual-db.integration.test.ts` for affected paths.

**Pass when** Every accounting tab retains authorization and trial balance totals agree.

_Built 2026-12-28, on this branch only, not released._

- **Built:** every accounting tab has its own address (`/accounting/journal`, `/accounting/months` and so on) with filters and page kept in it; old `?view=` links still open. Manual journal, one journal entry, reversing it, closing or reopening a month, the opening entry and reviewing an event are full pages with a summary beside the form. Posting the opening is the only yes/no window. Journal, ledger, statements and completeness are paged by the server and print every row; 1 row and 50 rows take the same number of queries (also months and month detail). Changing branch no longer empties the books, which are one set for the shop.
- **Reasons:** optional for manual journals, reversals, reopening a month and accepting a review, on the server and PC. An empty note is stored as automatic text. Accepting a change that moves a balance still needs a ticked box. The phone has none of these actions.
- **Fixed:** the ledger showed only its first 500 rows with no way to see the rest. Printing the journal gave only the page on screen. A manual journal retried after a lost answer, with its figures edited, returned the earlier journal as if the new figures were posted; the server now refuses and names it. No posting or calculation rule changed.
- **ERP comparison:** [ERPNext](https://docs.frappe.io/erpnext/period-closing-voucher) moves profit to retained earnings with a year-end voucher and locks postings with a separate accounting period. [Odoo](https://www.odoo.com/documentation/18.0/applications/finance/accounting/reporting/year_end.html) uses lock dates and shows the year's result as a line without a closing entry. Taken: the month close stays a separate lock that lists what blocks it first, the unclosed result stays inside equity, corrections are reversals. Left out: closing voucher, hard lock, lock exceptions.
- **Checked:** the accounting engine, period and manual journal, review, opening, reports and list query-count tests against a throwaway database; PC accounting tests; typechecks of backend and PC; eslint on the changed folders; the pages in the browser with made-up data at 1024 and 1440 px (not every page at both), with trial balance and balance sheet agreeing.
- **Not checked:** a statement for a real customer, paper printing, the real shop's data and the Arabic layout.
- **After the review (2026-12-29), eight faults fixed:** a manual journal retried after a lost answer now links the journal already posted and can post what is typed as a second one (new key); an edited line note is no longer taken as the same save. Completeness and month pages let the database decide each event's status and read only the rows shown (20,000 made-up events: about 7 s before, about 1 s now). Every list shows what was just posted, rebuilt or accepted. A closed month or a date before the books is said beside the date. The review page shows what a rebuild posts by doing it and undoing it, and the save is refused if those figures changed. An opening with no balances is blocked in the preview. "05" is taken as 5, and the trial balance's Arabic headings sit over their figures.
- **Left out:** the dashboard cards and charts of Dream page 005, search and export, and the phone screens (A29–A30).
- **Release order:** PC only; server and PC go out in the same installer. No phone update is needed.

## A17 · Finance · Reports

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/reports` | [pages/ReportsPage.tsx](../../../frontend/src/pages/ReportsPage.tsx) | [055](../../../dream%20erp%20references/full-crawl/pages/055-expense-summary.png) [056](../../../dream%20erp%20references/full-crawl/pages/056-income-summary.png) [057](../../../dream%20erp%20references/full-crawl/pages/057-profit-loss.png) [058](../../../dream%20erp%20references/full-crawl/pages/058-income-expense.png) [059](../../../dream%20erp%20references/full-crawl/pages/059-tax-summary.png) | Grouped report catalog with category cards. |
| `/reports/:reportId` | [pages/ReportDetailPage.tsx](../../../frontend/src/pages/ReportDetailPage.tsx) | [043](../../../dream%20erp%20references/full-crawl/pages/043-sales-analytics.png) [048](../../../dream%20erp%20references/full-crawl/pages/048-procurement-analytics.png) [055](../../../dream%20erp%20references/full-crawl/pages/055-expense-summary.png) [056](../../../dream%20erp%20references/full-crawl/pages/056-income-summary.png) [057](../../../dream%20erp%20references/full-crawl/pages/057-profit-loss.png) [058](../../../dream%20erp%20references/full-crawl/pages/058-income-expense.png) [059](../../../dream%20erp%20references/full-crawl/pages/059-tax-summary.png) | Per-report date and branch controls, KPI strip, table and print. Adapt 059 to VAT included in cost. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/more/reports.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/reports.tsx) · [`(tabs)/more/report/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/report/%5Bid%5D.tsx)

**Targeted tests** `reports-db.integration.test.ts`, `branch-report-scope-db.integration.test.ts` for affected paths.

**Pass when** Every report ID opens with its original scope, filters and export totals.

_Built 2026-12-29, on this branch only, not released._

- **Built:** `/reports` is one card per category with a search by name in English or Arabic, kept in the address. Every report page has the same header, date buttons, its own branch choice, key figures, table, print and export. Dates, branch, page, month and the debt report's search and sort are kept in the address, so Back returns to the same place; old `?period=custom&from=&to=` links still work. Long lists show 25 rows a page (the two month reports 50), totals still cover every row and say so, print loads every row, CSV is unchanged. Without `pageSize` the server answers as before, so installed phones are not affected.
- **Server paging:** new customers, customer payments, supplier ledger, supplier receiving, sales and stock movements read only the page shown; 1 row and 50 rows take the same number of queries. The other row reports are still calculated in full and then cut to a page, so that no calculation changed.
- **Fixed:** a wrong date range is said beside the dates and sends nothing. A failed read says why, with Retry where it can help, and a failed refresh keeps the old figures marked as old. An unknown report says so instead of jumping to the list. The debt report search no longer sends a request for every letter. Advance received and advance used had no name in the activity list. Two headings did not sit over their figures and the debt report filters were cut off at 1024 px. Money out is no longer shown in red.
- **Speed with about 20,000 made-up records, one request, seconds, whole report before → one page after:** sales 1.2 → 0.2, stock movements 0.7 → 0.1, supplier receiving 0.7 → 0.05, customer payments 0.6 → 0.05, unpaid sales 2.1 → 1.1, receivables aging 4.1 → 2.7, customer debts 7.5 → 4.3, customer check 7.1 → 6.3, did not pay 11.2 → 7.3, paid 11.4 → 7.5. Not changed: monthly debt snapshot 5.3, monthly review 45, analysis fails after 26.
- **Found, not fixed:** at that size the analysis report fails (the server runs out of database connections) and the monthly review takes 45 s. Did-not-pay, paid and the customer check are still slow. Customer debts reads at most 10,000 customers. In cash flow, two methods with equal amounts can swap places between reads.
- **ERP comparison:** [Odoo](https://www.odoo.com/documentation/saas-19.2/applications/finance/accounting/reporting.html) gives each report its own filter bar with a date range and buttons at the top; [ERPNext](https://discuss.frappe.io/t/how-to-add-from-date-and-to-date-in-erpnext-query-report/57355?page=2) lets each report declare its date filters. Taken: one filter bar per report with a branch choice beside the dates. Left out: comparison-period columns.
- **Checked:** reports, branch scope and report server tests on a clean throwaway database; PC report tests, including one for each error state; typechecks of backend and PC; eslint (warnings only); every report ID opened with made-up data at 1440 and 1024 px; server answers for every report, screen data and CSV, compared before and after (the only difference is the cash flow tie above); Back from a customer record; print of a paged report sends every row to the print window.
- **Not checked:** paper printing, saving a CSV file from the real app, the real shop's data, a phone, the Arabic right-to-left layout, a staff sign-in on screen, and a lost connection in the real app (tests only). Stock valuation, low stock, collections follow-up and cost changes had no rows in the made-up data, so their tables were not seen on screen.
- **Left out:** a tax report (Dream 059): no such report exists and VAT is part of cost here. Dream's charts, column sorting, comparison columns, and Arabic for the report descriptions. The phone screens (A29).
- **Release order:** PC only; server and PC go out in the same installer. No phone update is needed.

_After review, 2026-12-29:_

- **Reports no longer freezes the app.** The list read the whole monthly review for a few figures; it now has its own small read (`GET /reports/headlines`, admin only, same figures). Monthly review and analysis run their parts one after another, read each record once and let other requests in between. With 4,000 made-up customers and sales, all branches: monthly review 9.6 → about 6 s, analysis 23.5 → about 11 s, longest stop for everyone else 3.7 → 0.5 s. Answers compared field by field before and after: no difference. Still slow on a busy computer (analysis up to 22 s) and not measured again at 20,000 records.
- **Tables:** names, order numbers, SKUs and descriptions have their own first line, the figures the second, shown as one row. Tallest row 349 → 95 px at 1024. Supplier aging, receivables aging, cash flow and stock movements still scroll sideways inside the table at 1024.
- **Also fixed:** a page past the end shows the last page in the two month reports; All reports returns to the same search; a wrong or refused branch is said in plain words with a button back to the app's branch, at once instead of after 7 s of retries; statuses, methods, headings, charts and the shared could-not-refresh message have Arabic (product and stock reports stay English); the debt snapshot filters and icons are no longer cut off.
- **Previous period** in the monthly review asks for totals only (`breakdown=none`). No field was removed from any answer, so installed phones are not affected.


## A18 · POS · Scanner, labels and phone printing

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/scanner` | [pages/scanner/ScannerHubPage.tsx](../../../frontend/src/pages/scanner/ScannerHubPage.tsx) | [085](../../../dream%20erp%20references/full-crawl/pages/085-pos.png) [087](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) | Scanner input, device state and product match panel. |
| `/products/labels` | [pages/products/ProductLabelsPage.tsx](../../../frontend/src/pages/products/ProductLabelsPage.tsx) | [087](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) | Batch label settings and selected preview grid. |
| `/products/:id/label` | [pages/products/ProductLabelPage.tsx](../../../frontend/src/pages/products/ProductLabelPage.tsx) | [087](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) | Single SKU label preview and print. |
| `/print-requests` | [pages/print-jobs/PhonePrintRequestsPage.tsx](../../../frontend/src/pages/print-jobs/PhonePrintRequestsPage.tsx) | [086](../../../dream%20erp%20references/full-crawl/pages/086-pos-orders.png) [089](../../../dream%20erp%20references/full-crawl/pages/089-print-settings.png) | Print queue, status filters and job detail with retry. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`scan.tsx`](../../../Mobile%20Scanner/app/scan.tsx) · [`(tabs)/scan-tab.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/scan-tab.tsx) · [`(tabs)/home/cards-needed.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/cards-needed.tsx) · [`(tabs)/home/print-bulk.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/print-bulk.tsx) · [`(tabs)/home/print-requests.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/print-requests.tsx)

**Targeted tests** `print-jobs.db.integration.test.ts`, `branch-scope-db.integration.test.ts` for affected paths.

**Pass when** Scan, preview and reprint target the same SKU. Existing rollout and device guards still apply.

_Built 2026-12-29, on this branch only, not released._

- **Built:** `/scanner` has the scanner input and product match beside the phone state, and the matched product stays in the address. Batch and single labels have the settings beside the preview, with Back to the same list. `/print-requests` is a paged table with status filters kept in the address, and each job has its own page `/print-requests/:jobId` with its items, Print, Dismiss and print again. No field or server answer changed, so installed phones are not affected. Label sizes, printer settings, saved presets and the secret preset flag are unchanged.
- **Fixed:** an old scan answer can no longer replace a newer one; an unread phone or session list is no longer shown as off or empty; a refused scanner action says the server's reason. Printing several copies gave two labels the same internal key. A wrong size or copy count is said beside the field and stops printing. A double click prints or retries once, and a job already handled by someone else says who. A missing product says so instead of retrying for seconds, and an archived one is said.
- **ERP comparison:** [Odoo](https://apps.odoo.com/apps/modules/17.0/garazd_product_label) label wizards set a count per product, allow removing items and preview before printing; print queues with status and retry are mostly [add-on modules](https://apps.odoo.com/apps/modules/20.0/label_queue). Taken: preview beside settings, and a queue with status and print again. Left out: a count per product in a batch and label designers (B08C). The one search found nothing on ERPNext.
- **Checked:** frontend typecheck; tests of the changed code (print requests 13 of 13 after the last change; label pages, scanner and product component tests in the run before it); the four screens with a few made-up products and jobs at 1440 and 1024 px (the request list at 1440 before its last column merge); print layout of the single and batch label pages emulated on screen.
- **Not checked:** `print-jobs.db.integration.test.ts` and `branch-scope-db.integration.test.ts` (not run, on the owner's order), a real printer or paper, PDF export from the real app, a phone, Arabic right-to-left layout, a staff sign-in on screen, a lost connection and the failed or archived states on screen (tests only).
- **Found, not fixed:** on the default custom 50×30 mm sheet label a two-line product name with a price pushes the barcode out of the label, so it is missing on screen and would be on paper (3 of 5 made-up products). Label dimensions were left as they are. The 72×50 and 58×40 sizes were not checked for this.
- **Release order:** PC only, server unchanged. No phone update is needed.

_After review, 2026-12-29:_

- **Fixed:** the barcode is now always whole on a printed label. The bars keep their size and the text gives way in steps (`label-fit.ts`, `[data-density]` in `index.css`); a label that already fitted is unchanged. If the barcode still cannot fit, the page says so and Print is off. This was already wrong in 2.16.0. On compact labels the price prints without the word "Price".
- **Fixed:** label warnings count the products and fold the names away; an empty label page leads to Products; the scan result no longer has an Open button that did nothing; a print request row shows its first product, "+N more", and who printed or dismissed it; recent scans are kept per person.
- **Checked:** frontend typecheck; the four test files of the changed code; 30 label combinations of 50×30, 58×40 and 72×50 measured in a browser; 800 labels at once; the label and request pages at 1024 px with made-up answers.
- **Not checked:** real paper and a real scan of a 50×30 label, the desktop app's print and PDF, and the two database tests named above.

## A19 · POS · Price cards and configuration

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/products/pricing-cards` | [pages/products/ProductPricingCardsPage.tsx](../../../frontend/src/pages/products/ProductPricingCardsPage.tsx) | [087](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) [089](../../../dream%20erp%20references/full-crawl/pages/089-print-settings.png) | Batch price card selection and grid. |
| `/products/:id/pricing-card` | [pages/products/ProductPricingCardPage.tsx](../../../frontend/src/pages/products/ProductPricingCardPage.tsx) | [087](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) | Single card preview and print. |
| `/pricing-cards` | [pages/pricing-cards/PricingCardsPage.tsx](../../../frontend/src/pages/pricing-cards/PricingCardsPage.tsx) | [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) [089](../../../dream%20erp%20references/full-crawl/pages/089-print-settings.png) | Admin configuration index and template chooser. |
| `/pricing-cards/shop-profile` | [pages/pricing-cards/ShopProfileSettingsPage.tsx](../../../frontend/src/pages/pricing-cards/ShopProfileSettingsPage.tsx) | [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) | Shop identity and branding form. |
| `/pricing-cards/feature-icons` | [pages/pricing-cards/FeatureIconsPage.tsx](../../../frontend/src/pages/pricing-cards/FeatureIconsPage.tsx) | [145](../../../dream%20erp%20references/full-crawl/pages/145-ui-images.png) [165](../../../dream%20erp%20references/full-crawl/pages/165-icon-fontawesome.png) | Searchable icon library and upload dialog. |
| `/pricing-cards/brand-logos` | [pages/pricing-cards/BrandLogosPage.tsx](../../../frontend/src/pages/pricing-cards/BrandLogosPage.tsx) | [026](../../../dream%20erp%20references/full-crawl/pages/026-brands.png) [145](../../../dream%20erp%20references/full-crawl/pages/145-ui-images.png) | Logo grid and brand editor. |
| `/pricing-cards/templates` | [pages/pricing-cards/PricingCardTemplatesPage.tsx](../../../frontend/src/pages/pricing-cards/PricingCardTemplatesPage.tsx) | [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) | Template gallery and preview. |
| `/pricing-cards/templates/assignments` | [pages/pricing-cards/PricingCardTemplateAssignmentsPage.tsx](../../../frontend/src/pages/pricing-cards/PricingCardTemplateAssignmentsPage.tsx) | [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) [108](../../../dream%20erp%20references/full-crawl/pages/108-roles-permissions.png) | Assignment matrix and filters. |
| `/pricing-cards/templates/:templateId` | [pages/pricing-cards/PricingCardTemplateEditorPage.tsx](../../../frontend/src/pages/pricing-cards/PricingCardTemplateEditorPage.tsx) | [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) [089](../../../dream%20erp%20references/full-crawl/pages/089-print-settings.png) | Editor and live print preview. |

**Targeted tests** `print-jobs.db.integration.test.ts`, `products-create-role-db.integration.test.ts` for affected paths.

**Pass when** Single, bulk and template previews preserve assignments, logos and print dimensions.

_Built 2026-12-29, on this branch only, not released._

- **Built:** all nine screens use the shared headers, Back, loading, read-failed and pager pieces. The card list has its search, brand, template, "missing template" and page in the address, 24 to a page. Template gallery shows real card previews. Editing one card's text is now a full page (`?edit=1`), not a window. Shop profile, template editor and assignments warn before leaving unsaved changes and say when somebody else changed the same record. Card drawing, template sizes, saved assignments and the server are unchanged.
- **Fixed:** previews now match print (bulk PDF uses A4 paper; the card edit preview shows the shop logo and staff price code; the template preview shows the shop's logo and obeys the feature limit). A bad card tweak or zero width no longer crashes the card, and one person's tweaks no longer show to the next person. Editing a brand logo's name without a new file was always refused. Brands that already had a logo could be listed as having none. The card list asked for 60 products in a way the server ignored, so it stopped at the first page. Saving the shop logo wiped other typed details, and an empty "valid days" box saved 0. The template editor showed an empty form while loading. Wrong entries, wrong or oversized images and taken names are said beside the field, and a double click saves, uploads or prints once.
- **ERP comparison:** Odoo offers fixed label layouts from a Print Labels button, and [add-on designers](https://apps.odoo.com/apps/modules/20.0/eg_label_designer) add a template form with paper size and a visual preview. Taken: the preview beside the settings and a gallery of templates with previews. Left out: drag-and-drop and X/Y positioning (B08C). The one search found nothing on ERPNext.
- **Checked:** frontend typecheck; the 18 test files of the changed code, 149 tests (one file rerun alone after its test worker did not start); the nine screens and the card edit page with made-up products at 1440 and 1024 px.
- **Not checked:** `print-jobs.db.integration.test.ts` and `products-create-role-db.integration.test.ts` (not run, on the owner's order), end-to-end tests, a real printer or paper, PDF export and print from the desktop app, a phone, a staff sign-in on screen, saving or uploading by hand on screen, a lost connection and the refused states on screen (tests only).
- **Found, not fixed:** on "Legacy Large 72x50" a two-line product name has its second line hidden behind the price, on screen and so on paper. The card layout was left as it is. On the card list the "template" and "missing template" filters look at the current page only (said on screen). Assignments read at most 100 pricing presets.
- **Release order:** PC only, server unchanged. No phone update is needed.

_After review, 2026-12-29:_

- **Fixed:** a price card always prints its whole name, model and barcode. If they do not fit, the name may take more lines and the text shrinks in steps (`card-fit.ts`, `--pricing-card-fit` in `PricingCard.css`); the bars keep their size and a card that already fitted is unchanged. If they still cannot fit, the page says so and Print is off. Four of the five templates cut names before A19 too.
- **Fixed on the card edit page:** a rename shows on a card with a staff price code; a clash only replaces the field both people changed; staff may correct specifications while name and model are locked; one Back leaves the card; icon choices apply on Save, and all of the product's icons stay on offer; below 1280 px the preview stands above the form.
- **Fixed on the lists:** the template and "missing template" filters search all products on the server (`cardTemplateId`, `missingCardTemplate` on `GET /products`); a brand's chip opens the logo form with its name.
- **Checked:** both typechecks; the 14 test files of the changed code; 25 template and product combinations measured in a browser; the edit, filter and logo steps with made-up products, as admin and as staff; the edit pages at 1024 px.
- **Not checked:** real paper, the desktop app's print and PDF, and the database tests named above.
- **Release order:** PC only, server and screens together. No phone update is needed.

## A20 · Support · Repairs and Warranty

- [x] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/service` | [pages/service/ServiceJobsPage.tsx](../../../frontend/src/pages/service/ServiceJobsPage.tsx) | [093](../../../dream%20erp%20references/full-crawl/pages/093-maintenance.png) [101](../../../dream%20erp%20references/full-crawl/pages/101-tickets.png) | Repair register with warranty filters and intake form. |
| `/service/:id` | [pages/service/ServiceJobDetailsPage.tsx](../../../frontend/src/pages/service/ServiceJobDetailsPage.tsx) | [195](../../../dream%20erp%20references/full-crawl/pages/195-ticket-details.png) [093](../../../dream%20erp%20references/full-crawl/pages/093-maintenance.png) | Job summary, parts, photos, warranty and repair history. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/home/repair-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/repair-new.tsx) · [`(tabs)/home/repairs.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/repairs.tsx) · [`(tabs)/home/warranty.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/warranty.tsx) · [`(tabs)/home/repair/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/repair/%5Bid%5D.tsx)

**Targeted tests** `service-job-photos-db.integration.test.ts`, `branch-scope-db.integration.test.ts` for affected paths.

**Pass when** Repair numbers, warranties, photos and customer links remain distinct from tickets.

_Built, 2026-12-30:_

- **Built:** the repair register and job page use the shared header, table, pager and status chip. New repair (`/service/new`) and Edit (`/service/:id/edit`) are full pages with a summary before saving; the New repair dialog is gone. Status, cancel and reopen stay small windows with an optional note. Search, filters, sort and page stay in the address, and old links such as `/service?customerId=` still work. Every loading, failed, refused, lost-answer and changed-meanwhile case says what happened and keeps what was typed.
- **Fixed:** the dashboard's "new repair" shortcut now opens the form; the customer page no longer leaves out jobs at company/home maintenance or in product exchange; status codes no longer show in the product panel or history; a failed read is no longer shown as "no jobs"; staff are only offered status steps the server accepts; a photo that does not load says so.
- **ERP comparison:** [Odoo Repairs](https://www.odoo.com/documentation/master/applications/inventory_and_mrp/repairs/repair_orders.html) keeps customer, product and warranty on one full-page form, with parts and notes in tabs. Taken: full-page intake and edit with warranty in view. Left out: parts and services lines (no data for them). The one search found nothing on ERPNext warranty claims.
- **Checked:** frontend typecheck; ESLint on the changed files; the tests of the changed code (`service-screens`, `service.components`, status, age, product and customer page tests); the screens with made-up data at 1440 and 1024 px as admin, and the job and edit pages (with one save) as staff.
- **Not checked:** `service-job-photos-db.integration.test.ts` and `branch-scope-db.integration.test.ts` (not run, on the owner's order), treasury tests (shared labels only gained options, defaults unchanged), end-to-end tests, a phone, real printing of the repair label, lost connection and refused states by hand on screen (tests only).
- **Left out:** no parts list or stock use (a job stores one "requested part" line only); "repair history" is the change history, admin only; photos are added from the phone only, so the PC has no wrong-file or too-large case. Server unchanged, so no list query changed.
- **Release order:** PC only. No phone update is needed.

_After review, 2026-12-30:_

- **Update status is a full page** (`/service/:id/status`), asked for by the owner. "Repairing in our workshop" asks which admin takes the repair. "Sent to service centre" and "Service centre home visit" ask whether it is under warranty: yes asks for the supplier (from the branch's suppliers, or a typed name), no asks what it will cost the customer. The cost is the job's existing Estimate. The admin, supplier, warranty and cost show on the job page and in its history. Cancel and reopen stay small windows.
- **Who may answer:** any staff member may answer what is still open. Changing a warranty or estimate already given stays with admins.
- **Server:** migration `20261231100000_service_job_repair_owner` adds two empty columns (`repairById`, `supplierId`) to repairs. New reads: `/service-jobs/repairers` and `/service-jobs/:id/suppliers` (names and phones only). All new answers are optional on the server, so phones that send only the status keep working. Moving a customer to another branch drops the supplier link and keeps the name.
- **Faults fixed:** a repair can be sent a second time, also after a hand-back and reopen (old dates stay in the history); a job closed meanwhile says to reopen it; New repair says which later changes an earlier saved try does not have; 25.5 and 25.50 are the same price in Edit; serial number, accessories, warranty provider and warranty expiry can be entered on New and Edit; a day that does not exist no longer fails the list.
- **Checked:** both typechecks; ESLint on the changed files; the repair, sync, branch-transfer, address and migration unit tests; the migration, the new server rules and the screens at 1440 or 1024 px on a throwaway database, as admin and staff.
- **Not checked:** the database suites `service-job-photos-db.integration.test.ts`, `branch-scope-db.integration.test.ts` and `customer-branch-transfer-db.integration.test.ts` (not run, on the owner's order), end-to-end tests, a real phone.
- **Release order:** PC first, then a phone update on the owner's yes. A phone sending the new answers to an older PC says the PC needs the update.

_Asked for by the owner after that, 2026-12-30:_

- **Quantity** on a repair, and the phone asks the same status questions as the PC (`20261231110000_service_job_quantity_mobile_status`).
- **Model first:** the repairs lists lead with the product model (or its name when no model is written), not the job number. The repair page starts with product, customer, company, status and its date in dark text; the job number is small under the title. "Service centre" is now "the company" everywhere in repairs.
- **Phone filters:** groups with counts (Open, With the company, Waiting, Ready, Closed, All), and a Filters button for company, warranty and when it was received. Active filters show as chips that can be removed.
- **Returned to the company:** new status (`20261231120000_service_job_company_return`), admin only, on PC and phone. It asks for the supplier, amount and day, and writes a supplier credit (the debit note) in the supplier's account in the same save. The repair stays open until the customer is settled. While the note stands a second one is refused; it is corrected in the supplier's account, and a removed one allows a new one. It moves no stock: the item belongs to the customer. Bought stock going back to a supplier is B06C.
- **Report:** Products Sent to Companies (`/reports/products-sent-to-company`, PC and phone, admin only): company, product, model, serial, customer, day sent and back, days out, warranty, status and debit note, with CSV and PDF.
- **ERP comparison:** as in Odoo and ERPNext, goods returned to a vendor make a debit note linked to their source document, and it lowers what is owed.
- **Checked:** three typechecks; ESLint on the changed files; tests of the changed files; a real return on a throwaway database (refused for staff, supplier balance lowered, second note refused, report and CSV); PC screens at 1440 and 1024 px; phone screens in the browser preview with made-up records.
- **Not checked:** the database suites named above and those of supplier transactions (not run, on the owner's order), end-to-end tests, a real phone, a return sent from a phone through the relay.

## A21 · System · Access and identity

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/login` | [pages/Login.tsx](../../../frontend/src/pages/Login.tsx) | [114](../../../dream%20erp%20references/full-crawl/pages/114-login-cover.png) [115](../../../dream%20erp%20references/full-crawl/pages/115-login-illustration.png) [116](../../../dream%20erp%20references/full-crawl/pages/116-login.png) | One centered login form using 116. Keep “Use a code” for first sign-in and forgotten passwords. |
| `/setup` | [pages/Setup.tsx](../../../frontend/src/pages/Setup.tsx) | [117](../../../dream%20erp%20references/full-crawl/pages/117-register-cover.png) [119](../../../dream%20erp%20references/full-crawl/pages/119-register.png) [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) | First-run shop and administrator setup in a grouped form. |
| `/settings/:sectionId` | [pages/settings/SettingsSectionPage.tsx](../../../frontend/src/pages/settings/SettingsSectionPage.tsx) | [107](../../../dream%20erp%20references/full-crawl/pages/107-user-management.png) [108](../../../dream%20erp%20references/full-crawl/pages/108-roles-permissions.png) [111](../../../dream%20erp%20references/full-crawl/pages/111-security-settings.png) | Restyle `/settings/accounts` ([AccountsPanel.tsx](../../../frontend/src/features/accounts/AccountsPanel.tsx)) as the user register. Keep it super admin only, with one-time codes. A permission register is new in B03A. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`branches.tsx`](../../../Mobile%20Scanner/app/branches.tsx) · [`index.tsx`](../../../Mobile%20Scanner/app/index.tsx) · [`(auth)/_layout.tsx`](../../../Mobile%20Scanner/app/%28auth%29/_layout.tsx) · [`(auth)/connection.tsx`](../../../Mobile%20Scanner/app/%28auth%29/connection.tsx) · [`(auth)/login.tsx`](../../../Mobile%20Scanner/app/%28auth%29/login.tsx)

**Targeted tests** `accountant-role-db.integration.test.ts`, `admin-without-password-db.integration.test.ts` for affected paths.

**Pass when** Sign-in, setup and role visibility match the baseline. No extra password prompts.

## A22 · System · Settings and operations

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/settings` | [pages/settings/SettingsSectionPage.tsx](../../../frontend/src/pages/settings/SettingsSectionPage.tsx) | [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) | Preserve redirect to the appropriate section. |
| `/settings/:sectionId` | [pages/settings/SettingsSectionPage.tsx](../../../frontend/src/pages/settings/SettingsSectionPage.tsx) | [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) [111](../../../dream%20erp%20references/full-crawl/pages/111-security-settings.png) [112](../../../dream%20erp%20references/full-crawl/pages/112-notifications-settings.png) [113](../../../dream%20erp%20references/full-crawl/pages/113-integrations-settings.png) | Settings navigation with separate section panels below. |

[Section registry](../../../frontend/src/pages/settings/settings-sections.ts) · Render `/settings/general` as business, tax and exchange-rate cards. Keep `/settings/accounts` as restyled in A21, `/settings/branches` as branch list and editor, `/settings/sync` as connection and pairing panels, `/settings/backup` as backup, restore and maintenance panels, `/settings/updates` as version and channel cards, and `/settings/diagnostics` as health checks with expandable detail.

**Phone screens for this area (restyled in A29–A30, not in this session)** [`update-required.tsx`](../../../Mobile%20Scanner/app/update-required.tsx) · [`(tabs)/more/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/_layout.tsx) · [`(tabs)/more/connection-log.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/connection-log.tsx) · [`(tabs)/more/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/index.tsx)

**Targeted tests** `branch-scope-db.integration.test.ts`, `sync-db.integration.test.ts` for affected paths.

**Pass when** All seven sections and deep links retain role checks and operational controls.

## A23 · Main · Overview

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/` | [features/dashboard/pages/DashboardPage.tsx](../../../frontend/src/features/dashboard/pages/DashboardPage.tsx) | [001](../../../dream%20erp%20references/full-crawl/pages/001-index.png) [005](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) | Keep retail Overview. Borrow the greeting, KPI cards, chart grid and recent activity hierarchy. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`_layout.tsx`](../../../Mobile%20Scanner/app/_layout.tsx) · [`(tabs)/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/_layout.tsx) · [`(tabs)/home/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/_layout.tsx) · [`(tabs)/home/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/index.tsx) · [`(tabs)/home/owner.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/owner.tsx) · [`(tabs)/home/notifications.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/notifications.tsx)

**Targeted tests** `branch-report-scope-db.integration.test.ts` for affected paths.

**Pass when** Overview totals and links match their source lists.

## A24 · Main · Sales dashboard

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/dashboards/sales` | [features/dashboard/pages/ModuleDashboardPages.tsx](../../../frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx) | [006](../../../dream%20erp%20references/full-crawl/pages/006-sales-dashboard.png) [043](../../../dream%20erp%20references/full-crawl/pages/043-sales-analytics.png) | Revenue trend, top products and recent sales. |

**Targeted tests** `branch-report-scope-db.integration.test.ts` for affected paths.

**Pass when** Filtered sales totals and View All links agree with source lists.

## A25 · Main · Customers dashboard

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/dashboards/customers` | [features/dashboard/pages/ModuleDashboardPages.tsx](../../../frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx) | [003](../../../dream%20erp%20references/full-crawl/pages/003-crm-dashboard.png) [078](../../../dream%20erp%20references/full-crawl/pages/078-customer-analytics.png) | Customer KPIs, segment panels and activity. |

**Targeted tests** `branch-report-scope-db.integration.test.ts` for affected paths.

**Pass when** Filtered customers totals and View All links agree with source lists.

## A26 · Main · Suppliers dashboard

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/dashboards/suppliers` | [features/dashboard/pages/ModuleDashboardPages.tsx](../../../frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx) | [007](../../../dream%20erp%20references/full-crawl/pages/007-procurement-dashboard.png) [048](../../../dream%20erp%20references/full-crawl/pages/048-procurement-analytics.png) | Supplier ranking, spending trend and recent purchases. |

**Targeted tests** `branch-report-scope-db.integration.test.ts` for affected paths.

**Pass when** Filtered suppliers totals and View All links agree with source lists.

## A27 · Main · Inventory dashboard

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/dashboards/inventory` | [features/dashboard/pages/ModuleDashboardPages.tsx](../../../frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx) | [002](../../../dream%20erp%20references/full-crawl/pages/002-inventory-dashboard.png) | Stock and value cards, category chart and movements. |

**Phone screens for this area (restyled in A29–A30, not in this session)** [`(tabs)/stock/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/_layout.tsx)

**Targeted tests** `branch-report-scope-db.integration.test.ts` for affected paths.

**Pass when** Filtered inventory totals and View All links agree with source lists.

## A28 · Main · After-sales dashboard

- [ ] Restyle each row below using its linked pattern. Keep all current actions and destinations.

| Current route | Source under frontend/src | Dream IDs | Presentation |
|---|---|---|---|
| `/dashboards/service` | [features/dashboard/pages/ModuleDashboardPages.tsx](../../../frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx) | [009](../../../dream%20erp%20references/full-crawl/pages/009-support-dashboard.png) | Repair volume, status and recent service jobs. Preserve distinct support reporting. |

**Targeted tests** `branch-report-scope-db.integration.test.ts` for affected paths.

**Pass when** Filtered after-sales totals and View All links agree with source lists.

## A29 · Phone restyle, part 1

Start after desktop sign-off through A28. Use the existing [phone design system](../../../Mobile%20Scanner/DESIGN.md), Plus Jakarta Sans, [PC colors](../../../shared/design-tokens.json), logo blue and green only for money in or done. Use NativeWind and import Pressable from [src/ui/Pressable](../../../Mobile%20Scanner/src/ui/Pressable.tsx).

- [ ] Apply A2 to the existing phone surfaces for A3–A17. Convert wide lists to stacked cards with identity, branch, status and amount visible. Put filters in sheets and group detail fields under readable headings. Keep primary actions reachable above the keyboard.
- [ ] Verify stock, transfers, supplier bills, receiving, customers, sales, returns, collections, payments, funds, expenses and reports. For accounting, style only the figures already available to the user. Shared views below indicate visual overlap, with no new phone route or access grant.
- [ ] Preserve navigation, amounts, scanned identifiers, role visibility and offline retries. Compare the same records on desktop and phone.

| Area | Expo files | Dream page IDs |
|---|---|---|
| A3 · Inventory · Products and imports | [`(tabs)/stock/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/index.tsx) · [`(tabs)/stock/price-check.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/price-check.tsx) · [`(tabs)/stock/product-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/product-new.tsx) · [`(tabs)/stock/product/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/product/%5Bid%5D.tsx) · [`(tabs)/stock/product-edit/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/product-edit/%5Bid%5D.tsx) | [024](../../../dream%20erp%20references/full-crawl/pages/024-products.png) [203](../../../dream%20erp%20references/full-crawl/pages/203-add-product.png) [204](../../../dream%20erp%20references/full-crawl/pages/204-edit-product.png) |
| A4 · Inventory · Categories, brands and pricing | Shared views · [`(tabs)/stock/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/index.tsx) · [`(tabs)/stock/product-edit/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/product-edit/%5Bid%5D.tsx) | [025](../../../dream%20erp%20references/full-crawl/pages/025-categories.png) [026](../../../dream%20erp%20references/full-crawl/pages/026-brands.png) [024](../../../dream%20erp%20references/full-crawl/pages/024-products.png) [054](../../../dream%20erp%20references/full-crawl/pages/054-taxes.png) |
| A5 · Inventory · Branch stock | [`(tabs)/stock/count.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/count.tsx) · [`(tabs)/stock/adjust/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/adjust/%5Bid%5D.tsx) · [`(tabs)/stock/exceptions.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/exceptions.tsx) · [`(tabs)/stock/exception/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/exception/%5Bid%5D.tsx) | [028](../../../dream%20erp%20references/full-crawl/pages/028-inventory.png) [031](../../../dream%20erp%20references/full-crawl/pages/031-manage-stock.png) [032](../../../dream%20erp%20references/full-crawl/pages/032-stock-adjustment.png) [033](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) [203](../../../dream%20erp%20references/full-crawl/pages/203-add-product.png) |
| A6 · Inventory · Transfers | [`(tabs)/stock/transfer-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/transfer-new.tsx) · [`(tabs)/stock/transfers.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/transfers.tsx) · [`(tabs)/stock/transfer/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/transfer/%5Bid%5D.tsx) | [033](../../../dream%20erp%20references/full-crawl/pages/033-stock-transfer.png) [205](../../../dream%20erp%20references/full-crawl/pages/205-add-sales.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) |
| A7 · Inventory · Suppliers and Purchase · Bills | [`(tabs)/suppliers/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/_layout.tsx) · [`(tabs)/suppliers/bill.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/bill.tsx) · [`(tabs)/suppliers/inbox.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/inbox.tsx) · [`(tabs)/suppliers/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/index.tsx) · [`(tabs)/suppliers/invoice.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/invoice.tsx) · [`(tabs)/suppliers/payment.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/payment.tsx) · [`(tabs)/suppliers/pending-bills.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/pending-bills.tsx) · [`(tabs)/suppliers/detail/[id]/bills.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/bills.tsx) · [`(tabs)/suppliers/detail/[id]/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/index.tsx) · [`(tabs)/suppliers/detail/[id]/purchases.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/purchases.tsx) · [`(tabs)/suppliers/detail/[id]/statement.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/suppliers/detail/%5Bid%5D/statement.tsx) | [029](../../../dream%20erp%20references/full-crawl/pages/029-suppliers.png) [047](../../../dream%20erp%20references/full-crawl/pages/047-vendors.png) [174](../../../dream%20erp%20references/full-crawl/pages/174-contact-details.png) [056](../../../dream%20erp%20references/full-crawl/pages/056-income-summary.png) [224](../../../dream%20erp%20references/full-crawl/pages/224-purchase-details.png) [044](../../../dream%20erp%20references/full-crawl/pages/044-purchases.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) |
| A8 · Purchase · Receiving | [`(tabs)/stock/receive.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/receive.tsx) | [044](../../../dream%20erp%20references/full-crawl/pages/044-purchases.png) [223](../../../dream%20erp%20references/full-crawl/pages/223-add-purchase.png) [224](../../../dream%20erp%20references/full-crawl/pages/224-purchase-details.png) [225](../../../dream%20erp%20references/full-crawl/pages/225-edit-purchase.png) |
| A9 · Sales · Customers | [`(tabs)/sell/customer/[id]/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/index.tsx) · [`(tabs)/sell/customer/[id]/statement.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/statement.tsx) | [034](../../../dream%20erp%20references/full-crawl/pages/034-customers.png) [174](../../../dream%20erp%20references/full-crawl/pages/174-contact-details.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) |
| A10 · Sales · Deposits, installments and collections | [`(tabs)/sell/receivables.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/receivables.tsx) · [`(tabs)/sell/collect/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/collect/%5Bid%5D.tsx) · [`(tabs)/sell/customer/[id]/prepaid-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/prepaid-new.tsx) · [`(tabs)/sell/prepaid/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/prepaid/%5Bid%5D.tsx) · [`(tabs)/sell/prepaid/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/prepaid/index.tsx) | [036](../../../dream%20erp%20references/full-crawl/pages/036-recurring-invoices.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [040](../../../dream%20erp%20references/full-crawl/pages/040-cash-sales.png) [210](../../../dream%20erp%20references/full-crawl/pages/210-recurring-invoice-details.png) [174](../../../dream%20erp%20references/full-crawl/pages/174-contact-details.png) [195](../../../dream%20erp%20references/full-crawl/pages/195-ticket-details.png) |
| A11 · Sales · Orders and invoices | [`(tabs)/sell/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/_layout.tsx) · [`(tabs)/sell/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/index.tsx) · [`(tabs)/sell/new-order.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/new-order.tsx) · [`(tabs)/sell/orders.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/orders.tsx) · [`(tabs)/sell/order/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/order/%5Bid%5D.tsx) | [035](../../../dream%20erp%20references/full-crawl/pages/035-sales-orders.png) [205](../../../dream%20erp%20references/full-crawl/pages/205-add-sales.png) [208](../../../dream%20erp%20references/full-crawl/pages/208-edit-sales.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) [221](../../../dream%20erp%20references/full-crawl/pages/221-delivery-note-details.png) [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) |
| A12 · Sales · Returns and refunds | [`(tabs)/home/approvals.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/approvals.tsx) · [`(tabs)/home/return-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/return-new.tsx) · [`(tabs)/home/returns.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/returns.tsx) · [`(tabs)/home/return/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/return/%5Bid%5D.tsx) | [038](../../../dream%20erp%20references/full-crawl/pages/038-credit-notes.png) [041](../../../dream%20erp%20references/full-crawl/pages/041-refunds.png) [213](../../../dream%20erp%20references/full-crawl/pages/213-credit-notes-details.png) [212](../../../dream%20erp%20references/full-crawl/pages/212-add-credit-notes-invoice.png) |
| A13 · Sales · Ledger, payments and receipts | [`(tabs)/sell/payment.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/payment.tsx) · [`(tabs)/sell/receipt/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/receipt/%5Bid%5D.tsx) | [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [052](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) |
| A14 · Finance · Funds box and daily close | [`(tabs)/home/handover.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/handover.tsx) · [`(tabs)/home/handovers-waiting.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/handovers-waiting.tsx) · [`(tabs)/home/my-cash.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/my-cash.tsx) | [005](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [052](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) [207](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) |
| A15 · Finance · Expenses, cheques and exchange | [`(tabs)/home/cheques.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/cheques.tsx) · [`(tabs)/home/expense.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/expense.tsx) · [`(tabs)/home/cheque/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/cheque/%5Bid%5D.tsx) · [`(tabs)/sell/customer/[id]/cheque.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/customer/%5Bid%5D/cheque.tsx) | [049](../../../dream%20erp%20references/full-crawl/pages/049-expenses.png) [050](../../../dream%20erp%20references/full-crawl/pages/050-expense-category.png) [051](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) [052](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) |
| A16 · Finance · Accounting | Shared views · [`(tabs)/more/reports.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/reports.tsx) · [`(tabs)/more/report/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/report/%5Bid%5D.tsx) | [005](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) [057](../../../dream%20erp%20references/full-crawl/pages/057-profit-loss.png) [058](../../../dream%20erp%20references/full-crawl/pages/058-income-expense.png) |
| A17 · Finance · Reports | [`(tabs)/more/reports.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/reports.tsx) · [`(tabs)/more/report/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/report/%5Bid%5D.tsx) | [055](../../../dream%20erp%20references/full-crawl/pages/055-expense-summary.png) [056](../../../dream%20erp%20references/full-crawl/pages/056-income-summary.png) [057](../../../dream%20erp%20references/full-crawl/pages/057-profit-loss.png) [058](../../../dream%20erp%20references/full-crawl/pages/058-income-expense.png) [059](../../../dream%20erp%20references/full-crawl/pages/059-tax-summary.png) [043](../../../dream%20erp%20references/full-crawl/pages/043-sales-analytics.png) [048](../../../dream%20erp%20references/full-crawl/pages/048-procurement-analytics.png) |

**Targeted tests** · Run changed phone screen tests, affected supplier, sales, receivables, cheque and funds tests, phone typecheck and changed-file lint. Apply the shared-backend rule above.

**Pass when** On a real phone, list, filter, detail and back navigation preserve context. A receipt and a return reconcile to the same desktop records, with no duplicate actions or newly visible data. Keep the build unpublished for A30.

**One phone release for A29 and A30.** An over-the-air update reaches every staff phone on the targeted app version and channel. Never publish these sessions separately. Test both parts together on a real phone using an APK or development build. When requesting the owner’s explicit go-ahead, name the exact app version, channel and affected staff phones. Publish both parts together as one update only after approval. If a native module changes, ship a new APK instead of an over-the-air update. The same testing and approval requirements apply.

## A30 · Phone restyle, part 2

Continue on the same unpublished phone build. Use the existing [phone design system](../../../Mobile%20Scanner/DESIGN.md), Plus Jakarta Sans, [PC colors](../../../shared/design-tokens.json), logo blue and green only for money in or done. Use NativeWind and import Pressable from [src/ui/Pressable](../../../Mobile%20Scanner/src/ui/Pressable.tsx).

- [ ] Apply A2 stacked cards, filter sheets, readable details and reachable actions to A18–A28. Check scan results, label and price card previews, print requests, repairs, access, settings and existing dashboard panels. Preserve each dashboard’s authorized metrics and drilldowns.
- [ ] Restyle the tabs, header, branch picker and sign out. Preserve safe areas, navigation history, branch scope and session behavior. Check sign out removes the prior user’s visible data.
- [ ] Test both A29 and A30 together on a real phone. Verify narrow screens, Arabic RTL, camera permissions, offline recovery, branch switching and sign out. Record the tested version, channel, device and results.

| Area | Expo files | Dream page IDs |
|---|---|---|
| A18 · POS · Scanner, labels and phone printing | [`scan.tsx`](../../../Mobile%20Scanner/app/scan.tsx) · [`(tabs)/scan-tab.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/scan-tab.tsx) · [`(tabs)/home/cards-needed.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/cards-needed.tsx) · [`(tabs)/home/print-bulk.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/print-bulk.tsx) · [`(tabs)/home/print-requests.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/print-requests.tsx) | [085](../../../dream%20erp%20references/full-crawl/pages/085-pos.png) [087](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) [086](../../../dream%20erp%20references/full-crawl/pages/086-pos-orders.png) [089](../../../dream%20erp%20references/full-crawl/pages/089-print-settings.png) |
| A19 · POS · Price cards and configuration | Shared views · [`(tabs)/home/cards-needed.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/cards-needed.tsx) · [`(tabs)/home/print-bulk.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/print-bulk.tsx) | [087](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) [089](../../../dream%20erp%20references/full-crawl/pages/089-print-settings.png) [037](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) [145](../../../dream%20erp%20references/full-crawl/pages/145-ui-images.png) [165](../../../dream%20erp%20references/full-crawl/pages/165-icon-fontawesome.png) [026](../../../dream%20erp%20references/full-crawl/pages/026-brands.png) [108](../../../dream%20erp%20references/full-crawl/pages/108-roles-permissions.png) |
| A20 · Support · Repairs and Warranty | [`(tabs)/home/repair-new.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/repair-new.tsx) · [`(tabs)/home/repairs.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/repairs.tsx) · [`(tabs)/home/warranty.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/warranty.tsx) · [`(tabs)/home/repair/[id].tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/repair/%5Bid%5D.tsx) | [093](../../../dream%20erp%20references/full-crawl/pages/093-maintenance.png) [101](../../../dream%20erp%20references/full-crawl/pages/101-tickets.png) [195](../../../dream%20erp%20references/full-crawl/pages/195-ticket-details.png) |
| A21 · System · Access and identity | [`branches.tsx`](../../../Mobile%20Scanner/app/branches.tsx) · [`index.tsx`](../../../Mobile%20Scanner/app/index.tsx) · [`(auth)/_layout.tsx`](../../../Mobile%20Scanner/app/%28auth%29/_layout.tsx) · [`(auth)/connection.tsx`](../../../Mobile%20Scanner/app/%28auth%29/connection.tsx) · [`(auth)/login.tsx`](../../../Mobile%20Scanner/app/%28auth%29/login.tsx) | [114](../../../dream%20erp%20references/full-crawl/pages/114-login-cover.png) [115](../../../dream%20erp%20references/full-crawl/pages/115-login-illustration.png) [116](../../../dream%20erp%20references/full-crawl/pages/116-login.png) [117](../../../dream%20erp%20references/full-crawl/pages/117-register-cover.png) [119](../../../dream%20erp%20references/full-crawl/pages/119-register.png) [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) [107](../../../dream%20erp%20references/full-crawl/pages/107-user-management.png) [108](../../../dream%20erp%20references/full-crawl/pages/108-roles-permissions.png) [111](../../../dream%20erp%20references/full-crawl/pages/111-security-settings.png) |
| A22 · System · Settings and operations | [`update-required.tsx`](../../../Mobile%20Scanner/app/update-required.tsx) · [`(tabs)/more/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/_layout.tsx) · [`(tabs)/more/connection-log.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/connection-log.tsx) · [`(tabs)/more/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/index.tsx) | [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) [111](../../../dream%20erp%20references/full-crawl/pages/111-security-settings.png) [112](../../../dream%20erp%20references/full-crawl/pages/112-notifications-settings.png) [113](../../../dream%20erp%20references/full-crawl/pages/113-integrations-settings.png) |
| A23 · Main · Overview | [`_layout.tsx`](../../../Mobile%20Scanner/app/_layout.tsx) · [`(tabs)/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/_layout.tsx) · [`(tabs)/home/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/_layout.tsx) · [`(tabs)/home/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/index.tsx) · [`(tabs)/home/owner.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/owner.tsx) · [`(tabs)/home/notifications.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/notifications.tsx) | [001](../../../dream%20erp%20references/full-crawl/pages/001-index.png) [005](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) |
| A24 · Main · Sales dashboard | Shared views · [`(tabs)/sell/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/sell/index.tsx) · [`(tabs)/home/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/index.tsx) · [`(tabs)/home/owner.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/owner.tsx) | [006](../../../dream%20erp%20references/full-crawl/pages/006-sales-dashboard.png) [043](../../../dream%20erp%20references/full-crawl/pages/043-sales-analytics.png) |
| A25 · Main · Customers dashboard | Shared views · [`(tabs)/home/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/index.tsx) · [`(tabs)/home/owner.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/owner.tsx) | [003](../../../dream%20erp%20references/full-crawl/pages/003-crm-dashboard.png) [078](../../../dream%20erp%20references/full-crawl/pages/078-customer-analytics.png) |
| A26 · Main · Suppliers dashboard | Shared views · [`(tabs)/home/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/index.tsx) · [`(tabs)/home/owner.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/owner.tsx) | [007](../../../dream%20erp%20references/full-crawl/pages/007-procurement-dashboard.png) [048](../../../dream%20erp%20references/full-crawl/pages/048-procurement-analytics.png) |
| A27 · Main · Inventory dashboard | [`(tabs)/stock/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/stock/_layout.tsx) | [002](../../../dream%20erp%20references/full-crawl/pages/002-inventory-dashboard.png) |
| A28 · Main · After-sales dashboard | Shared views · [`(tabs)/home/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/index.tsx) · [`(tabs)/home/owner.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/home/owner.tsx) | [009](../../../dream%20erp%20references/full-crawl/pages/009-support-dashboard.png) |
| Phone shell · tabs, header, branch picker and sign out | [`branches.tsx`](../../../Mobile%20Scanner/app/branches.tsx) · [`(tabs)/more/index.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/more/index.tsx) · [`_layout.tsx`](../../../Mobile%20Scanner/app/_layout.tsx) · [`(tabs)/_layout.tsx`](../../../Mobile%20Scanner/app/%28tabs%29/_layout.tsx) | [001](../../../dream%20erp%20references/full-crawl/pages/001-index.png) [005](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) [110](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) [111](../../../dream%20erp%20references/full-crawl/pages/111-security-settings.png) [112](../../../dream%20erp%20references/full-crawl/pages/112-notifications-settings.png) [113](../../../dream%20erp%20references/full-crawl/pages/113-integrations-settings.png) |

**Targeted tests** · Run changed phone screen tests, branch-selection.test.ts, token-session.test.ts, card-model.test.ts and relevant scanner and print tests. Run phone typecheck and changed-file lint. Apply the shared-backend rule above.

**Pass when** Both parts pass the combined real-phone check. Existing tabs, branch access, print queue, repairs and dashboard links still work. Run targeted tests before the merge. Passing them does not authorize publication.

**One phone release for A29 and A30.** An over-the-air update reaches every staff phone on the targeted app version and channel. Never publish these sessions separately. Test both parts together on a real phone using an APK or development build. When requesting the owner’s explicit go-ahead, name the exact app version, channel and affected staff phones. Publish both parts together as one update only after approval. If a native module changes, ship a new APK instead of an over-the-air update. The same testing and approval requirements apply.
