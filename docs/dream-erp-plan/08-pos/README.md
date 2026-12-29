# 08 · Point of sale and printing

[Master plan](../README.md) · Previous [Finance, treasury, tax and reports](../07-finance/README.md) · Next [CRM, pipeline and campaigns](../10-crm/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 04–07  
**Existing touchpoints** [frontend/src/pages/scanner/ScannerHubPage.tsx](../../../frontend/src/pages/scanner/ScannerHubPage.tsx) · [frontend/src/pages/products/ProductLabelsPage.tsx](../../../frontend/src/pages/products/ProductLabelsPage.tsx) · [frontend/src/features/print-jobs](../../../frontend/src/features/print-jobs) · [backend/src/features/print-jobs](../../../backend/src/features/print-jobs) · [backend/src/features/sales](../../../backend/src/features/sales) · [backend/src/features/treasury](../../../backend/src/features/treasury)  
**Regression anchor** [e2e/electron.spec.ts](../../../e2e/electron.spec.ts)

Use SalesOrder, SalesOrderItem, SalesOrderStockFulfillment, SalesOrdersService and SalesOrderInventoryService. Tie Debt, Payment, SalesReturnRequest, SalesReturn, CustomerCredit and CashRefund to the original sale through SalesReturnRequestsService, SalesReturnsService and SalesReturnReversalsService. Preserve saved cost on returns through applyInventoryCost. No output VAT, sales tax controls or VAT return. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| M10 cart submission, products, orders, payments, return actions and box balances | Synced | Allowed | Now |
| POS register summaries, cashier reports and dashboard | PC-only | Denied | Desktop |
| Printer settings, barcode and QR layout presets, selected print routes | PC-only | Denied | Desktop |
| Phone print requests and status | Synced | Allowed | Now |

**Staff phone impact.** M10 order, fulfillment, tender, return, stock and print state reach staff devices. Test a repeated phone submission after reconnect.

Work through the sessions below in order. Apply the [checkpoint rules](../README.md#delivery-rules) to each change.

## B08A · Cart and checkout

**Checklist**

- [ ] 085. Replace the rail on this route with Back, search, language, notifications and avatar. Use roughly two thirds for horizontally scrolling category chips, product search and four columns of image cards at 1440 px. Each card has category tag, name, price, minus, count and plus. Use logo blue for focus and selection.
- [ ] In the right panel place order ID and discard above Customer Information with customer selector, Add New and product picker. Show Product Added count and Clear All above scrollable lines containing thumbnail, code, name, price, stepper and trash. Keep both steppers synchronized. On small screens expose a persistent cart button and expandable summary.
- [ ] Extend the shipped Quick sale on the New sale page. Do not create a second cart or sales engine. Default to the cashier’s active box or the branch box. Require an eligible box for each split, use the cheque wallet for cheques and a bank box for card or transfer. Refresh balances and the M8 activity feed after payment. Employees use fully paid Quick sale. Only ADMIN and ACCOUNTANT may issue partial or debt invoices. Show discounts, VAT-free total, permitted walk-in identity, tender boxes and receipt. Preserve one sale per checkout attempt. A printer failure offers a reprint.
- [ ] Restrict custom prices below the floor and any custom exchange rate to ADMIN on the server and in the UI. Only ADMIN and ACCOUNTANT add products. They go live immediately, without draft or review. Employees see “ask an admin”. Only admins edit products or set pricing.
- [ ] Only Deduct stock releases stock. Delivered records fulfillment status without a stock write. Require an active selling-branch box in the tender currency for every payment, including each split tender.

**Pass when** Scan twice, decrement once, change category and submit twice. One sale and one deduction after Deduct stock. Split tenders reconcile by box and a reprint cannot repost.

**Targeted tests** counter-payments-db.integration.test.ts, sale-overrides-db.integration.test.ts, products-create-role-db.integration.test.ts and sales-order-stock-fulfillment-db.integration.test.ts.

Additional captures · [01 pos](../../../dream%20erp%20references/01-pos.png)

| Full page | Related dialogs and drawers |
|---|---|
| [085 pos](../../../dream%20erp%20references/full-crawl/pages/085-pos.png) | — |

## B08B · Order history, returns and register

**Checklist**

- [ ] 086. Separate Orders, Order Items, Payments, Returns, POS Registers and POS Reports tabs. Orders show ID, customer, timestamp, items, total, payment, cashier, status and action. Link line quantities, tender allocations and reversals to the order. Reconcile opening float, net tenders, counted cash and variance per register and shift with treasury close. Offer period and cashier totals.
- [ ] Reuse the cancellation, return and approval rules built in [B05B2](../05-sales/README.md) from the POS order screens. Do not implement them again.
- [ ] 004. Pair top products with monthly sales bars. Show sales, repeat customers, transaction count and gross profit sparklines, sales versus returns, category radar and recent orders. Filter to POS origin.

**Pass when** Every B05B2 cancellation and return check also passes from a POS order. Register totals, counted cash and variance match the treasury close.

**Targeted tests** sales-order-cancel-db.integration.test.ts, sales-return-requests-db.integration.test.ts, sales-returns-db.integration.test.ts, sales-return-reversals-db.integration.test.ts and treasury-close-db.integration.test.ts.

Additional captures · [02 pos orders](../../../dream%20erp%20references/02-pos-orders.png) · [03 pos dashboard](../../../dream%20erp%20references/03-pos-dashboard.png)

| Full page | Related dialogs and drawers |
|---|---|
| [004 pos dashboard](../../../dream%20erp%20references/full-crawl/pages/004-pos-dashboard.png) | — |
| [086 pos orders](../../../dream%20erp%20references/full-crawl/pages/086-pos-orders.png) | — |

## B08C · Labels and receipts

**Checklist**

- [ ] 087–089. Put barcode settings left and printable grid right. Include product, symbology, quantity, paper, per-page count and name, price and SKU switches. QR adds type, content, correction level, colors, logo and drawer for product, SKU, size, quantity and preview. Support Print Selected. Receipt settings group business header, printer, paper, copies, font, logo, cashier, auto-print and footer. Reuse existing label privacy rules and phone print queue.

**Pass when** A barcode and QR scan to the selected product. Offline printer retry produces a single reprint without money movement. No sales VAT appears.

**Targeted tests** print-jobs.db.integration.test.ts, mobile-api-gateway.test.ts and new label preview tests.

| Full page | Related dialogs and drawers |
|---|---|
| [087 barcode print](../../../dream%20erp%20references/full-crawl/pages/087-barcode-print.png) | — |
| [088 qr code print](../../../dream%20erp%20references/full-crawl/pages/088-qr-code-print.png) | [add qr code offcanvas](../../../dream%20erp%20references/full-crawl/modals/088-qr-code-print--add-qr-code-offcanvas.png) |
| [089 print settings](../../../dream%20erp%20references/full-crawl/pages/089-print-settings.png) | — |
