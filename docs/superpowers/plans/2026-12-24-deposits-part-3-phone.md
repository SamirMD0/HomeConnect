# Deposits Part 3: Phone Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff add, find, use and refund deposits on the phone, at the shop or away from it, with the same rules and figures as the PC.

**Architecture:** The PC adds each customer's deposits and undelivered invoices to the customer record it already sends to the phones, so there is no new record type and no relay change. The phone answers the PC's own `/treasury/deposits` addresses from those records when away, and calls the PC directly on the shop Wi-Fi. Saving goes through the existing outbox; the PC applies each action through the Part 1 endpoints, using the action id as the request id.

**Tech Stack:** Express, Prisma, PostgreSQL; Expo/React Native, React Query, NativeWind, Vitest. No new package.

**Spec:** [2026-12-24-deposits-design.md](../specs/2026-12-24-deposits-design.md). Earlier parts: [Part 1](2026-12-24-deposits-part-1-server.md), [Part 2](2026-12-24-deposits-part-2-pc.md).

## Global Constraints

- The phone calls it **Deposit**. "Advance", "credit" (for kept money) and "Prepaid" disappear from the Customers screen, the customer profile, Take cheque and the payment screen. Phone text is English; customer and product names keep `writingDirection: 'auto'`.
- ADMIN, ACCOUNTANT and EMPLOYEE add and use deposits. Only an admin picks another date.
- Remove from invoice and Cancel and refund are admin only. No password, no reason, no amount to type: the full amount is refunded.
- A deposit is never used in New sale without someone pressing **Use it**.
- Money added on the phone must be recorded once, however often it is sent.
- One row per deposit: the name on line one, figures on line two. A name is never squeezed into a narrow column. No tutorial text.
- Aurora look: blue is the brand, green means money in or done, light only. A style that depends on `pressed` uses `Pressable` from `src/ui/Pressable`.
- Shop ids are checked with `z.guid()`, never `.uuid()`.
- Never show a button whose screen would only say it is unavailable.
- An older phone must keep working with the new PC: `prepaid.create` stays accepted and every new field is optional.
- **Release order: PC first, then phones.** An older PC refuses the new actions. Never publish a phone update without the owner's go-ahead, naming which phones it reaches.
- Do not run the app or tests against `homeconnect` on port 5433; it can sync to the live phones.
- Leave `backend/src/load-env.ts`, `dream erp references/` and `docs/reviews/2026-12-01-erp-accounting-gap-assessment.md` alone. Commit only the files each task names. Do not push.

## Test commands

- PC and shared: from the repository root, `npx vitest run <file> --maxWorkers=1`
- Phone: `npm --prefix "Mobile Scanner" test -- <file>`, with `<file>` relative to `Mobile Scanner/`
- Database: `DATABASE_URL` on a throwaway `homeconnect_test_phase3b` at `127.0.0.1:55432`, migrated with `npx prisma migrate deploy --schema backend/prisma/schema.prisma`, then `npx cross-env RUN_TREASURY_DB_TESTS=1 vitest run <file> --no-file-parallelism`. A skipped suite is not a pass.
- Types: `npm run typecheck` and `npm --prefix "Mobile Scanner" run typecheck`, both exit 0

## Review Focus

1. An employee's deposit reaches the PC at 23:59, the answer is lost, and it is sent again after midnight: it is reported as saved, once, not as refused. (Task 3)
2. A deposit is already in a sale or cancel still waiting on this phone: it is not offered again. (Tasks 4, 7)
3. A deposit is used or an order is delivered on the PC only: the phone's order balance and deposit status both change. (Task 2)
4. The customer is changed or removed in New sale after **Use it**: their deposit is dropped. (Task 7)
5. An admin's phone and an employee's phone hold the same saved record: only the admin sees Remove and Cancel. (Task 4)

## Files

