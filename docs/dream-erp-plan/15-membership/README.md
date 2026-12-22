# 15 · Plans, add-ons and membership transactions

[Master plan](../README.md) · Previous [Support, knowledge and service levels](../14-support/README.md) · Next [Parity review and staged release](../16-validation/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 03, 05 and 07  
**Existing touchpoints** [frontend/src/pages/settings/SettingsSectionPage.tsx](../../../frontend/src/pages/settings/SettingsSectionPage.tsx) · [backend/src/features/system](../../../backend/src/features/system) · [backend/src/features/financial](../../../backend/src/features/financial)  
**Regression anchor** [backend/src/app-authorization-meta.test.ts](../../../backend/src/app-authorization-meta.test.ts)

**Membership interpretation for owner confirmation.** The shop sells service or loyalty memberships and add-ons to its own customers. This is the implementation default. Home Connect software licensing is outside this sales flow.

Use Customer, SalesOrder, SalesOrderItem, Debt and Payment through SalesOrdersService and the same return and refund flow as B05B. Keep membership status and benefits separate from staff login rights. Treat plan pricing, entitlements and billing as separate records. Keep customer financial transactions at /ledger. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Plans, add-ons, subscriptions, entitlement limits, billing events and membership transaction history and all related read, write, action and reporting routes | PC-only | Denied | Desktop |
| Linked customer sales, debts, payments, vouchers and box balances | Synced | Allowed | Now via funds box |

**Staff phone impact.** Customer orders, debt, tender, balances and reversal references change on existing synced records. Verify authorized phone statements reconcile without disclosing private benefits.

Complete each session in order using the [checkpoint rules](../README.md#delivery-rules).

## B15A · Plans and add-ons

**Checklist**

- [ ] 104 and 197. Display monthly and yearly switch above four plan cards with price, badge, included and excluded items, current plan highlight and selection action. Create plans with name, slug, badge, currency, monthly and yearly prices, covered people and usage limits including unlimited, eligible service categories, loyalty benefits and priority support. Retain historical plan versions.
- [ ] 105. Show add-on cards with description, price and cadence, active switch and subscriber count. Add dialog includes eligible plans, name, price, description, ongoing or fixed duration, maximum subscribers and trial days. Validate eligibility and effective dates.

**Pass when** Cadence selection never charges. Retiring an add-on preserves subscription history and cannot unlock Applications.

**Targeted tests** New plan and eligibility tests plus app-authorization-meta.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [104 membership plans](../../../dream%20erp%20references/full-crawl/pages/104-membership-plans.png) | — |
| [105 membership addons](../../../dream%20erp%20references/full-crawl/pages/105-membership-addons.png) | [add membership addon modal](../../../dream%20erp%20references/full-crawl/modals/105-membership-addons--add-membership-addon-modal.png) |
| [197 add membership plan](../../../dream%20erp%20references/full-crawl/pages/197-add-membership-plan.png) | — |

## B15B · Billing history

**Checklist**

- [ ] Select a customer, plan, duration and add-ons. Use the shared sale for purchase and renewal, preserving debt limits, no output VAT and one eligible cash box per payment leg. Store links to the sale, debt, payments and vouchers on membership history. Apply approved refunds through the original return and reversal path.
- [ ] 106. Present type, amount, date, payment method and status with date search, sort, print and export. Separate top-up, membership purchase, renewal and refund. Record a top-up as an existing CustomerAdvance. Do not add a separate wallet balance. Link each settled event once to its financial reference. Pending and failed attempts confer no paid access.
- [ ] Show amount and effective date before commitment. Keep entitlement checks independent of the Applications lock.

**Pass when** Switching display cadence changes prices without charging. A repeated success event activates one subscription and records one transaction. A refund references its original payment. Disabling an add-on retains history. Membership history and the customer statement navigate to the same sale, debt and payment without double posting.

**Targeted tests** New duplicate renewal and refund tests plus debts-db.integration.test.ts, counter-payments-db.integration.test.ts, treasury-payments-db.integration.test.ts and treasury-corrections-db.integration.test.ts.

Additional captures · [21 transactions](../../../dream%20erp%20references/21-transactions.png)

| Full page | Related dialogs and drawers |
|---|---|
| [106 transactions](../../../dream%20erp%20references/full-crawl/pages/106-transactions.png) | — |
