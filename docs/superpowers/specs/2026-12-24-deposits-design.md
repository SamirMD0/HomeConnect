# Deposits: one simple workflow

Date: 2026-12-24. Status: **approved by the owner on 2026-12-24**. Nothing is built.

## Why

The owner cannot find where to add a deposit, and the table shows the same amount several times. The code also has two deposit systems:

- **Prepaid purchase** (`prepaid_purchases` plus a `PREPAID_PURCHASE` debt): needs an item name and a full price.
- **Customer advance** (`customer_advances`): money held for a customer, with use, refund, cash box and repeat-save protection.

Cancelling a paid prepaid purchase records no refund. The Deposits page then shows 0 owed, while the accounting still counts the money as owed to the customer.

## Goals

- One thing called **Deposit / عربون**, added from every place staff look for it.
- A table that reads: who, which invoice, how much, when, what happened.
- Every deposit ends as **Used** or **Refunded**. No money disappears.

## Not included

- The shop keeping a cancelled deposit. Owner, 2026-12-24: always refund.
- Changes to the customer import rules or to store credit from returns.
- Automatic changes to old records.

## Decided by the owner

1. The table shows customer name, invoice and deposit amount, kept simple.
2. A deposit may be for an invoice whose products are not delivered yet.
3. A deposit may have no invoice, for a future one.
4. Only an admin cancels a deposit, and the money is always refunded.
5. From earlier decisions: no password prompt for a signed-in admin; imported deposits never enter a cash box; long names get their own line.

The rest of this design was proposed by Claude and approved with it.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **A. Build on customer advances (proposed)** | Cash boxes, partial use, refunds and repeat protection exist. Needs a link to an undelivered invoice and one combined list. |
| B. Build on prepaid purchases | Already on the page, but needs an item and price, has no refund, and cannot hold money for a future invoice. |
| C. Only add buttons | Quickest. Keeps two systems and the cancel problem. |

## Adding a deposit

One **Add deposit** form, opened from:

- the Deposits page, as the main button;
- the customer profile, next to **Receive payment**, and in the Deposits tab;
- Receive payment, as a choice that is always there, even when nothing is unpaid.

Fields: customer (already filled on a profile), amount and currency, payment method, cash box, date, invoice (optional), note (optional).

The invoice list shows only that customer's undelivered invoices that still have a balance. A product not in the catalog can already be typed on an invoice. Money for a delivered invoice is a normal payment.

ADMIN, ACCOUNTANT and EMPLOYEE may add a deposit, as with advances today. Employees can only use today's date.

## How a deposit works with an invoice

In Home Connect, the debt and the sale are recorded when an invoice is **confirmed**, not when it is delivered. Holding the deposit apart until delivery would make the customer look as if they owe the full price. So:

| Invoice state | What happens to the deposit |
|---|---|
| Draft | Reserved for the invoice. The balance is not touched. |
| Confirmed, not delivered | Taken off the balance at once. Status stays **Held**, because it can still be refunded. |
| Delivered | Status becomes **Used**. No second money entry. |
| Cancelled | Taken off the invoice and returned to the customer's account as **Held, no invoice yet**. |

Example: a $500 fridge with a $200 deposit shows $300 owed from the day the invoice is confirmed.

- Several deposits on one invoice add up.
- If a deposit is larger than the balance, the extra stays held with no invoice.
- An invoice with other payments on it still cannot be cancelled, as today.
- The credit limit counts only what is left after the deposit.

## A deposit with no invoice

It stays on the customer's account. When New sale is opened for that customer, it says "Ahmad has a $100 deposit" with **Use it**. It is never used without someone choosing it. A Quick sale is paid in full when the deposit plus the payment equals the total.

It can also be used from its row menu, on an open invoice or payment plan.

## Cancelling

**Cancel and refund**, admin only:

1. Shows the customer, the invoice and the amount to give back.
2. Asks which cash box pays. No password and no reason.
3. Takes the deposit off its undelivered invoice, pays the money out and records it, all in one save.

The full refundable amount is returned. There is no partial amount to type.

Refused, with a clear message, when:

- the deposit is already used on a delivered invoice (use a sales return);
- the box does not hold enough cash;
- it was paid by a cheque that has not cleared.

A wrong amount is fixed by cancelling and adding it again.

## The table

| Customer | Invoice | Deposit | Date | Status |
|---|---|---|---|---|
| Ahmad | SO-104 · Fridge | $200 | 24 Dec | Held |
| Rana | No invoice yet | $100 | 23 Dec | Held |
| Ali | SO-098 · Washer | $150 | 20 Dec | Used |
| Maya | No invoice yet | $80 · $30 left | 18 Dec | Partly used |
| Omar | No invoice yet | $50 | 15 Dec | Refunded |

- Removed: Full price, Paid, We owe, Remaining.
- Above the table: total held (USD and LBP) and number of deposits held.
- Filters: Held (default), Used, Refunded, All; search by customer, phone or invoice.
- Row menu: View, Use on invoice, Remove from invoice (admin), Cancel and refund (admin).
- The same table is used in the customer's Deposits tab. The separate advances panel is removed; store credit from returns stays visible.

"Total held" is money that could still be refunded, so it includes deposits already taken off an undelivered invoice. The accounting's customer advances figure counts only money not yet on a confirmed invoice. The page says this in one line.

## Old records

- Old prepaid purchases stay, with their history, in the same table. Their item name appears under Invoice.
- Pending ones keep **Mark delivered** and **Convert**. New ones are no longer created on the PC.
- Cancelling an old one now refunds it. Its receipts become deposits with no invoice and are refunded in the same save.
- Ones cancelled earlier with money on them show **Cancelled, refund not recorded**. An admin can record the refund. Nothing changes by itself, because the cash may already have been handed back.
- An imported deposit can be refunded. If the old system still shows the credit, the next import brings it back, and the dialog says so.

## A limit to know about

A customer with any advance in their history cannot be moved to another branch today, because the money belongs to that branch's cash boxes. New deposits follow the same rule. Imported deposits keep their current record type, so this does not add a block to moving imported customers.

## Technical notes

- Add a nullable `salesOrderId` to `customer_advances` for the reservation, limited to the same customer and branch.
- Release an invoice's deposit by voiding its rows in `customer_advance_applications`. The voided columns exist and accounting already ignores voided rows.
- `SalesOrdersService`: apply reserved deposits on confirm; on cancel, release them instead of blocking.
- Status is worked out from uses, refunds and the invoice's delivery state. It is not stored, so reversing a delivery corrects it.
- One paged list endpoint combines advances and old prepaid records on the server.
- The refund reason column is required, so the server fills in "Deposit cancelled by admin".
- The source check that refuses import-funded advances must allow refunding imported deposits, without adding a cash box receipt.
- Check customer merge, customer branch transfer, statement, dashboard, month end and phone sync against the new link.

## Order of work

1. **Server and accounting**: link, confirm, cancel, refund, combined list.
2. **PC screens**: form, table, profile, Receive payment, New sale.
3. **Phone**: the same form and list. Until then, prepaid purchases made on a phone still appear in the table as the old kind.

One part at a time, each reviewed before the next.

## Done when

- A deposit can be added from all three places in one form.
- For each step (add, confirm, deliver, cancel invoice, refund) the customer balance, cash box and accounting agree.
- Repeating a save does not record money twice.
- A customer with a $500 confirmed invoice and a $200 deposit owes $300.
- Cancelling a $200 deposit takes $200 out of the chosen box, and the customer owes $500 again.
- Existing prepaid, advance, import, sales cancel and accounting tests still pass.