| File | Responsibility |
|---|---|
| `shared/deposits.ts` (new) | Deposit types and wording, used by PC and phone |
| `shared/lookup-contracts.ts` | Optional `deposits` on a customer; deposit balance on an order |
| `backend/src/features/treasury/deposits/deposit-list.ts` | One customer's deposits and invoices |
| `backend/prisma/migrations/20261229100000_phone_deposits/migration.sql` (new) | Re-send rules and the first send |
| `backend/src/features/sync/sync-feed.service.ts` | Adds `deposits` to the customer record |
| `backend/src/features/sync/worker/worker-actions.ts` | Applies the new phone actions |
| `Mobile Scanner/src/deposits/` (new) | `deposit-model.ts`, `deposit-reads.ts`, `deposit-actions.ts`, `DepositsScreen.tsx`, `DepositList.tsx`, `DepositSheets.tsx`, `AddDepositScreen.tsx`, `SaleDeposits.tsx` |
| `Mobile Scanner/src/offline/data-source.ts` | Answers the deposit addresses from saved records |

---

### Task 1: Show what an order still owes after its deposit

This fixes a wrong figure and does not depend on the other tasks.

**Files:**
- Modify: `shared/lookup-contracts.ts` (`SalesOrderRead`), `Mobile Scanner/src/lookup/screens/OrderDetailScreen.tsx`, `Mobile Scanner/src/sales/OrderScreen.tsx`, `Mobile Scanner/src/sales/NewSaleScreen.tsx:240`, `Mobile Scanner/src/sales/order-model.ts`, `Mobile Scanner/src/sales/receipt-html.ts`
- Test: `Mobile Scanner/src/sales/order-balance.test.ts` (new), `Mobile Scanner/src/sales/sales.test.ts`

**Interfaces:**
- Produces: `SalesOrderRead.depositsApplied?: string`, `SalesOrderRead.balanceAfterDeposits?: string`; in `order-model.ts`, `orderLeft(order: Pick<SalesOrderRead, 'remainingAmount' | 'balanceAfterDeposits'>): string`

- [ ] **Step 1: Write the failing tests**

```ts
it('takes the deposit off what is left', () =>
  expect(orderLeft({ remainingAmount: '500.00', balanceAfterDeposits: '300.00' })).toBe('300.00'));
it('says nothing is left when the deposit covers it', () =>
  expect(orderLeft({ remainingAmount: '500.00', balanceAfterDeposits: '0.00' })).toBe('0.00'));
it('still works with an older PC', () => expect(orderLeft({ remainingAmount: '500.00' })).toBe('500.00'));
// sales.test.ts, with sourceSnapshot.depositsApplied '200.00'
it('prints the deposit on the receipt', () => expect(html).toContain('<span>Deposit used</span><strong>$200.00</strong>'));
it('prints no deposit line when none was used', () => expect(htmlWithout).not.toContain('Deposit used'));
```

- [ ] **Step 2: Run them.** Expected: FAIL, `orderLeft` is not exported.
- [ ] **Step 3: Implement.** Use `orderLeft` everywhere these screens show or test "Left", "Left to pay" or offer a new receipt. Order detail gets a `Deposit used` row above Left when `depositsApplied` is above 0. The receipt line sits before `Sale remaining`.
- [ ] **Step 4: Run them.** Expected: PASS. Phone typecheck exits 0.
- [ ] **Step 5: Commit** `fix(mobile): take the deposit off what an order still owes`

---

### Task 2: Send each customer's deposits to the phones

**Files:**
- Create: `shared/deposits.ts`, `backend/prisma/migrations/20261229100000_phone_deposits/migration.sql`
- Modify: `frontend/src/features/deposits/deposits.types.ts` (re-exports from `shared/deposits.ts`), `backend/src/features/treasury/deposits/deposit-list.ts`, `backend/src/features/sync/sync-feed.service.ts` (case `customer`), `shared/lookup-contracts.ts`
- Test: `backend/src/features/treasury/deposits/customer-deposits-db.integration.test.ts` (new), `backend/src/features/sync/worker/customer-advance-projection.test.ts`

