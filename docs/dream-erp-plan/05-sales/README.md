# 05 · Customers, sales documents and returns

[Master plan](../README.md) · Previous [Catalog, inventory and warehouses](../04-inventory/README.md) · Next [Purchasing, receiving and vendors](../06-purchase/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 04  
**Existing touchpoints** [frontend/src/pages/customers](../../../frontend/src/pages/customers) · [frontend/src/pages/sales-orders](../../../frontend/src/pages/sales-orders) · [frontend/src/features/sales-orders](../../../frontend/src/features/sales-orders) · [backend/src/features/sales](../../../backend/src/features/sales) · [backend/src/features/financial](../../../backend/src/features/financial) · [backend/src/features/documents](../../../backend/src/features/documents)  
**Regression anchor** [e2e/critical.spec.ts](../../../e2e/critical.spec.ts)

Use SalesOrder, SalesOrderItem, SalesOrderStockFulfillment, SalesOrdersService and SalesOrderInventoryService. Tie Debt, Payment, SalesReturnRequest, SalesReturn, CustomerCredit and CashRefund to the original sale through SalesReturnRequestsService, SalesReturnsService and SalesReturnReversalsService. Preserve saved cost on returns through applyInventoryCost. No output VAT, sales tax controls or VAT return. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Customers, live products, orders, lines, debt, payments, fulfillment, returns, approval and reversal actions | Synced | Allowed | Now |
| Quote and conversion metadata, delivery notes, credit documents, refund paperwork and related routes | PC-only | Denied | Desktop |
| Recurrence definitions, issue history, templates, previews, analytics and exports | PC-only | Denied | Desktop |

**Staff phone impact.** Changes to existing customers, orders, prices, stock deduction, debt, approvals and payments must round-trip on staff phones. Keep desk-only document metadata off the relay while syncing its resulting business events.

## Registers in reference order
| Page | Columns before row actions |
|---|---|
|034 Customers|Code, customer with avatar, email, phone, country, status|
|035 Orders|Order ID, customer, order date, delivery date, items, amount, status|
|036 Recurring|ID, customer, cycle, next issue, amount, status|
|038 Credit notes|Note ID, customer, invoice reference, issue date, amount, status|
|039 Quotes|Quote ID, customer, quote date, expiry, amount, status|
|040 Cash sales|Receipt ID, customer, date, items, amount, payment method, status|
|041 Refunds|Refund ID, customer, invoice reference, date, amount, method, status|
|042 Delivery|Note ID, customer, order reference, delivery date, carrier, items, status|


Work through the sessions below in order. Apply the [checkpoint rules](../README.md#delivery-rules) to each change.

## B05A · Customers, quotes, orders and shared editor

**Checklist**

- [ ] Add customer create and edit dialogs from 034. Preserve full profiles, balances and existing contact validation. Keep customer quick creation available to checkout. Separate delivery progress such as Processing, Shipped and Delivered from settlement and cancellation.
- [ ] Build one document editor for 205–222 and phase 06. Back and Preview sit above company logo, From and To beside document ID, reference, dates and type-specific controls. Editable rows contain item, quantity stepper, unit price, discount, amount and removal. Add row below. Place notes and terms opposite subtotal, discount, shipping and grand total. Support draft and final save. Use configured rounding. Only purchase documents expose VAT presentation. Preview with branding, type, number, status, addresses, dates, references, description, quantity, rate, amount, totals, Print and Edit where allowed.
- [ ] Use 215–216 and 206 for quote expiry, creation, edit and preview. Convert once into an order using 205 and 207–208. Treat a saved sale as immutable. Offer full-payment Quick sale to staff and reserve partial or debt invoices for ADMIN and ACCOUNTANT.
- [ ] Restrict custom prices below the floor and any custom exchange rate to ADMIN on the server and in the UI. Only ADMIN and ACCOUNTANT add products. They go live immediately, without draft or review. Employees see “ask an admin”. Only admins edit products or set pricing.

**Pass when** Preview and quote drafts have no financial or stock effects. Conversion creates one linked order even after retry. Products added by an accountant appear live immediately, with admin-only edit and pricing. An employee cannot add one. Both non-admin roles fail below-floor and rate override attempts.

**Targeted tests** products-create-role-db.integration.test.ts, sale-overrides-db.integration.test.ts, debts-db.integration.test.ts and new editor and conversion tests.

Additional captures · [04 sales orders](../../../dream%20erp%20references/04-sales-orders.png) · [06 sales quotes](../../../dream%20erp%20references/06-sales-quotes.png) · [20 customers](../../../dream%20erp%20references/20-customers.png)

| Full page | Related dialogs and drawers |
|---|---|
| [034 customers](../../../dream%20erp%20references/full-crawl/pages/034-customers.png) | [add customer modal](../../../dream%20erp%20references/full-crawl/modals/034-customers--add-customer-modal.png) · [edit customer modal](../../../dream%20erp%20references/full-crawl/modals/034-customers--edit-customer-modal.png) |
| [035 sales orders](../../../dream%20erp%20references/full-crawl/pages/035-sales-orders.png) | — |
| [039 sales quotes](../../../dream%20erp%20references/full-crawl/pages/039-sales-quotes.png) | — |
| [205 add sales](../../../dream%20erp%20references/full-crawl/pages/205-add-sales.png) | — |
| [206 sales quotes details](../../../dream%20erp%20references/full-crawl/pages/206-sales-quotes-details.png) | — |
| [207 sales details](../../../dream%20erp%20references/full-crawl/pages/207-sales-details.png) | — |
| [208 edit sales](../../../dream%20erp%20references/full-crawl/pages/208-edit-sales.png) | — |
| [215 add sales quotes](../../../dream%20erp%20references/full-crawl/pages/215-add-sales-quotes.png) | — |
| [216 edit sales quotes](../../../dream%20erp%20references/full-crawl/pages/216-edit-sales-quotes.png) | — |

## B05B1 · M10 New sale, cash sales and delivery

**Checklist**

**New sale shipped in 2.10.0** on PC and phone. Check the first two points and build only what is missing. The 2.10.0 notes list two limits to recheck: accountants could not make invoices on the phone, and purchasing did not see Waiting for stock lines (B06A). New work here is cash sale and delivery documents.

- [ ] Keep one New sale page on PC and phone. Use a single full page with Quick sale and Invoice modes. B08A supplies the register cart and tender UI. Search name, code or barcode and match Arabic names and phone numbers. Allow inline customer creation. Use USD by default and the daily rate for LBP.
- [ ] Show source stock by branch and location per line. Offer transfer first or sale directly from source for pickup or delivery. Route shortages to Waiting for stock. Keep the selling branch on the payment. A printed bill paid on account creates linked debt with due date. Employees use fully paid Quick sale. Only ADMIN and ACCOUNTANT may create debt or partly paid invoices.
- [ ] Use 217–219 for immediate payment receipts and 220–222 for delivery with order, carrier, date and remaining quantities. Remove schedule fields from delivery and credit notes.
- [ ] Restrict custom prices below the floor and any custom exchange rate to ADMIN on the server and in the UI. Only ADMIN and ACCOUNTANT add products. They go live immediately, without draft or review. Employees see “ask an admin”. Only admins edit products or set pricing.
- [ ] Protect money saves from repeats on the server. Creating a debt, payment plan or deposit, and converting or delivering a deposit, must accept a request ID and return the first result when it is sent again. Since A10 only the screen blocks a double click, so a retry after a lost connection can record it twice.
- [ ] Only Deduct stock releases stock. Delivered records fulfillment status without a stock write. Require an active selling-branch box in the tender currency for every payment, including each split tender.

**Pass when** Quick sale requires full payment and valid boxes. A permitted debt invoice has a due date. Delivered alone moves no units. Retrying Deduct stock cannot remove a second unit. Verify one cross-branch pickup on PC and phone.

**Targeted tests** new-sale-db.integration.test.ts, counter-payments-db.integration.test.ts, sale-overrides-db.integration.test.ts and sales-order-stock-fulfillment-db.integration.test.ts.

Additional captures · [05 cash sales](../../../dream%20erp%20references/05-cash-sales.png) · [09 delivery notes](../../../dream%20erp%20references/09-delivery-notes.png)

| Full page | Related dialogs and drawers |
|---|---|
| [040 cash sales](../../../dream%20erp%20references/full-crawl/pages/040-cash-sales.png) | — |
| [042 delivery notes](../../../dream%20erp%20references/full-crawl/pages/042-delivery-notes.png) | — |
| [217 add cash sales](../../../dream%20erp%20references/full-crawl/pages/217-add-cash-sales.png) | — |
| [218 cash sales details](../../../dream%20erp%20references/full-crawl/pages/218-cash-sales-details.png) | — |
| [219 edit cash sales](../../../dream%20erp%20references/full-crawl/pages/219-edit-cash-sales.png) | — |
| [220 add delivery notes invoice](../../../dream%20erp%20references/full-crawl/pages/220-add-delivery-notes-invoice.png) | — |
| [221 delivery note details](../../../dream%20erp%20references/full-crawl/pages/221-delivery-note-details.png) | — |
| [222 edit delivery notes invoice](../../../dream%20erp%20references/full-crawl/pages/222-edit-delivery-notes-invoice.png) | — |

## B05B2 · Credit notes, cancellation, returns and refunds

**Checklist**

- [ ] Only ADMIN can cancel. Prompt for how to handle linked debt, audit the selection and restore deducted stock once, directly or via a return. Never delete a sale. Employees initiate a sales return and cannot cancel.
- [ ] ACCOUNTANT posts returns immediately within configured limits through day two. Notify the admin and allow the admin to revert via reversal. Require prior admin approval beyond two days or outside limits.
- [ ] Use 212–214 for original invoice, reason and credited lines. Refund dialogs capture customer, reference, amount, method, status and reason. Separate credit from actual payout.

**Pass when** An employee cannot add, edit or price a product or cancel or delete a sale, and can request a return. Reject below-floor overrides and custom rates for both non-admin roles. An in-limit accountant return at two days posts at once, notifies the admin and can be reversed by that admin. A return after day two or over limit waits for approval. Only an admin can cancel, must choose the linked debt outcome and restores deducted stock exactly once even with a related return. Delivered alone moves zero units. Deduct stock moves them once. Reject a payment missing a valid box. Check an excess refund and a retried payout against the original tender and ledger.

**Targeted tests** sales-order-cancel-db.integration.test.ts, sales-order-stock-fulfillment-db.integration.test.ts, counter-payments-db.integration.test.ts, sales-returns-db.integration.test.ts, sales-return-requests-db.integration.test.ts and sales-return-reversals-db.integration.test.ts.

Additional captures · [07 credit notes](../../../dream%20erp%20references/07-credit-notes.png) · [18 refunds](../../../dream%20erp%20references/18-refunds.png)

| Full page | Related dialogs and drawers |
|---|---|
| [038 credit notes](../../../dream%20erp%20references/full-crawl/pages/038-credit-notes.png) | — |
| [041 refunds](../../../dream%20erp%20references/full-crawl/pages/041-refunds.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/041-refunds--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/041-refunds--edit-modal.png) |
| [212 add credit notes invoice](../../../dream%20erp%20references/full-crawl/pages/212-add-credit-notes-invoice.png) | — |
| [213 credit notes details](../../../dream%20erp%20references/full-crawl/pages/213-credit-notes-details.png) | — |
| [214 edit credit notes invoice](../../../dream%20erp%20references/full-crawl/pages/214-edit-credit-notes-invoice.png) | — |

## B05C · Automatic recurring invoices

**Checklist**

- [ ] Build 036 and 209–211 with schedule, start, due rule, frequency, next issue, pause, stop and per-cycle total. Automatically issue due cycles at the shop-local time from Settings. Support Issue now through the same issue operation.
- [ ] Use schedule and cycle as the unique key for timer, manual issue and retry. On PC startup create one draft per missed cycle for admin confirmation. A catch-up draft cannot post or move stock, debt or cash before confirmation. Recheck permissions when confirming.
**Pass when** Timer and Issue now racing produce one invoice for the cycle. After two missed cycles, restarting twice creates exactly two drafts and no posting. Admin confirmation issues each once.

**Targeted tests** New scheduler, time-zone, missed-cycle and duplicate issue tests plus debts-db.integration.test.ts and customer-sources-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [036 recurring invoices](../../../dream%20erp%20references/full-crawl/pages/036-recurring-invoices.png) | — |
| [209 add recurring invoice](../../../dream%20erp%20references/full-crawl/pages/209-add-recurring-invoice.png) | — |
| [210 recurring invoice details](../../../dream%20erp%20references/full-crawl/pages/210-recurring-invoice-details.png) | — |
| [211 edit recurring invoice](../../../dream%20erp%20references/full-crawl/pages/211-edit-recurring-invoice.png) | — |

## B05D · Invoice templates and sales analytics

**Checklist**

- [ ] 037. Provide five selectable General Invoice layouts, default selection and live preview. Include sender, bill-to, pay-to, line table, totals, amount in words, bank and signature areas. Support PDF and print. Provide a downloadable attachment for customer handoff. Keep the Applications inbox and compose actions locked.
- [ ] 006 and 043. Use revenue trend by interval, region map, revenue, open invoices, orders and new customers, ranked customers and products, recent transactions and sales activity. Analytics shows sales, orders, average order value and conversion with ranked product, category, units, revenue and growth. Define conversion as converted eligible quotes divided by eligible quotes for the chosen cohort and label it.

**Pass when** All five previews reconcile to the same VAT-free sale. Zero eligible quotes show unavailable conversion. Print and analytics respect branch scope.

**Targeted tests** dashboard.routes.test.ts, branch-report-scope-db.integration.test.ts and new template, period and preview tests.

Additional captures · [19 invoice templates](../../../dream%20erp%20references/19-invoice-templates.png)

| Full page | Related dialogs and drawers |
|---|---|
| [006 sales dashboard](../../../dream%20erp%20references/full-crawl/pages/006-sales-dashboard.png) | — |
| [037 invoice templates](../../../dream%20erp%20references/full-crawl/pages/037-invoice-templates.png) | — |
| [043 sales analytics](../../../dream%20erp%20references/full-crawl/pages/043-sales-analytics.png) | — |
