# 06 · Purchasing, receiving and vendors

[Master plan](../README.md) · Previous [Customers, sales documents and returns](../05-sales/README.md) · Next [Finance, treasury, tax and reports](../07-finance/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 04 and the document editor in 05  
**Existing touchpoints** [frontend/src/pages/suppliers](../../../frontend/src/pages/suppliers) · [frontend/src/pages/inventory/InventoryOnboardingPage.tsx](../../../frontend/src/pages/inventory/InventoryOnboardingPage.tsx) · [frontend/src/features/suppliers](../../../frontend/src/features/suppliers) · [backend/src/features/suppliers](../../../backend/src/features/suppliers) · [backend/src/features/inventory](../../../backend/src/features/inventory)  
**Regression anchor** [e2e/critical.spec.ts](../../../e2e/critical.spec.ts)

Use Supplier, SupplierReceiving, SupplierReceivingItem, SupplierPurchaseLine and SupplierTransaction through SupplierReceivingsService, SupplierPurchasesService and SupplierTransactionsService. Reuse Product and applyInventoryCost for one cross-branch average. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Supplier, supplier bill, transaction, product cost and resulting branch stock changes | Synced | Allowed | Now |
| PO, vendor-specific metadata, return authoring and procurement reports | PC-only | Denied | Desktop |
| Purchase VAT presentation and receipt reconciliation details | PC-only | Denied | Desktop |

**Staff phone impact.** Synced supplier balances, gross product costs and branch stock change. Check old phone submissions for repeated VAT and ensure unauthorized phones never receive cost.

Work through the sessions below in order. Apply the [checkpoint rules](../README.md#delivery-rules) to each change.

## B06A · Vendor records and purchase orders

**Checklist**

- [ ] 047. Display code, vendor name, contact person, email, phone, country and status. Use create and edit dialogs. Link back to supplier profile and statement. Prevent double balances when the same party is shown in Inventory.
- [ ] Bring Waiting for stock lines from B04D into a purchase queue. Link each selected line to the PO and receipt. A retry must never double the order quantity. Preserve the original waiting customer link.
- [ ] 045 and 226–228. List PO ID, supplier, requestor, order date, expected date, amount, status and actions. Apply the phase 05 editor with order reference, expected delivery, payment terms, requester and draft, approval, receipt and cancellation states. Preview order without moving stock or cash.

**Pass when** A vendor links to the same supplier balance. Saving or printing an order moves no cash or stock.

**Targeted tests** supplier-purchase-db.integration.test.ts, supplier-payables-db.integration.test.ts and new PO reference checks.

Additional captures · [16 purchase orders](../../../dream%20erp%20references/16-purchase-orders.png)

| Full page | Related dialogs and drawers |
|---|---|
| [045 purchase orders](../../../dream%20erp%20references/full-crawl/pages/045-purchase-orders.png) | — |
| [047 vendors](../../../dream%20erp%20references/full-crawl/pages/047-vendors.png) | [add vendor modal](../../../dream%20erp%20references/full-crawl/modals/047-vendors--add-vendor-modal.png) · [edit vendor modal](../../../dream%20erp%20references/full-crawl/modals/047-vendors--edit-vendor-modal.png) |
| [226 add purchase order](../../../dream%20erp%20references/full-crawl/pages/226-add-purchase-order.png) | — |
| [227 purchase order details](../../../dream%20erp%20references/full-crawl/pages/227-purchase-order-details.png) | — |
| [228 edit purchase order](../../../dream%20erp%20references/full-crawl/pages/228-edit-purchase-order.png) | — |

## B06B · Receiving and purchase VAT

**Checklist**

- [ ] 044 and 223–225. Show purchase reference, supplier, purchase date, item count, amount, payment and receipt status separately. Support direct and PO-linked purchases, partial receipts, supplier bill reference, receipt attachments and print. Link existing receiving and supplier ledger actions. Outstanding quantity equals ordered less accepted receipts, adjusted only by explicit reopen decisions.
- [ ] Give the purchase screen two modes. Separate shows base plus supplier VAT. Merged uses the VAT-inclusive amount as entered. Preserve the source breakdown where known and never infer an unknown tax amount. Show the gross total before saving. Neither mode creates reclaimable VAT, sales VAT or a VAT return.
- [ ] Pass the VAT-inclusive amount once to product cost and weighted average across branches. Check purchaseCostUsd and its callers for an ex-VAT input before extending the path. Preserve historical valuations. Match receipts and final bills without capitalizing twice.

**Pass when** Two units costing 100 each plus 20 total VAT and two units entered at 110 inclusive both yield 220 total in separate runs. With two prior units at 90 the shared average is 100 in either run. Replaying receipt or bill changes nothing.

**Targeted tests** supplier-receiving-db.integration.test.ts, supplier-purchase-db.integration.test.ts, inventory-cost-db.integration.test.ts and supplier-sources-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [044 purchases](../../../dream%20erp%20references/full-crawl/pages/044-purchases.png) | — |
| [223 add purchase](../../../dream%20erp%20references/full-crawl/pages/223-add-purchase.png) | — |
| [224 purchase details](../../../dream%20erp%20references/full-crawl/pages/224-purchase-details.png) | — |
| [225 edit purchase](../../../dream%20erp%20references/full-crawl/pages/225-edit-purchase.png) | — |

## B06C · Purchase returns and performance

**Checklist**

- [ ] 046 and 229–231. Show return ID, supplier, PO reference, return date, amount and status. Select original received lines, reason, date and quantity. Cap by accepted less previously returned quantity. Post one linked movement and supplier adjustment. Keep posted previews immutable.
- [ ] 007. Show spend, order count, on-time delivery and average PO value with sparklines. Follow with supplier ranking and monthly spend, payments and top orders, supplier performance, spend by category, status split and recent procurement activity. 048 pairs total spend, active POs, suppliers and lead time with supplier, requestor, PO count, spend, average lead time, on-time percentage and status. Base lead time on dated receipts and identify missing expected dates.

**Pass when** Order ten, receive six and return two. The PO still has four unreceived, stock increased by four and supplier balance reflects the credited two. Replay the receipt, try returning five more and verify no extra postings. Print all three documents and compare IDs. Reverse the attributable gross cost once, with no VAT receivable.

**Targeted tests** supplier-sources-db.integration.test.ts, inventory-sources-db.integration.test.ts and treasury-corrections-db.integration.test.ts.

Additional captures · [17 purchase return](../../../dream%20erp%20references/17-purchase-return.png)

| Full page | Related dialogs and drawers |
|---|---|
| [007 procurement dashboard](../../../dream%20erp%20references/full-crawl/pages/007-procurement-dashboard.png) | — |
| [046 purchase return](../../../dream%20erp%20references/full-crawl/pages/046-purchase-return.png) | — |
| [048 procurement analytics](../../../dream%20erp%20references/full-crawl/pages/048-procurement-analytics.png) | — |
| [229 add purchase return](../../../dream%20erp%20references/full-crawl/pages/229-add-purchase-return.png) | — |
| [230 purchase return details](../../../dream%20erp%20references/full-crawl/pages/230-purchase-return-details.png) | — |
| [231 edit purchase return](../../../dream%20erp%20references/full-crawl/pages/231-edit-purchase-return.png) | — |