**Interfaces:**
- Produces, in `shared/deposits.ts`: `DepositStatus`, `DepositRow`, `DepositPage`, `DepositFilter`, `DepositInvoice`, `invoiceText`, `depositInvoiceText` (moved unchanged), and `interface CustomerDeposits { rows: DepositRow[]; invoices: DepositInvoice[] }`
- Produces, in `deposit-list.ts`: `customerDeposits(tx: TreasuryTx, customer: { id: string; branchId: string }): Promise<CustomerDeposits>`
- Produces: the customer record gains `deposits: CustomerDeposits`; the customer read type gains `deposits?: CustomerDeposits`

- [ ] **Step 1: Write the failing database tests.** `changesAfter(work)` returns the `sync_changes` rows that `work` added, as `entity:entity_id`.

```ts
it('gives the same rows and invoices as the PC list', async () => {
  const page = await listDeposits(tx, admin.id, scope, { status: 'ALL', customerId, page: 1, pageSize: 100 });
  const mine = await customerDeposits(tx, { id: customerId, branchId });
  expect(mine.rows).toEqual(page.items);
  expect(mine.invoices).toEqual(await depositInvoices(tx, admin.id, scope, customerId));
});
it('gives empty lists for a customer with nothing', async () =>
  expect(await customerDeposits(tx, otherCustomer)).toEqual({ rows: [], invoices: [] }));
it('keeps every held deposit and only the 50 newest finished ones', async () => {
  // 3 held from last year, 60 refunded this year
  expect(rows.filter(row => row.status === 'HELD')).toHaveLength(3);
  expect(rows).toHaveLength(53);
});
it('re-sends the order and the customer when a deposit is used on it', async () =>
  expect(await changesAfter(useDeposit)).toEqual(expect.arrayContaining([`sales_order:${orderId}`, `customer:${customerId}`])));
it('re-sends the order when the deposit is removed from it', async () =>
  expect(await changesAfter(releaseDeposit)).toContain(`sales_order:${orderId}`));
it('re-sends the customer when the order is delivered', async () =>
  expect(await changesAfter(deliverOrder)).toContain(`customer:${customerId}`));
it('re-sends the customer when a deposit cheque clears', async () =>
  expect(await changesAfter(clearCheque)).toContain(`customer:${customerId}`));
```

In the projection test, a customer record with `deposits: { rows: [row], invoices: [invoice] }` comes out of `projectCustomerAdvances(value, true)` unchanged.

- [ ] **Step 2: Run them.** Expected: FAIL, `customerDeposits` is not exported.
- [ ] **Step 3: Implement `customerDeposits`.** Share the SQL and `toRow` with `listDeposits`, with `can` worked out as an admin; the phone narrows it. Give `depositRows` an optional customer id and filter by it **inside** `advance_rows` and `prepaid_rows`: it runs once per customer in a first send, so it must not read the whole branch each time. Share the invoice loop with `depositInvoices`.
- [ ] **Step 4: Write the migration.** Additive only. Each function first takes `pg_advisory_xact_lock_shared(74103, 1)`, like the existing ones.
  - After insert, update or delete on `customer_advance_applications`: add a `sales_order` upsert for each order whose `debtId` is the row's debt, or whose `installmentPlanId` is the plan of the row's installment.
  - After update of `status` on `cheques`, when it changed: add a `customer` upsert for the customer of the cheque's payment.
  - Once: add a `customer` upsert for each customer, not deleted, with a deposit, an old prepaid purchase or an undelivered order; and a `sales_order` upsert for each order that has a deposit used on it. Phones already paired get their first copy this way.
- [ ] **Step 5: Run them**, plus `backend/src/features/sync`, `backend/src/features/maintenance`, `backend/prisma` and `frontend/src/features/deposits`. Expected: PASS. Typecheck exits 0.
- [ ] **Step 6: Commit** `feat(sync): send each customer's deposits to the phones`

---

### Task 3: Let the PC apply deposits sent from a phone

**Files:**
- Modify: `backend/src/features/sync/worker/worker-actions.ts`, `backend/src/features/sync/worker/worker-figures.ts` (`MONEY_ACTIONS`), `backend/src/features/notifications/action-links.ts`, `backend/src/features/treasury/customer-advances.ts` (`recordCustomerAdvance`)
- Test: `backend/src/features/sync/worker/worker-actions-deposit.test.ts` (new, set up like `worker-actions-cheque.test.ts`), `backend/src/features/treasury/customer-advances-db.integration.test.ts`, `backend/src/features/notifications/notifications.test.ts`

