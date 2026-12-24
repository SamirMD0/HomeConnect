# Deposits Part 1: Server and Accounting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make customer advances the one deposit system on the server: linkable to an undelivered invoice, released when it is cancelled, always refundable, and listed together with old prepaid purchases.

**Architecture:** `customer_advances` gains two nullable links (reserved sale, original prepaid purchase). New deposit operations live in `backend/src/features/treasury/deposits/` and call the existing `recordCustomerAdvance`, `applyCustomerAdvance` and `refundCustomerAdvance`. `SalesOrdersService` calls them on confirm, cancel and New sale. Status is always worked out, never stored.

**Tech Stack:** TypeScript, Prisma/PostgreSQL, Express, Zod, Vitest. No new package.

**Spec:** [2026-12-24-deposits-design.md](../specs/2026-12-24-deposits-design.md)

## Global Constraints

- Always refund. There is no "kept by shop" ending and no partial refund amount from the user.
- Only ADMIN removes a deposit from an invoice or cancels and refunds it. No password, no reason. Saved reason: `Deposit cancelled by admin`.
- ADMIN, ACCOUNTANT and EMPLOYEE add deposits; employees and accountants use today's date only (`staffPaymentDate`).
- The debt starts at confirmation. A deposit on a confirmed invoice comes off the balance at once.
- Imported deposits never create a cash box **receipt**. Customer import files are not changed.
- Existing advance request fingerprints must stay the same when no invoice is given, so queued phone cheques still replay.
- Additive migration only, named after `20261227100000`. No existing constraint, index or migration changes.
- User messages follow the house style: `English / عربي`.
- Money uses `Prisma.Decimal` and existing helpers, inside `runFinancialTransaction`.
- `POST /customers/:id/prepaid-purchases` stays, because phones use it until Part 3.
- Do not release Part 1 without Part 2: Task 6 blocks the old cancel button for paid deposits.
- Leave the uncommitted `backend/src/load-env.ts` and `dream erp references/` alone. Commit only the files each task names. Do not push.

## Test commands

`DATABASE_URL` must point to an isolated test database on `127.0.0.1`, never `homeconnect`. Treasury suites accept `homeconnect_test_phase3b`. Apply migrations there with `npx prisma migrate deploy --schema backend/prisma/schema.prisma`.

- Treasury: `npx cross-env RUN_TREASURY_DB_TESTS=1 vitest run <file> --no-file-parallelism`
- Sales cancel: the same with `RUN_SALES_FULFILLMENT_DB_TESTS=1`
- New sale: the same with `RUN_BRANCH_STOCK_DB_TESTS=1` (database from `assertPhase2aDatabase`)
- Prepaid: the same with `RUN_FINANCIAL_DB_TESTS=1`
- Accounting: the flag and database required by `backend/src/test/accounting-fixture.ts`

A skipped suite is not a pass.

## Review Focus

1. A refund is sent twice after a lost connection: cash leaves the box once. (Task 3)
2. An LBP deposit on a USD invoice: only the converted balance is used and no negative remainder appears. (Task 2)
3. An invoice has a deposit and a normal payment: cancel stays blocked and the deposit is untouched. (Task 4)
4. The deposit's cheque bounces after it was used on an invoice: the full balance returns and the status is `VOIDED`. (Task 1 status, Task 2 behavior)
5. One old prepaid purchase was paid in both USD and LBP: each currency is refunded from its own box, or nothing is saved. (Task 6)

## Files

| File | Responsibility |
|---|---|
| `backend/prisma/schema.prisma`, new migration | The two links |
| `backend/src/features/treasury/deposits/deposit-status.ts` | Pure status rules |
| `backend/src/features/treasury/deposits/deposit-links.ts` | Reserve, apply, release |
| `backend/src/features/treasury/deposits/deposit-refund.ts` | Cancel and refund, old and new |
| `backend/src/features/treasury/deposits/deposit-list.ts` | Combined list and invoice choices |
| `backend/src/features/treasury/deposits/deposits.routes.ts` | HTTP endpoints |
| `backend/src/features/treasury/customer-advances.ts` | Accept an invoice when recording |
| `backend/src/features/sales/sales-orders/sales-orders.service.ts` | Confirm, cancel, create |
| `backend/src/features/sales/new-sale/*` | Use a deposit in New sale |

