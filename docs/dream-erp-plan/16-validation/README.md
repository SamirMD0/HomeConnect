# 16 · Parity review and staged release

[Master plan](../README.md) · Previous [Plans, add-ons and membership transactions](../15-membership/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 01–15, without the skipped 09 and 11  
**Existing touchpoints** [e2e/sidebar-visual.spec.ts](../../../e2e/sidebar-visual.spec.ts) · [e2e/dashboard-visual.spec.ts](../../../e2e/dashboard-visual.spec.ts) · [e2e/critical.spec.ts](../../../e2e/critical.spec.ts) · [e2e/electron.spec.ts](../../../e2e/electron.spec.ts) · [backend/prisma/schema.prisma](../../../backend/prisma/schema.prisma)  
**Regression anchor** [e2e/critical.spec.ts](../../../e2e/critical.spec.ts)

Audit every row in the Stage A map, every business page, each dialog and the phase 02 design examples in light mode. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Validation fixtures only, no new production records or APIs | PC-only | Denied | Desktop |

**Staff phone impact.** Recheck all flagged record families on the staff rollout build.

Work through the sessions below in order. Apply the [checkpoint rules](../README.md#delivery-rules) to each change.

## B16A · Light-mode parity and locked access

**Checklist**

- [ ] Capture deterministic screenshots at 1440 × 900 and full page in English light mode. Compare rail width, scroll, top bar, type hierarchy, panel order, charts, table columns, row density, footer, overlay size, backdrop, filled edit and empty create states. Record each difference by page ID, reason, owner and decision. Mask variable dates and personal data only.
- [ ] Use Dream for layout and data display. Compare colors to Home Connect’s light-gray gradient, glass rail, translucent panels and logo blue. Green is only for money in, paid, in stock and done.
- [ ] Repeat critical journeys in the RTL layout (Arabic text only on screens that still have it), light mode, compact rail, tablet and narrow viewport, keyboard-only and Electron. Verify menus near window edges, modal focus, zoom, chart alternatives, labels, print scaling and long mixed-script names.
- [ ] Seed two branches, ADMIN, EMPLOYEE and ACCOUNTANT, USD and LBP, zero and low stock, inactive masters, empty and multipage lists. Test direct hashes, export, print, cached views after permission changes, branch switch and locked children. Compare every dashboard total with the same filters on the register.
- [ ] Repeat the exact phase 01 Applications lock checks on desktop and phone entry points. Verify every non-Applications destination opens for its permitted roles. Check the manual screen lock independently.

**Pass when** All approved screen differences are documented. Keyboard and direct-link tests preserve the locked hierarchy.

**Targeted tests** Sidebar.test.tsx, TopBarActions.test.tsx, app-authorization-meta.test.ts, mobile-api-gateway.test.ts and branch-scope-db.integration.test.ts.

Additional captures · [00 dashboard](../../../dream%20erp%20references/00-dashboard.png) · [10 inventory](../../../dream%20erp%20references/10-inventory.png)

| Full page | Related dialogs and drawers |
|---|---|
| [010 chat](../../../dream%20erp%20references/full-crawl/pages/010-chat.png) | — |
| [023 layout rtl](../../../dream%20erp%20references/full-crawl/pages/023-layout-rtl.png) | — |
| [024 products](../../../dream%20erp%20references/full-crawl/pages/024-products.png) | [product details modal](../../../dream%20erp%20references/full-crawl/modals/024-products--product-details-modal.png) |
| [108 roles permissions](../../../dream%20erp%20references/full-crawl/pages/108-roles-permissions.png) | [add role modal](../../../dream%20erp%20references/full-crawl/modals/108-roles-permissions--add-role-modal.png) · [edit role modal](../../../dream%20erp%20references/full-crawl/modals/108-roles-permissions--edit-role-modal.png) · [permission modal](../../../dream%20erp%20references/full-crawl/modals/108-roles-permissions--permission-modal.png) |
| [195 ticket details](../../../dream%20erp%20references/full-crawl/pages/195-ticket-details.png) | — |

## B16B · Reconciliation and release

**Checklist**

- [ ] Trace PO → receipt → transfer → POS sale → partial return → refund → treasury close → journal and reports. Check quantities, linked IDs and currency after retry, restart and concurrent edits. Repeat with quote → order → partial delivery. Exercise all modules from CRM through customer membership and compare both VAT modes, box reversals and stock deduction timing.
- [ ] Rehearse an older phone reconnecting to the PC via LAN and relay. Replay one sale and verify a single voucher, deduction, debt outcome and notification.
- [ ] Preserve existing import, pricing cards, scanner and phone sync, deposits, installments, collections, service, backup, restore, diagnostics and update journeys. Verify old bookmarks and existing roles. Run the checks in the master plan and attach results to the phase review.
- [ ] Rehearse additive migrations and restore on a disposable copy. Compare counts, original balances, outstanding receivables, stock per branch and journal totals before and after. Enable one module at a time for a pilot branch. On a discrepancy disable its new entry points and writes, retain posted data and reconcile before resuming. Never replay successful postings as a rollback.

- [ ] Verify automatic issue, catch-up drafts, asset custodians, monthly depreciation, immutable documents, business-hours SLA and the customer membership debt and receipt chain.

**Pass when** Each linked screen is marked matched, adapted to shop rules, a component design example or locked under Applications with evidence. No unexplained differences in balances, unauthorized disclosures, broken prior routes, duplicate postings or accessible Applications children remain. Record the release decision and recovery owner.

**Targeted tests** counter-payments-db.integration.test.ts, inventory-cost-db.integration.test.ts, treasury-close-db.integration.test.ts, reports-db.integration.test.ts and sync-db.integration.test.ts. Then run the full suites once, as the master plan sets out.

Additional captures · [01 pos](../../../dream%20erp%20references/01-pos.png)

| Full page | Related dialogs and drawers |
|---|---|
| [035 sales orders](../../../dream%20erp%20references/full-crawl/pages/035-sales-orders.png) | — |
| [085 pos](../../../dream%20erp%20references/full-crawl/pages/085-pos.png) | — |
| [227 purchase order details](../../../dream%20erp%20references/full-crawl/pages/227-purchase-order-details.png) | — |