**Interfaces:**
- Produces these actions. `customerId` is only for the notification link and is not sent to the PC route.

| Type | Payload | PC route |
|---|---|---|
| `deposit.create` | `customerId, amount, currency, paymentMethod: CASH\|CARD\|BANK_TRANSFER\|OTHER, boxId?, salesOrderId?, note?, businessDate?` | `/treasury/customers/:customerId/advances` |
| `deposit.use` | `customerId, depositId, salesOrderId` | `/treasury/deposits/:depositId/use` |
| `deposit.release` | `customerId, depositId` | `/treasury/deposits/:depositId/release` |
| `deposit.cancel` | `customerId, depositId, boxId` | `/treasury/deposits/:depositId/cancel` |
| `deposit.cancel_old` | `customerId, prepaidId, boxIds: { USD?, LBP? }` | `/treasury/deposits/old/:prepaidId/cancel` |
| `cheque.receive` (target `ADVANCE`) | gains `salesOrderId?` | unchanged |

- [ ] **Step 1: Write the failing tests**

```ts
it('saves a deposit with the action id as its request id', () => {
  expect(sent().path).toBe(`/treasury/customers/${customerId}/advances`);
  expect(sent().body).toEqual({ amount: '200.00', currency: 'USD', paymentMethod: 'CASH', boxId, salesOrderId, businessDate: today, requestId: actionId });
});
it('dates staff money on the day it reaches the PC', () => expect(sent().body.businessDate).toBe(today)); // payload says yesterday
it('keeps the day an admin chose', () => expect(sent().body.businessDate).toBe('2026-12-20'));
it('uses, removes and refunds by the deposit id', () => { /* path and exact body for each row of the table */ });
it('refuses a refund with no box', () => expect(final().result.code).toBe('VALIDATION_ERROR'));
it('passes the invoice on with a cheque deposit', () => expect(sent().body.salesOrderId).toBe(salesOrderId));
it('still accepts a prepaid from an older phone', () => expect(sent().path).toBe(`/customers/${customerId}/prepaid-purchases`));

// customer-advances-db.integration.test.ts
it('answers a staff repeat on the next day with the first deposit', async () => {
  const first = await record(staff, { requestId, businessDate: day1 });
  const again = await onDay(day2, () => record(staff, { requestId, businessDate: day2 }));
  expect(again.id).toBe(first.id);
  expect(await countDeposits()).toBe(1);
});
it('still refuses the same request with another amount', () =>
  expect(record(staff, { requestId, amount: '51' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' }));
```