---

### Task 1: Links and status rules

**Files:**
- Modify: `backend/prisma/schema.prisma` (`CustomerAdvance`, `SalesOrder`, `PrepaidPurchase`)
- Create: `backend/prisma/migrations/20261228100000_deposit_links/migration.sql`
- Create: `backend/src/features/treasury/deposits/deposit-status.ts`
- Test: `backend/src/features/treasury/deposits/deposit-status.test.ts`

**Interfaces:**
- Produces: `CustomerAdvance.salesOrderId: string | null`, `CustomerAdvance.prepaidPurchaseId: string | null`
- Produces:

```ts
export type DepositStatus = 'HELD' | 'PARTLY_USED' | 'USED' | 'REFUNDED' | 'VOIDED' | 'REFUND_NOT_RECORDED';
/** usedDelivered: used on a delivered invoice, or on a debt or plan with no sale. */
export function depositStatus(input: { received: Decimal; usedDelivered: Decimal; refunded: Decimal; voided: boolean }):
  { status: DepositStatus; refundable: Decimal };
export function oldPrepaidStatus(input: { status: PrepaidPurchaseStatus; cancelled: boolean; paid: Decimal }): DepositStatus;
```

- [ ] **Step 1: Write the failing test**

```ts
const d = (value: string) => new Decimal(value);
const status = (received: string, usedDelivered: string, refunded: string, voided = false) => {
  const result = depositStatus({ received: d(received), usedDelivered: d(usedDelivered), refunded: d(refunded), voided });
  return [result.status, result.refundable.toFixed(2)];
};
it.each([
  [['200', '0', '0'], ['HELD', '200.00']],
  [['80', '50', '0'], ['PARTLY_USED', '30.00']],
  [['150', '150', '0'], ['USED', '0.00']],
  [['50', '0', '50'], ['REFUNDED', '0.00']],
  [['80', '50', '30'], ['REFUNDED', '0.00']],
])('%j -> %j', ([received, used, refunded], expected) => expect(status(received, used, refunded)).toEqual(expected));
it('is void when its receipt was voided or its cheque bounced', () => expect(status('30', '0', '0', true)).toEqual(['VOIDED', '0.00']));
it('names each old prepaid state', () => {
  expect(oldPrepaidStatus({ status: 'PENDING', cancelled: false, paid: d('100') })).toBe('HELD');
  expect(oldPrepaidStatus({ status: 'DELIVERED', cancelled: false, paid: d('100') })).toBe('USED');
  expect(oldPrepaidStatus({ status: 'PENDING', cancelled: true, paid: d('100') })).toBe('REFUND_NOT_RECORDED');
  expect(oldPrepaidStatus({ status: 'PENDING', cancelled: true, paid: d('0') })).toBe('VOIDED');
});
```

- [ ] **Step 2: Run it.** `npx vitest run backend/src/features/treasury/deposits/deposit-status.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement both functions** with the signatures above.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Add the schema fields and migration.** Relations: `salesOrder SalesOrder?` with back-relation `deposits CustomerAdvance[]`, and `prepaidPurchase PrepaidPurchase?` with back-relation `advances CustomerAdvance[]`. Both `onDelete: Restrict`.

```sql
ALTER TABLE customer_advances ADD COLUMN "salesOrderId" UUID, ADD COLUMN "prepaidPurchaseId" UUID;
ALTER TABLE customer_advances ADD CONSTRAINT "customer_advances_salesOrderId_fkey"
  FOREIGN KEY ("salesOrderId") REFERENCES sales_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE customer_advances ADD CONSTRAINT "customer_advances_salesOrderId_branchId_fkey"
  FOREIGN KEY ("salesOrderId", "branchId") REFERENCES sales_orders(id, "branchId") ON DELETE RESTRICT;