- [ ] **Step 2: Run them.** Expected: FAIL, the action type is unsupported; the next-day repeat gives `IDEMPOTENCY_CONFLICT`.
- [ ] **Step 3: Implement.** `deposit.create` joins `STAFF_TODAY_ACTIONS`; for an admin `actionBusinessDate` returns the payload's `businessDate`, or the day it was recorded. In `recordCustomerAdvance`, when the request id already exists and the actor is not an admin, compare the fingerprint using the saved deposit's own date. Add all five types to `MONEY_ACTIONS`. Labels: `Deposit`, `Deposit on invoice`, `Deposit removed from invoice`, `Deposit refund`, `Deposit refund`; each opens the customer.
- [ ] **Step 4: Run them**, plus `backend/src/features/sync/worker` and `backend/src/features/notifications`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sync): apply deposits sent from a phone`

---

### Task 4: Read and queue deposits on the phone

**Files:**
- Create: `Mobile Scanner/src/deposits/deposit-model.ts`, `deposit-reads.ts`, `deposit-actions.ts`
- Modify: `Mobile Scanner/src/offline/data-source.ts`, `Mobile Scanner/src/offline/outbox.ts` (`ActionType`), `Mobile Scanner/src/navigation/feature-availability.ts`
- Test: `Mobile Scanner/src/deposits/deposit-model.test.ts`, `Mobile Scanner/src/deposits/deposit-actions.test.ts`, `Mobile Scanner/src/offline/data-source.test.ts`, `Mobile Scanner/src/navigation/feature-availability.test.ts`

**Interfaces:**
- Consumes: `shared/deposits.ts` (Task 2), action types (Task 3)
- `deposit-model.ts`:
  - `rowActions(row: DepositRow, context: { admin: boolean; cloud: boolean; busy: boolean }): ('use' | 'remove' | 'cancel' | 'deliver' | 'convert')[]`
  - `busyDeposits(rows: Pick<OutboxRow, 'type' | 'payload' | 'local_status'>[]): Set<string>`: ids in unfinished `deposit.use/release/cancel/cancel_old` and `sales_order.new_sale` actions
  - `refundBoxes(boxes: TreasuryBox[], context: { branchId: string; userId: string; currency: Currency }): TreasuryBox[]`: active boxes of that branch and currency; a CUSTODY box only when it is the user's own
  - `DepositForm` and `depositPayload(form: DepositForm, admin: boolean)`, which throws the message to show
- `deposit-reads.ts`: `listDeposits(client, query: { status: DepositFilter; search?: string; customerId?: string; page: number })`, `depositInvoices(client, customerId)`
- `deposit-actions.ts`: `saveDeposit(input: { type: DepositActionType; key: string; payload: object; summary: string }, session): Promise<OutboxRow | null>`. Away it queues with `enqueueCloudAction`. On the shop Wi-Fi it posts to the same route as Task 3 with `key` as `requestId` and returns null.
- Feature `deposits`: available in both modes for every role

- [ ] **Step 1: Write the failing tests**

```ts
// data-source.test.ts: Mira (branch a) has a held $200, a used $50 and a held 900,000 LBP; branch b has one more
it('lists held deposits with the total held', async () => {
  const page = await source.read('/treasury/deposits?status=HELD&page=1&pageSize=25');
  expect(page.items).toHaveLength(2);
  expect(page.summary).toEqual({ held: { USD: '200.00', LBP: '900000' }, count: 2 });
});
it('finds a deposit by customer, phone or invoice', /* 'mira', '12345678', 'SO-1' each find it; 'zzz' gives none */);
it('reads one customer and their undelivered invoices', /* customerId filter; /treasury/deposits/invoices?customerId= */);
it('reads as empty when an older PC sent no deposits', async () => expect(page.items).toEqual([]));

// deposit-model.test.ts
it('lets only an admin remove or refund', () => {
  expect(rowActions(row, { admin: true, cloud: true, busy: false })).toEqual(['use', 'remove', 'cancel']);
  expect(rowActions(row, { admin: false, cloud: true, busy: false })).toEqual(['use']);
});
it('offers nothing while an earlier action is waiting', () => expect(rowActions(row, { admin: true, cloud: true, busy: true })).toEqual([]));
it('offers Mark delivered and Convert on the shop Wi-Fi only', /* old row: LAN has both, cloud has neither */);
it('counts a deposit inside a waiting sale as busy, and frees it when refused', /* payload.deposits[].advanceId */);
it('never offers another person’s own box for a refund', /* CUSTODY box of another user is absent */);
it('sends a date only for an admin', () => expect(depositPayload(form, false)).not.toHaveProperty('businessDate'));
it('refuses an empty or zero amount', () => expect(() => depositPayload({ ...form, amount: '0' }, true)).toThrow('Enter the deposit amount.'));

// deposit-actions.test.ts
it('queues once for one form, however often Save is pressed', /* the same key gives one outbox row */);
it('sends the same request id again on the shop Wi-Fi', /* first post fails, second carries the same requestId */);
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Match the PC: the Held filter holds `HELD`, `PARTLY_USED` and `REFUND_NOT_RECORDED`; Refunded holds `REFUNDED` and `VOIDED`; newest date first; the total held adds each row's `refund` amounts and leaves out `REFUND_NOT_RECORDED`. Read customers with `json_extract(data,'$.deposits.rows[0]') IS NOT NULL` so the rest are not parsed. Search through the existing `matchesSearch`, which already handles Arabic spelling.
- [ ] **Step 4: Run them.** Expected: PASS. Phone typecheck exits 0.
- [ ] **Step 5: Commit** `feat(mobile): read and queue deposits`

---

### Task 5: Deposits screen and its actions

**Files:**
- Create: `Mobile Scanner/src/deposits/DepositsScreen.tsx`, `DepositList.tsx`, `DepositSheets.tsx`, `Mobile Scanner/app/(tabs)/sell/deposits/index.tsx`
- Modify: `Mobile Scanner/src/lookup/screens/CustomersScreen.tsx:93`, `Mobile Scanner/src/lookup/screens/CustomerDetailScreen.tsx` (tabs)
- Test: `Mobile Scanner/src/deposits/deposit-view.test.ts` (new; the phone tests view models, not rendered screens)

**Interfaces:**
- Consumes: everything Task 4 produces
- Produces: `DepositList({ customerId?: string })`, used by the screen and the profile's Deposits tab; in `deposit-model.ts`, `depositView(row: DepositRow): { name: string; line: string; amount: string; pill: { label: string; tone: StatusTone } }` and `refundText(row: DepositRow): { label: string; amount: string; currency: Currency }[]`

- [ ] **Step 1: Write the failing tests**

```ts
it('shows name, invoice, date, amount and status', () => expect(depositView(row)).toEqual({
  name: 'Ahmad Khalil', line: 'SO-1042 · Fridge +1 · 24/12/2026', amount: '$200.00', pill: { label: 'Held', tone: 'brand' } }));
it('says when there is no invoice', () => expect(depositView({ ...row, invoice: null }).line).toContain('No invoice yet'));
it('names what is left when part was used', () =>
  expect(depositView(partly)).toMatchObject({ amount: '$80.00 · $30.00 left', pill: { label: 'Partly used', tone: 'brand' } }));
it('asks for one box for each currency of an old deposit', () =>
  expect(refundText(mixed).map(item => item.currency)).toEqual(['USD', 'LBP']));
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the list.** Top: total held and count (`KpiStrip`), search, and chips Held, Used, Refunded, All. Rows use `EntityRow`. Waiting actions show above the list through `SentRows`. Dates use `displayDate`. Status labels, in English, match `DepositTable.tsx`: Held, Partly used, Used, Refunded, Reversed, and `Cancelled, refund not recorded`.
- [ ] **Step 4: Implement the sheets.** Tapping a row opens a `BottomSheet` with its facts and only the actions from `rowActions`.
  - **Use on invoice**: choose one of the customer's undelivered invoices, each with what is left on it.
  - **Remove from invoice**: shows the amount going back to the customer's account.
  - **Cancel and refund**: customer, invoice, amount to give back, and a box for each currency. The button stays off until every box is chosen. An imported deposit shows "If the old system still shows this credit, the next import brings it back."
  - **Mark delivered** and **Convert** open the existing `PrepaidDetailScreen`.
- [ ] **Step 5: Add the entries.** Customers menu: `Deposits` replaces `Prepaid`. Customer profile: a `Deposits` tab.
- [ ] **Step 6: Run the tests and the phone typecheck.** Expected: PASS, exit 0.
- [ ] **Step 7: Commit** `feat(mobile): deposits list with use, remove and refund`

---

### Task 6: One Add deposit form, reachable everywhere

**Files:**
- Create: `Mobile Scanner/src/deposits/AddDepositScreen.tsx`, `Mobile Scanner/app/(tabs)/sell/deposits/new.tsx`
- Modify: `DepositsScreen.tsx`, `CustomerDetailScreen.tsx:75-105`, `Mobile Scanner/src/sales/PaymentScreen.tsx`, `Mobile Scanner/src/cheques/TakeChequeScreen.tsx`, `Mobile Scanner/src/cheques/cheque-model.ts`
- Test: `Mobile Scanner/src/deposits/deposit-model.test.ts`, `Mobile Scanner/src/cheques/cheque-model.test.ts`

**Interfaces:**
- Consumes: `depositPayload`, `saveDeposit`, `depositInvoices`; `usePaymentBoxes(currency, method)` from `useNewSaleData.ts`
- Produces: `addDepositRoute(customerId?: string)`; `ChequeTarget` for `ADVANCE` gains `salesOrderId?: string`; `chequeTargetParam` also accepts `'ADVANCE'` with an optional invoice id

- [ ] **Step 1: Write the failing tests**

```ts
it('sends the chosen box and invoice', () =>
  expect(depositPayload(form, false)).toEqual({ customerId, amount: '200.00', currency: 'USD', paymentMethod: 'CASH', boxId, salesOrderId }));