ALTER TABLE customer_advances ADD CONSTRAINT "customer_advances_prepaidPurchaseId_fkey"
  FOREIGN KEY ("prepaidPurchaseId") REFERENCES prepaid_purchases(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "customer_advances_salesOrderId_idx" ON customer_advances("salesOrderId");
CREATE INDEX "customer_advances_prepaidPurchaseId_idx" ON customer_advances("prepaidPurchaseId");
```

- [ ] **Step 6: Apply and check.** Run migrate deploy on the test database, `npx prisma generate --schema backend/prisma/schema.prisma`, then `customer-advances-db.integration.test.ts` with the treasury flag. Expected: all PASS.
- [ ] **Step 7: Commit** `feat(deposits): link a deposit to its invoice and work out its status`

---

### Task 2: Add a deposit for an invoice, and take it off

**Files:**
- Create: `backend/src/features/treasury/deposits/deposit-links.ts`
- Modify: `backend/src/features/treasury/customer-advances.ts` (`ReceiveAdvanceCommand`, `recordCustomerAdvance`, `applyCustomerAdvance`, export `uuidFrom`)
- Test: `backend/src/features/treasury/deposits/deposit-links-db.integration.test.ts`

**Interfaces:**
- Consumes: the Task 1 fields.
- Produces:

```ts
// ReceiveAdvanceCommand and ApplyAdvanceCommand
salesOrderId?: string;            // new on ReceiveAdvanceCommand; already on ApplyAdvanceCommand
/** Applies every deposit reserved for the order, oldest first, up to its balance. Returns the amount applied in order currency. */
export async function applyReservedDeposits(tx: TreasuryTx, input: { salesOrderId: string; userId: string }): Promise<Prisma.Decimal>;
/** Reserves one deposit for an undelivered order of the same customer and branch; applies it at once unless the order is a draft. */
export async function useDepositOnOrder(tx: TreasuryTx, input: { advanceId: string; salesOrderId: string; userId: string; requestId: string }): Promise<void>;
/** Voids uses on undelivered orders and clears the reservation. Give an order or a deposit. */
export async function releaseDeposits(tx: TreasuryTx, input: { userId: string; reason: string } & ({ salesOrderId: string } | { advanceId: string })):
  Promise<Array<{ advanceId: string; amount: string; currency: Currency }>>;
```

Rules the implementer needs:

- "Undelivered" means a status in `OPEN_SALES_ORDER_STATUSES`.
- Find an order's uses through its `debtId`, or its plan's installments. Do not rely only on `salesOrderId`, because a use may have been made directly on the debt.
- A use request ID is `uuidFrom({ advanceId, salesOrderId, version: advance.version })`, so a released deposit can be used again.
- For another currency, convert the held amount at today's rate, round **down** to the order currency's precision, then take the smaller of that and the balance.
- Release bumps `CustomerAdvance.version` with the existing conflict check, fills all three void columns, then calls `PaymentsService.recomputeAffectedStatuses`.
- Add `salesOrderId` to the receive fingerprint only when it is present.
- Refuse a delivered, cancelled, fully paid, other-customer or other-branch order: `Choose an undelivered invoice of this customer with a balance / اختر فاتورة غير مسلّمة لهذا الزبون وعليها رصيد`.
- `useDepositOnOrder` with a repeated `requestId` changes nothing.
- `applyReservedDeposits` skips a deposit whose payment is voided. `voidAdvanceApplications` also clears `salesOrderId`, so a bounced cheque leaves no reservation behind.

- [ ] **Step 1: Write the failing tests** using `treasuryFixture()`. Add a local helper `order(status, total)` that creates the sale and, unless it is a draft, its linked `STANDARD` debt. Test names and assertions:

```ts
it('takes a $200 deposit off a confirmed $500 invoice at once', async () => {
  const sale = await order('CONFIRMED', '500'); await receive('200', { salesOrderId: sale.id });
  expect(await owed(sale)).toBe('300.00'); expect(await heldUnused()).toBe('0.00'); expect(await receiptVouchers()).toBe(1);
});
it('only reserves a deposit on a draft', async () => {
  const sale = await order('DRAFT', '500'); const deposit = await receive('200', { salesOrderId: sale.id });
  expect(deposit.salesOrderId).toBe(sale.id); expect(await uses(deposit.id)).toBe(0); expect(await heldUnused()).toBe('200.00');
});
it('keeps the extra when the deposit is larger than the balance', async () => {
  const sale = await order('CONFIRMED', '150'); await receive('200', { salesOrderId: sale.id });
  expect(await owed(sale)).toBe('0.00'); expect(await heldUnused()).toBe('50.00');
});
it('adds several deposits on one invoice', async () => {
  const sale = await order('CONFIRMED', '500'); await receive('200', { salesOrderId: sale.id }); await receive('100', { salesOrderId: sale.id });
  expect(await owed(sale)).toBe('200.00');
});
it('releases a deposit and can use it again', async () => {
  const sale = await order('CONFIRMED', '500'); const deposit = await receive('200', { salesOrderId: sale.id });
  await release({ advanceId: deposit.id }); expect(await owed(sale)).toBe('500.00'); expect(await heldUnused()).toBe('200.00');
  await use(deposit.id, sale.id); expect(await owed(sale)).toBe('300.00');
});
it('uses only the converted balance of an LBP deposit', async () => {      // day rate 89500
  const sale = await order('CONFIRMED', '10'); await receive('1790000', { salesOrderId: sale.id, currency: 'LBP' });
  expect(await owed(sale)).toBe('0.00'); expect(await heldUnused('LBP')).toBe('895000');
});
it('restores the balance when the deposit cheque bounces', async () => {
  const sale = await order('CONFIRMED', '500'); const deposit = await receiveCheque('200', sale.id);
  await bounce(deposit); expect(await owed(sale)).toBe('500.00'); expect(await heldUnused()).toBe('0.00');
});
it('clears a draft reservation when the deposit cheque bounces', async () => {
  const sale = await order('DRAFT', '500'); const deposit = await receiveCheque('200', sale.id);
  await bounce(deposit); expect(await reservedOrder(deposit.id)).toBeNull();
});
it.each(['DELIVERED', 'CANCELLED'] as const)('refuses a %s invoice and records no money', async (status) => {
  const sale = await order(status, '500'); await expect(receive('200', { salesOrderId: sale.id })).rejects.toThrow(/undelivered invoice/i);
  expect(await receiptVouchers()).toBe(0);
});
it('refuses another customer\'s invoice', async () => {
  const sale = await order('CONFIRMED', '500', otherCustomerId); await expect(receive('200', { salesOrderId: sale.id })).rejects.toThrow(/undelivered invoice/i);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the three functions and the receive change. `recordCustomerAdvance` must return its saved replay before it links anything.
- [ ] **Step 4: Run the new file and `customer-advances-db.integration.test.ts`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(deposits): use a deposit on an undelivered invoice and take it off again`

---

### Task 3: Cancel and refund

**Files:**
- Create: `backend/src/features/treasury/deposits/deposit-refund.ts`
- Test: `backend/src/features/treasury/deposits/deposit-refund-db.integration.test.ts`
- Modify test: `backend/src/features/accounting/customer-lifecycle-db.integration.test.ts`

**Interfaces:**
- Consumes: `releaseDeposits`, `depositStatus`, `refundCustomerAdvance`.
- Produces:

```ts
export const DEPOSIT_CANCEL_REASON = 'Deposit cancelled by admin';
export async function cancelDeposit(tx: TreasuryTx, input: { advanceId: string; branchId: string; userId: string; boxId: string; requestId: string }):
  Promise<{ advanceId: string; refunded: string; currency: Currency }>;
```

Order inside the transaction: check the admin, return an earlier refund with the same `requestId`, release, then refund the full held amount dated today. Nothing refundable gives `AppError(409, 'DEPOSIT_USED')`: `This deposit is already used on a delivered invoice. Post a sales return instead. / استُعمل هذا العربون على فاتورة مسلّمة. سجّل مرتجع مبيعات.`

- [ ] **Step 1: Write the failing tests** (branch USD box opened at 500):

```ts
it('returns $200 from the box and the customer owes $500 again', async () => {
  const sale = await order('CONFIRMED', '500'); const deposit = await receive('200', { salesOrderId: sale.id });
  await cancel(deposit.id); expect(await box()).toBe('300.00'); expect(await owed(sale)).toBe('500.00'); expect(await statusOf(deposit.id)).toBe('REFUNDED');
});
it('pays once when the same request is sent twice', async () => {
  const deposit = await receive('200'); const requestId = randomUUID();
  await cancel(deposit.id, { requestId }); await cancel(deposit.id, { requestId });
  expect(await box()).toBe('300.00'); expect(await refunds(deposit.id)).toBe(1);
});
it('refuses a deposit used on a delivered invoice', async () => {
  const sale = await order('CONFIRMED', '200'); const deposit = await receive('200', { salesOrderId: sale.id }); await deliver(sale);
  await expect(cancel(deposit.id)).rejects.toMatchObject({ code: 'DEPOSIT_USED' }); expect(await box()).toBe('500.00');
});
it('keeps the deposit on its invoice when the box is short', async () => {
  const sale = await order('CONFIRMED', '900'); const deposit = await receive('600', { salesOrderId: sale.id });
  await expect(cancel(deposit.id)).rejects.toThrow(); expect(await owed(sale)).toBe('300.00');
});
it('refuses an uncleared cheque and a non-admin', async () => {
  await expect(cancel((await receiveCheque('50')).id)).rejects.toThrow(/clear/i);
  await expect(cancel((await receive('50')).id, { userId: f.accountant.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `cancelDeposit`.**
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Add the accounting test** `releases and refunds an invoice deposit without touching revenue`. Use a confirmed $500 sale with its debt and a $200 deposit, and capture after each step:

| After | `411111` | `419101` | `530010` |
|---|---|---|---|
| Deposit used on the confirmed sale | `300.00` | `0.00` | `200.00` |
| Cancel and refund | `500.00` | `0.00` | `0.00` |

Also expect the revenue accounts to be unchanged between the two rows.

- [ ] **Step 6: Run it.** Expected: PASS. If it fails, fix the accounting capture. Do not change the expected figures.
- [ ] **Step 7: Commit** `feat(deposits): cancel a deposit and refund it from a cash box`

---

### Task 4: Confirming and cancelling invoices

**Files:**
- Modify: `backend/src/features/sales/sales-orders/sales-orders.service.ts` (`changeStatus`, `cancel`, `cancelPreview`, `createAndLinkDebt`, `assessCancellation`)
- Modify: `backend/src/features/sales/sales-orders/sales-orders.repository.ts:112-130`
- Modify: `backend/src/features/financial/debts/debts.service.ts` (`createDebt`)
- Test: `backend/src/features/sales/sales-orders/sales-order-deposits-db.integration.test.ts`

**Interfaces:**
- Consumes: `applyReservedDeposits`, `releaseDeposits`.
- Produces: `CancelAssessment.depositsToRelease: Array<{ advanceId: string; amount: string; currency: Currency }>`
- Produces: `DebtsService.createDebt(customerId, input, user, tx?, originalExchangeRate?, depositBaseUsd?: Prisma.Decimal)`. The debt stays at the full amount; only the credit limit check uses `max(0, base - depositBaseUsd)`.

Rules:

- Leaving `DRAFT` calls `applyReservedDeposits` after the status update.
- An open order's deposit uses no longer count as `moneyReceived`. Payments, return credits and store credit still block.
- `cancel` calls `releaseDeposits` **before** cancelling the debt or plan. Its reason is `Cancelled with sales order <number>`.
- A draft's debt uses the total of its reserved deposits as `depositBaseUsd`.
- Cancelling the debt or plan directly stays refused, as today.
- Restoring a cancelled order does not take its deposit back. The deposit stays held until someone uses it.

- [ ] **Step 1: Write the failing tests**, building on the setup in `sales-order-cancel-db.integration.test.ts`. Delete advance rows before orders in cleanup.

```ts
it('takes a reserved deposit off when the draft is confirmed')            // 500 draft, 200 reserved, debt made, confirm -> owes 300.00
it('returns the deposit to the customer when the invoice is cancelled')   // CANCELLED, debt CANCELLED, held 200.00, salesOrderId null, cash box unchanged
it('releases a deposit reserved on a cancelled draft')                    // held 200.00, salesOrderId null
it('previews the deposit it will release')                                // canCancel true, depositsToRelease [{ amount: '200.00', currency: 'USD' }]
it('stays blocked by a normal payment and keeps the deposit')             // code CANCEL_BLOCKED, owes unchanged, use not voided
it('releases a deposit used across a payment plan')                       // plan CANCELLED, held 200.00
it('shows a deposit as held again when a delivery is reversed')           // status USED -> restore to CONFIRMED -> HELD
it('checks the credit limit after the deposit')                           // limit 300: 500 with 200 passes; 500 with 100 -> CREDIT_LIMIT_EXCEEDED
```

Each comment gives the exact assertions for that test.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the changes.**
- [ ] **Step 4: Run** the new file, `sales-order-cancel-db.integration.test.ts`, `sales-orders.service.test.ts` and `credit-limits-db.integration.test.ts` with their flags. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sales): use deposits on confirm and give them back on cancel`

---

### Task 5: Use a deposit in New sale

**Files:**
- Modify: `backend/src/features/sales/new-sale/new-sale.validator.ts`, `new-sale.service.ts`
- Modify: `backend/src/features/sales/sales-orders/sales-orders.service.ts` (`SaleCheckoutHook`, `create`, `validateCreateDebtTerms`)
- Test: `backend/src/features/sales/new-sale/new-sale-deposits-db.integration.test.ts`

**Interfaces:**
- Consumes: `applyCustomerAdvance`, and `depositBaseUsd` from Task 4.
- Produces: New sale input `deposits: Array<{ advanceId: string; amount: string }>` (default `[]`, maximum 10, no repeated `advanceId`). `amount` is in the sale currency.
- Produces: `SaleCheckoutHook.depositTotal: string`.

Rules:

- Deposits need a customer. A Quick sale needs at least one payment **or** deposit.
- Payments plus deposits above the total are refused.
- `checkTotals` and both "paid in full" checks in `record` use the remaining amount minus `depositTotal`.
- The debt is created for the remaining amount and settled in the same transaction. If deposits cover all of it, no due date is needed and `orderDate` is used.
- With no deposits, the request fingerprint must be the same as before. Leave the empty `deposits` key out of `fingerprintInput`.

- [ ] **Step 1: Write the failing tests**

```ts
it('lets staff finish a $100 quick sale with a $60 deposit and $40 cash')   // debt PAID, held 0.00, one new receipt voucher of 40.00
it('lets staff finish a quick sale with a deposit only')                    // payments [], debt PAID, no new voucher
it('refuses a quick sale the deposit does not finish')                      // 100 total, 60 deposit, 30 cash -> rejects, no sale saved
it('makes an invoice for what is left after the deposit')                   // accountant, 500 total, 200 deposit, due date -> owes 300.00
it('refuses a deposit above what it holds')                                 // ADVANCE_INSUFFICIENT, no sale saved, stock unchanged
it('replays the same request without using the deposit twice')              // same sale id, one application row
it('refuses a deposit without a customer')                                  // newSaleSchema.safeParse(...).success is false
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the changes.**
- [ ] **Step 4: Run** the new file, all other `new-sale*.test.ts` files and `counter-payments-db.integration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sales): pay a new sale with a held deposit`

---

### Task 6: Refund old prepaid purchases

**Files:**
- Modify: `backend/src/features/treasury/deposits/deposit-refund.ts`
- Modify: `backend/src/features/treasury/customer-advances.ts` (`advanceFromPayment`)
- Modify: `backend/src/features/financial/debts/debts.service.ts` (`cancelDebt`)
- Test: `backend/src/features/treasury/deposits/old-prepaid-refund-db.integration.test.ts`
- Modify test: `backend/src/features/accounting/customer-lifecycle-db.integration.test.ts`

**Interfaces:**
- Produces:

```ts
export async function cancelOldPrepaid(tx: TreasuryTx, input: { prepaidId: string; branchId: string; userId: string;
  boxIds: Partial<Record<Currency, string>>; requestId: string }): Promise<{ prepaidId: string; refunded: Partial<Record<Currency, string>> }>;
```

- Produces: `advanceFromPayment(tx, payment, amount, options?: { prepaidPurchaseId?: string; allowImported?: boolean })`

Steps inside the transaction:

1. Check the admin. Return the saved result if `requestId` was already used.
2. Accept a pending prepaid purchase, or one cancelled earlier that still has active receipts. Refuse a delivered one with `DEPOSIT_USED`.
3. Void each active allocation on its debt.
4. Turn each receipt into an advance with `prepaidPurchaseId`. If that payment already has an advance from an overpayment, raise its received amount by the voided part instead. Refund only that part.
5. Refund every advance in full, each from the box of its currency. The first refund uses `requestId`; the rest use `uuidFrom({ requestId, index })`.
6. Cancel the debt if it is not cancelled, with `DEPOSIT_CANCEL_REASON`.

A missing box for one currency refuses everything: `Choose a cash box for each currency / اختر صندوقًا لكل عملة`.

`DebtsService.cancelDebt` now refuses a prepaid purchase with money on it: `Use Cancel and refund on the Deposits page / استخدم الإلغاء والاسترداد في صفحة العربون`. An unpaid one can still be cancelled there.

- [ ] **Step 1: Write the failing tests**

```ts
it('refunds a pending prepaid purchase paid in two receipts')        // 100 + 50 -> box down 150.00, debt CANCELLED, two advances, held 0.00
it('records the refund of one cancelled earlier')                    // debt stays CANCELLED, original cancelledAt unchanged, box down 100.00
it('refunds USD and LBP receipts from their own boxes')              // both boxes lower by their own receipt amounts
it('saves nothing when one currency has no box')                     // rejects, allocations still active, both boxes unchanged
it('refunds an imported deposit without a receipt voucher')          // 0 RECEIPT vouchers, 1 PAYMENT voucher
it('pays once when the request is repeated')                         // refund count unchanged
it('refuses a delivered prepaid purchase')                           // DEPOSIT_USED
it('refuses the old cancel when money is on it')                     // DebtsService.cancelDebt rejects /Cancel and refund/
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the changes.**
- [ ] **Step 4: Add the accounting test** `refunds an old prepaid purchase and clears what we owe`: `419101` goes from `-100.00` to `0.00`, `530010` from `100.00` to `0.00`, and revenue stays `0.00`.
- [ ] **Step 5: Run** the new file, the accounting file, `prepaid-convert-db.integration.test.ts`, `prepaid.service.test.ts` and `customer-import-db.integration.test.ts`. Expected: PASS. Update an existing test only if it asserts that a paid prepaid purchase can be cancelled without a refund.
- [ ] **Step 6: Commit** `fix(deposits): refund the money when an old prepaid purchase is cancelled`

---

### Task 7: Combined list and endpoints

**Files:**
- Create: `backend/src/features/treasury/deposits/deposit-list.ts`, `deposits.routes.ts`
- Modify: `backend/src/features/treasury/treasury.routes.ts` (mount at `/deposits`; accept optional `salesOrderId` on the existing receive route; export `endpoint`)
- Test: `backend/src/features/treasury/deposits/deposits-api-db.integration.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces, for Part 2:

```ts
export interface DepositRow {
  kind: 'DEPOSIT' | 'OLD_PREPAID'; id: string; branchId: string;
  customer: { id: string; name: string; phone: string };
  /** null means "No invoice yet". An old prepaid purchase gives its item name with orderId null. */
  invoice: { orderId: string | null; number: string | null; label: string; delivered: boolean } | null;
  amount: string; left: string; currency: Currency; date: string; status: DepositStatus; imported: boolean;
  /** What cancelling pays back, by currency; the screen asks for one box for each. */
  refund: Partial<Record<Currency, string>>;
  can: { useOnInvoice: boolean; removeFromInvoice: boolean; cancel: boolean; deliver: boolean; convert: boolean };
}
export interface DepositPage { items: DepositRow[]; summary: { held: { USD: string; LBP: string }; count: number };
  pagination: { page: number; pageSize: number; total: number; totalPages: number } }
```

| Request (under `/api/v1/treasury`) | Body or query | Who |
|---|---|---|
| `GET /deposits` | `status=HELD\|USED\|REFUNDED\|ALL`, `search`, `customerId`, `page`, `pageSize` (25, max 100) | all money roles |
| `GET /deposits/invoices?customerId=` | returns `Array<{ id, number, label, currency, balance, status }>` | all money roles |
| `POST /customers/:customerId/advances` | existing body plus `salesOrderId?` | all money roles |
| `POST /deposits/:id/use` | `{ salesOrderId, requestId }` | all money roles |
| `POST /deposits/:id/release` | `{}` | ADMIN |
| `POST /deposits/:id/cancel` | `{ boxId, requestId }` | ADMIN |
| `POST /deposits/old/:id/cancel` | `{ boxIds: { USD?, LBP? }, requestId }` | ADMIN |

Rules:

- Status filter: `HELD` includes `PARTLY_USED` and `REFUND_NOT_RECORDED`; `REFUNDED` includes `VOIDED`.
- `summary.held` is the refundable total of every `HELD` and `PARTLY_USED` row that matches the search, not only this page. `REFUND_NOT_RECORDED` is not in it.
- An old prepaid purchase that already has linked advances is left out, so it never appears twice. Its advances use its item name as `invoice.label`.
- `label` is the first item's name, plus ` +N` when there are more items.
- A deposit used on several invoices shows the newest one.
- `invoice` comes from `salesOrderId`, or else the order behind its newest active use. For a debt with no sale, `label` is the debt's description.
- Search matches customer name, phone, order number and item name. Sort by date, then creation time, newest first.
- Combine, filter, sort and page in SQL. Do not load every row into memory.
- Read access uses `treasuryReadContext`. All-branches scope lists every permitted branch; writes need one branch.
- A deposit on a delivered invoice or a payment plan still uses the existing `/advance-targets` and `/advances/:id/apply` routes.
- `use`, `release` and `cancel` refresh collections after saving, as the advance routes do.

- [ ] **Step 1: Write the failing tests** through `supertest`:

```ts
it('lists new deposits and old prepaid purchases together, newest first')
it('shows each case from the approved table')   // HELD with invoice; HELD without; USED after delivery; PARTLY_USED amount 80.00 left 30.00; REFUNDED
it('totals every matching deposit, not only the page')          // 3 x 100.00, pageSize 1 -> held.USD 300.00, count 3
it('shows a refunded old prepaid purchase once')
it('finds a deposit by customer, phone, invoice number and item')
it('offers only undelivered invoices with a balance')
it('lets staff add but not release or cancel')                  // 201, 403, 403
it('hides another branch from staff')
it('asks for a branch before writing in All branches')          // 409 BRANCH_SELECTION_REQUIRED
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the list and routes.**
- [ ] **Step 4: Run** the new file and `treasury-api-db.integration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(deposits): one list and one set of endpoints for every deposit`

---

### Task 8: Check everything that reads deposits

**Files:**
- Modify test: `backend/src/features/maintenance/invariants/treasury-extras-db.integration.test.ts`
- Modify test: `backend/src/features/treasury/customer-advance-balances-db.integration.test.ts`
- Modify only if a test below fails: `customer-merge.service.ts`, `customer-statement.repository.ts`, `month-end.repository.ts`, `monthly-debts.repository.ts`, `management-profit.ts`

- [ ] **Step 1: Add tests** after one full cycle (add on invoice, cancel invoice, use on a new invoice, deliver) and one refund:

```ts
it('keeps every ledger check clean after a deposit is moved and refunded')     // TREASURY_ADVANCE_BALANCES has no rows
it('ends the statement at what the customer owes after a deposit is released') // 500 sale, 200 deposit, release -> closing 500.00
it('keeps the invoice link after a same-branch customer merge')               // advance and order both on the kept customer
it('does not count a refunded deposit as revenue or expense in month end')
```

- [ ] **Step 2: Run them.** Expected: PASS. For a failure, fix the reader in the list above.
- [ ] **Step 3: Run the final checks.** `npm run typecheck`, `npm test`, then `npm run test:ci` once on the CI database, because this part touches accounting. Expected: 0 failures and 0 skips in `test:ci`.
- [ ] **Step 4: Run `graphify update .`**
- [ ] **Step 5: Commit** `test(deposits): prove balances, statement and month end after a deposit cycle`

---

## After Part 1

Each part gets its own plan after the one before it is reviewed:

- **Part 2, PC screens:** Add deposit form in three places, the five-column table, Cancel and refund, New sale offer, and removal of the old advances panel.
- **Part 3, phone:** the same form and list. It stops creating prepaid purchases.