it('leaves out an empty note and no invoice', () =>
  expect(Object.keys(depositPayload(bare, false))).toEqual(['customerId', 'amount', 'currency', 'paymentMethod', 'boxId']));
it('says how much stays on the account when the deposit is above the invoice', () =>
  expect(extraText({ amount: '500', currency: 'USD' }, { balance: '300.00', currency: 'USD' })).toBe("The extra $200.00 stays on the customer's account."));
// cheque-model.test.ts
it('keeps the invoice when a deposit is paid by cheque', () => expect(buildChequeReceivePayload(depositForm, context)).toMatchObject({ target: 'ADVANCE', salesOrderId }));
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the form.** Fields in order: customer (picked first unless known), amount, currency, method, cash box, date (shown only to an admin), invoice (`No invoice yet` first), note. One key for each open form, taken from `nextSubmission`. After saving, show `OutboxStatus` away, or "Deposit saved" on the shop Wi-Fi. Choosing **Cheque** opens Take cheque with "Keep as deposit" and the chosen invoice already set, because cheques need their own details and photos; the choice is offered only where Take cheque works.
- [ ] **Step 4: Add the three entries.** An Add button on the Deposits screen; `Deposit` in the profile's action row in place of `Prepaid`, for every role; `Add deposit` on the payment screen, always there, also when it says "Nothing open to pay". Rename "Keep as credit" to "Keep as deposit".
- [ ] **Step 5: Run the tests and the phone typecheck.** Expected: PASS, exit 0.
- [ ] **Step 6: Commit** `feat(mobile): add a deposit from the list, the profile and the payment screen`

---

### Task 7: Use a deposit in New sale

**Files:**
- Create: `Mobile Scanner/src/deposits/SaleDeposits.tsx`
- Modify: `Mobile Scanner/src/sales/NewSaleScreen.tsx`, `Mobile Scanner/src/sales/new-sale-phone.ts`
- Test: `Mobile Scanner/src/sales/new-sale-phone.test.ts`

**Interfaces:**
- Consumes: `depositTotal`, `followCash(draft, lbpRate)`, `startCash(draft, key, lbpRate)`, `MAX_SALE_DEPOSITS` from `shared/new-sale-model.ts`; `listDeposits`, `busyDeposits`
- Produces: `usableDeposits(rows: DepositRow[], context: { customerId: string; branchId: string; busy: Set<string> }): DepositRow[]`; `withCustomer(sale: PhoneSale, customer: PhoneSale['customer']): PhoneSale`

- [ ] **Step 1: Write the failing tests**

```ts
it('lowers the cash by the deposit', () => // $500 Quick sale, $200 deposit
  expect(followCash({ ...sale, deposits: [d200] }, rate).payments[0].amount).toBe('300.00'));
it('sends the deposit with the sale', () =>
  expect(buildPhoneSalePayload(withDeposit, key, rate).deposits).toEqual([{ advanceId: d200.advanceId, amount: '200.00' }]));
it('sends exactly what it sends today without a deposit', () => expect(buildPhoneSalePayload(sale, key, rate)).not.toHaveProperty('deposits'));
it('uses an LBP deposit at today’s rate', /* the same amount as depositAmounts gives */);
it('drops the deposit when the customer changes or is removed', () => {
  expect(withCustomer(withDeposit, other).deposits).toEqual([]);
  expect(withCustomer(withDeposit, null).deposits).toEqual([]);
});
it('keeps it when the same customer is chosen again', () => expect(withCustomer(withDeposit, same).deposits).toHaveLength(1));
it('leaves out a deposit already in a waiting action', () => expect(usableDeposits([row], { ...context, busy: new Set([row.id]) })).toEqual([]));
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Under the customer, each usable deposit reads "Ahmad has a $200.00 deposit" with **Use it**, or **Remove** once used. Pass `data.lbpRate` to every `followCash` and `startCash` call. `paid` and `remaining` include `depositTotal`; the summary shows `Deposit used`. A deposit that is no longer usable stays removable and says so. Deposits that cannot be loaded never block the sale.
- [ ] **Step 4: Run the tests and the phone typecheck.** Expected: PASS, exit 0.
- [ ] **Step 5: Commit** `feat(mobile): use a customer deposit in New sale`

---

### Task 8: Retire new prepaids and check it for real

**Files:**
- Delete: `Mobile Scanner/src/prepaid/PrepaidCreateScreen.tsx`, `Mobile Scanner/src/prepaid/PrepaidListScreen.tsx`, `Mobile Scanner/app/(tabs)/sell/customer/[id]/prepaid-new.tsx`
- Modify: `Mobile Scanner/app/(tabs)/sell/prepaid/index.tsx` (redirects to Deposits, so old links work), `feature-availability.ts` (remove `prepaidNew`), `Mobile Scanner/src/customers/customer-model.ts`, `CustomerDetailScreen.tsx:281`
- Test: `Mobile Scanner/src/customers/customer-model.test.ts`, `backend/src/features/sync/cloud-e2e.integration.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
it('shows one deposit figure on the profile', () => { // new deposits $30, old prepaid $300
  const labels = profileChips(data).map(chip => chip.label);
  expect(labels.filter(label => label.startsWith('Deposit'))).toHaveLength(1);
  expect(labels.join()).not.toMatch(/Advance|Prepaid/);
});
```

End to end, phone to PC and back: queue a $200 deposit on a $500 undelivered invoice. After sync the phone shows the order with **$300** left and one held deposit. Cancel it: the chosen box drops by $200 and the phone shows **$500** left and one refunded deposit.

- [ ] **Step 2: Run them.** Expected: FAIL on the chip labels. Fix any end-to-end failure in the task that owns the code.
- [ ] **Step 3: Implement.** The figure comes from the customer's held rows; from an older PC, use the two figures the phone shows today, both named Deposit. Store credit from returns stays as it is. Keep the `prepaid.create` action type so items already waiting still send and show.
- [ ] **Step 4: Check it in the browser preview** of the phone app, against a throwaway database, with sync only to a local relay and `APPDATA`, `USERPROFILE` and `HOME` pointed at a temporary folder. Confirm the database name before opening the app. As an admin and as an employee, away and on the shop Wi-Fi:
  - Add from all three places; press Save twice; the money is recorded once.
  - Use, remove and refund. The employee sees no Remove or Cancel, and no date.
  - A Quick sale paid by deposit plus cash, and one paid by the deposit alone.
  - At 360 px wide with a long Arabic name and a long product name: one row each, nothing cut off or scrolling sideways. Take screenshots for the owner.
- [ ] **Step 5: Run everything:** both typechecks, `npm run lint`, `npm test`, `npm --prefix "Mobile Scanner" test`, `npm --prefix "Mobile Scanner" run lint`, then `graphify update .`. Expected: exit 0, 0 lint errors, 0 failed tests.
- [ ] **Step 6: Clean up.** Remove the throwaway database and folders, and restore `Mobile Scanner/tsconfig.json`, which Expo rewrites on start.
- [ ] **Step 7: Commit** `feat(mobile): replace prepaid with deposits`

## Differences from the PC

- **Mark delivered** and **Convert** for old prepaid purchases work on the shop Wi-Fi and the PC only, as today. The PC cannot recognise a repeat of these two, so sending them from away could report a wrong result.
- Use on invoice offers undelivered invoices. Using a deposit on another open debt or installment stays on the PC.
- Deposit details show the amount, what is left, the invoice, the date and the status. The list of past uses and refunds stays on the PC.

## Not in this plan

- Publishing. Order: the PC version with Parts 1 to 3 first, with migrations `20261228100000_deposit_links` and `20261229100000_phone_deposits`; then the phone update, only on the owner's go-ahead.
