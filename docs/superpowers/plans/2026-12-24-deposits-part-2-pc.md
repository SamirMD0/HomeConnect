# Deposits Part 2: PC Screens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff add, find, use and refund every deposit on the PC through one form and one simple table.

**Architecture:** A new `frontend/src/features/deposits/` folder holds the form, the table and its dialogs, and calls the Part 1 endpoints through the existing treasury hooks. The Deposits page and the customer's Deposits tab show the same component. New sale gets deposits through the shared sale model, as optional fields, so the phone app keeps working unchanged.

**Tech Stack:** React, TypeScript, React Query, Vite, Vitest with jsdom. No new package.

**Spec:** [2026-12-24-deposits-design.md](../specs/2026-12-24-deposits-design.md). Server part: [Part 1 plan](2026-12-24-deposits-part-1-server.md).

## Global Constraints

- The screen calls it **Deposit / عربون**. "Advance" and "prepaid" disappear from the Deposits page, the customer profile, Receive payment and New invoice.
- Table columns, in order: Customer, Invoice, Deposit, Date, Status. Full price, Paid, We owe and Remaining are removed.
- A long customer or product name gets its own line; figures never squeeze it into a narrow column.
- ADMIN, ACCOUNTANT and EMPLOYEE add and use deposits. Only an admin picks another date; the others see today's date, read-only.
- Remove from invoice, Cancel and refund, Mark delivered and Convert are admin only. The table shows an action only when the row's `can` flag allows it; it never works that out again from the role.
- No password, no reason and no amount to type when cancelling.
- A deposit is never used in New sale without someone pressing **Use it**.
- Money is shown with `formatMoney(value, currency)` from `customer-financial/utils/financial-format`, not the treasury `Money` style.
- Messages are `English / عربي`; server messages are shown as received.
- Aurora look: logo blue is the brand, green means money in or done, light only. Use the components in `frontend/src/components/ui`.
- `POST /customers/:id/prepaid-purchases` stays on the server, because phones use it until Part 3. Only the PC form is removed.
- `shared/new-sale-model.ts` is also used by the phone: new fields are optional and a sale without a deposit sends exactly the request it sends today.
- Do not run the app against `homeconnect` on port 5433; it can sync to the live phones.
- Leave `backend/src/load-env.ts`, `dream erp references/` and `docs/reviews/2026-12-01-erp-accounting-gap-assessment.md` alone. Commit only the files each task names. Do not push.

## Test commands

- Screens: `npx vitest run <file>`
- Types and lint: `npm run typecheck` (exit 0), `npm run lint` (0 errors)
- Server (Task 1): `DATABASE_URL` on a throwaway database `homeconnect_test_phase3b` at `127.0.0.1:55432`, migrated with `npx prisma migrate deploy --schema backend/prisma/schema.prisma`, then `npx cross-env RUN_TREASURY_DB_TESTS=1 vitest run <file> --no-file-parallelism`. A skipped suite is not a pass.

Screen tests use `mount`, `click`, `type`, `waitFor` and `dialog` from `frontend/src/features/customers/test-dom.tsx` and mock `services/api`, as `new-sale-payload.test.tsx` does. Assert on the text shown and on the request sent.

## Review Focus

1. The connection drops after the deposit was saved, and the cashier presses Save again: the same request id is sent, so the money is recorded once. (Task 3)
2. The list is open on **All branches** and an admin cancels a Tyre deposit: only Tyre's boxes are offered and the request goes to Tyre. (Task 4)
3. The cashier presses **Use it**, then removes a product so the total falls below the deposit: the deposit used shrinks with it, and the rest stays held. (Task 6)
4. An old deposit was paid in both USD and LBP: the dialog shows both amounts and will not save until each has a box. (Task 4)
5. The customer is changed in New sale after **Use it**: the first customer's deposit is dropped. (Task 6)

## Files

| File | Responsibility |
|---|---|
| `backend/src/features/treasury/deposits/deposit-list.ts`, `customer-advances.ts` | Two small extra fields the screens need |
| `frontend/src/features/deposits/deposits.types.ts` | Response types, copied from the server |
| `frontend/src/features/deposits/useDeposits.ts` | List query |
| `frontend/src/features/deposits/DepositTable.tsx` | Rows, status badge, row menu |
| `frontend/src/features/deposits/DepositList.tsx` | Totals, filters, table, pages and dialogs together |
| `frontend/src/features/deposits/AddDepositForm.tsx` | The one form |
| `frontend/src/features/deposits/DepositDialogs.tsx` | View, use, remove, cancel |
| `frontend/src/features/deposits/OldPrepaidDialogs.tsx` | Loads an old record and opens its existing dialogs |
| `frontend/src/pages/DepositsPage.tsx` | Page header, Add button, list |
| `shared/new-sale-model.ts`, `NewSalePage.tsx`, `SaleDeposits.tsx` | Deposits in New sale |

---

### Task 1: The two missing server fields, and the list query

`left` includes money already on an undelivered invoice, so it cannot tell New sale what is still usable. Open balances also list one sale twice, as a sale and as its debt.

**Files:**
- Modify: `backend/src/features/treasury/deposits/deposit-list.ts`, `backend/src/features/treasury/customer-advances.ts` (`customerAdvanceTargets`)
- Test: `backend/src/features/treasury/deposits/deposits-api-db.integration.test.ts`
- Create: `frontend/src/features/deposits/deposits.types.ts`, `frontend/src/features/deposits/useDeposits.ts`
- Modify: `frontend/src/features/treasury/extras-types.ts` (`AdvanceTarget`), `frontend/src/features/prepaid/hooks/usePrepaidMutations.ts`
- Test: `frontend/src/features/deposits/use-deposits.test.tsx`

**Interfaces:**
- Produces: `DepositRow.free: string`, the money not on any invoice, in the deposit's currency. `0` when `can.useOnInvoice` is false.
- Produces: `salesOrderId: string | null` on every `customerAdvanceTargets` row and on `AdvanceTarget`: the sale a debt or installment belongs to; a `sale` row gives its own id.
- Produces: `DepositRow`, `DepositPage`, `DepositInvoice`, `DepositStatus` in `deposits.types.ts`, matching `deposit-list.ts` and `deposit-status.ts`.
- Produces: `useDeposits(query: { status: 'HELD' | 'USED' | 'REFUNDED' | 'ALL'; search?: string; customerId?: string; page?: number; pageSize?: number }, enabled?: boolean)`, a React Query result of `DepositPage`. Its key starts with `useTreasuryContext().key`, so every treasury save refreshes it, and it keeps the previous page while loading.

- [ ] **Step 1: Write the failing server tests**

```ts
// $80 deposit, $50 of it on a confirmed undelivered invoice
expect(row).toMatchObject({ amount: '80.00', left: '80.00', free: '30.00' });
// the same deposit reserved for a draft
expect(reserved).toMatchObject({ free: '0.00', can: { useOnInvoice: false } });
// targets of a customer with one confirmed sale and one separate debt
expect(targets.find(t => t.kind === 'debt' && t.id === saleDebtId)!.salesOrderId).toBe(orderId);
expect(targets.find(t => t.id === plainDebtId)!.salesOrderId).toBeNull();
```

- [ ] **Step 2: Run them.** Expected: FAIL, `free` and `salesOrderId` are undefined.
- [ ] **Step 3: Implement both fields.** `free` is `refundable - usedOpen` in `toRow`. No SQL change is needed.
- [ ] **Step 4: Run the file again.** Expected: PASS, 0 skipped.
- [ ] **Step 5: Write the failing screen test** in `use-deposits.test.tsx`: `useDeposits({ status: 'HELD', customerId: 'c1' })` requests `/treasury/deposits` with those params, and a successful `useDeliverPrepaidPurchase` requests the list again.
- [ ] **Step 6: Run it.** Expected: FAIL, module not found.
- [ ] **Step 7: Implement the types and hook,** and add `['treasury']` to `useInvalidatePrepaidCaches`.
- [ ] **Step 8: Run it.** Expected: PASS.
- [ ] **Step 9: Commit** `feat(deposits): give the screens the unused amount and one list query`

---

### Task 2: The table

**Files:**
- Create: `frontend/src/features/deposits/DepositTable.tsx`
- Test: `frontend/src/features/deposits/deposit-table.test.tsx`

**Interfaces:**
- Consumes: `DepositRow` (Task 1).
- Produces:

```ts
export type DepositAction = 'view' | 'use' | 'remove' | 'cancel' | 'deliver' | 'convert';
export function depositMenu(row: DepositRow, onAction: (action: DepositAction, row: DepositRow) => void): RowMenuItem[];
export function DepositStatusBadge(props: { status: DepositStatus }): JSX.Element;
export function DepositTable(props: { rows: DepositRow[]; showCustomer?: boolean; onAction: (action: DepositAction, row: DepositRow) => void }): JSX.Element;
```

Exact copy:

| Status | Badge | Tone |
|---|---|---|
| `HELD` | Held / محتفظ به | info |
| `PARTLY_USED` | Partly used / مستعمل جزئيًا | info |
| `USED` | Used / مستعمل | success |
| `REFUNDED` | Refunded / مردود | neutral |
| `VOIDED` | Reversed / ملغى | neutral |
| `REFUND_NOT_RECORDED` | Cancelled, refund not recorded / ملغى دون تسجيل الرد | warning |

Menu labels: View / عرض; Use on invoice / استعمال على فاتورة; Remove from invoice / إزالة من الفاتورة; Cancel and refund / إلغاء ورد المبلغ; Mark delivered / تم التسليم; Convert / تحويل. For `REFUND_NOT_RECORDED` the cancel label is Record the refund / تسجيل الرد.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows only customer, invoice, deposit, date and status', () => {
  expect(headers()).toEqual(['Customer', 'Invoice', 'Deposit', 'Date', 'Status']); // plus the unnamed menu column
});
it('names the invoice, or says there is none', () => {
  // { number: 'SO-104', label: 'Fridge' }, null, and an old record { number: null, label: 'Oven' }
  expect(invoiceCells()).toEqual(['SO-104 · Fridge', 'No invoice yet', 'Oven']);
});
it('adds what is left only when part was used', () => {
  expect(depositCells()).toEqual(['$200.00', '$80.00 · $30.00 left']); // HELD, PARTLY_USED with left '30.00'
});
it('offers only what the server allows', () => {
  expect(menuLabels({ can: none })).toEqual(['View / عرض']);
  expect(menuLabels({ can: { ...none, useOnInvoice: true, cancel: true } }))
    .toEqual(['View / عرض', 'Use on invoice / استعمال على فاتورة', 'Cancel and refund / إلغاء ورد المبلغ']);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement** with `Table` and `titleColumn`. The phone number and `BranchRowLabel` go under the customer name. The invoice links to `/sales-orders/:orderId` when `orderId` is set. Below the `md` width each row is one card: name, then invoice, then amount, date and status on one line. `showCustomer={false}` drops the Customer column for the profile tab.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(deposits): add the simple deposits table`

---

### Task 3: The Add deposit form

**Files:**
- Create: `frontend/src/features/deposits/AddDepositForm.tsx`
- Test: `frontend/src/features/deposits/add-deposit-form.test.tsx`

**Interfaces:**
- Consumes: `DepositInvoice` (Task 1), `CustomerPicker`, `CurrencySelect`, `DestinationField`, `ChequeFields`, `useTreasuryMutation`.
- Produces: `AddDepositForm(props: { customer?: { id: string; name: string; phone: string }; onSuccess: () => void })`. It has no window of its own; callers put it in a `GuardedModal` titled `Add deposit / إضافة عربون`.

Field order: customer (picker, or name and phone when given), amount and currency, payment method, cash box, date, invoice, note. The invoice choice comes from `GET deposits/invoices?customerId=`; its first option is `No invoice yet / لا فاتورة بعد` and the others read `SO-104 · Fridge · $500.00 left`. Save button: `Save deposit / حفظ العربون`.

- [ ] **Step 1: Write the failing tests**

```ts
it('saves a deposit with no invoice', async () => {
  expect(sent()).toEqual({ url: '/treasury/customers/c1/advances', data: { amount: '100', currency: 'USD', paymentMethod: 'CASH', businessDate: '2026-12-24', requestId: expect.any(String) } });
});
it('sends the chosen invoice', async () => { expect(sent().data.salesOrderId).toBe('o1'); });
it('locks the date for staff and leaves it open for an admin', async () => { /* EMPLOYEE and ACCOUNTANT readOnly true, ADMIN false */ });
it('sends the same request id when Save is pressed again after a lost connection', async () => {
  expect(requestIds()).toHaveLength(2);
  expect(new Set(requestIds()).size).toBe(1);
});
it('says the deposit was already saved when the first try reached the server', async () => {
  // 409 IDEMPOTENCY_CONFLICT after the amount was edited
  expect(alertText()).toContain('This deposit was already saved from an earlier try. Check the deposits list.');
});
it('clears the chosen invoice when the customer is changed', async () => { expect(sent().data.salesOrderId).toBeUndefined(); });
```

- [ ] **Step 2: Run them.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Create `requestId` once when the form opens. Guard Save with `useSingleSubmit`. Arabic for the conflict message: `حُفظ هذا العربون في محاولة سابقة. تحقق من قائمة العربون.` When the deposit is larger than the invoice balance in the same currency, show `The extra $50.00 stays on the customer's account. / يبقى الفائض في حساب الزبون.` and still allow saving.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(deposits): add one form for every deposit`

---

### Task 4: Using, removing and refunding

**Files:**
- Create: `frontend/src/features/deposits/DepositDialogs.tsx`, `frontend/src/features/deposits/OldPrepaidDialogs.tsx`
- Modify: `frontend/src/features/prepaid/components/PrepaidDetailsDialog.tsx` (remove its Cancel button, add `onRevertDelivery?: () => void`, shown for a delivered record)
- Test: `frontend/src/features/deposits/deposit-dialogs.test.tsx`

**Interfaces:**
- Consumes: `DepositRow`, `DepositInvoice`, `AdvanceTarget.salesOrderId` (Task 1); `DepositAction` (Task 2).
- Produces: `DepositDialogs(props: { open: { action: DepositAction; row: DepositRow } | null; onClose: () => void })`. It opens the right window for any row, old or new, and calls `useRecordBranch(row.branchId)`.

| Action | Window |
|---|---|
| View | Customer, invoice, deposit, date, status. A new deposit also lists its uses and refunds from `GET customers/:id/advances`. An old record opens `PrepaidDetailsDialog`, where an admin keeps Edit, Record payment and Revert delivery. |
| Use on invoice | Two groups. **Not delivered yet**, from `deposits/invoices`: `POST deposits/:id/use`, no amount to type. **Other open balances**, from `advance-targets`, without debts or installments that have a `salesOrderId` and without sales already in the first group: `POST customers/:id/advances/:id/apply` with an amount, filled in with the smaller of `free` and the balance when the currency is the same, empty otherwise. |
| Remove from invoice | One confirmation: `The $200.00 goes back to the customer's account. No cash moves. / يعود المبلغ إلى حساب الزبون. لا يتحرك أي نقد.` Then `POST deposits/:id/release`. |
| Cancel and refund | Customer, invoice, amount to give back, then one box choice for each currency in `row.refund`. New: `POST deposits/:id/cancel`. Old: `POST deposits/old/:id/cancel`. |
| Mark delivered, Convert | The existing dialogs, after loading the record with `prepaidApi.getPrepaidPurchase`. |

- [ ] **Step 1: Write the failing tests**

```ts
it('refunds with only a box to choose', async () => {
  expect(cancelText()).toContain('$200.00');
  expect(cancelDialog().querySelectorAll('input, textarea')).toHaveLength(0);
  expect(sent()).toEqual({ url: '/treasury/deposits/d1/cancel', data: { boxId: 'tyre-cash', requestId: expect.any(String) } });
});
it('offers only the boxes of the deposit branch, never another person\'s custody', async () => {
  // All branches selected, row.branchId 'b2'
  expect(boxOptions()).toEqual(['Tyre cash · USD', 'My cash · USD']);
  expect(getRecordBranch()).toBe('b2');
});
it('asks for a box for each currency of an old deposit', async () => {
  // refund { USD: '100.00', LBP: '895000' }; Save stays disabled with only the USD box chosen
  expect(sent().data.boxIds).toEqual({ USD: 'usd-box', LBP: 'lbp-box' });
});
it('warns before refunding an imported deposit', async () => {
  expect(cancelText()).toContain('If the old system still shows this credit, the next import brings it back.');
});
it('asks whether the cash was already returned when the refund was never recorded', async () => {
  expect(cancelText()).toContain('Record this only if the money was not already recorded as returned.');
});
it('shows the server message when the box is short', async () => { expect(alertText()).toBe(serverMessage); });
it('does not list a sale and its own debt twice', async () => { expect(balanceChoices()).toEqual(['SO-090', 'Old debt']); });
it('uses the deposit on an undelivered invoice without an amount', async () => {
  expect(sent()).toEqual({ url: '/treasury/deposits/d1/use', data: { salesOrderId: 'o1', requestId: expect.any(String) } });
});
```

- [ ] **Step 2: Run them.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Boxes come from `boxes`, filtered by `branchId === row.branchId` and, for custody, by the signed-in user. Arabic copy: imported `إذا بقي هذا الرصيد في النظام القديم فسيعيده الاستيراد التالي.`; not recorded `سجّل هذا فقط إذا لم يُسجّل رد المبلغ من قبل.` A refund with an empty `row.refund` (nothing was paid) asks for no box and says `Nothing was paid, so no money moves. / لم يُدفع شيء، لذلك لا يتحرك أي مال.`
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(deposits): use, remove and refund a deposit from its row`

---

### Task 5: The page, the profile and Receive payment

**Files:**
- Create: `frontend/src/features/deposits/DepositList.tsx`, `frontend/src/pages/DepositsPage.tsx`
- Modify: `frontend/src/App.tsx` (the `/prepaid` address stays), `frontend/src/features/customer-financial/components/CustomerFinancialProfile.tsx`, `frontend/src/pages/customers/CustomerProfilePage.tsx`, `frontend/src/features/financial-ledger/components/GlobalReceivePaymentDialog.tsx`, `AddFinancialObligationDialog.tsx`, `FinancialObligationTypeStep.tsx`, `CancelDebtDialog.tsx`
- Delete, after checking nothing imports them: `PrepaidPurchasesPage.tsx`, `CustomerAdvancesPanel.tsx`, `CreatePrepaidPurchaseForm.tsx` with its mutation and schema, and in `features/prepaid`: `CustomerPrepaidHistory`, `CustomerPrepaidPanel`, `PrepaidFilters`, `PrepaidMobileCard`, `PrepaidRowActions`, `PrepaidSummaryCards`, `PrepaidTable`, plus the list hook, filter helpers and states nothing else uses. Keep `prepaidQueryKeyPrefix`.
- Test: `frontend/src/features/deposits/deposits-page.test.tsx`, `frontend/src/features/deposits/add-deposit-places.test.tsx`; update `money-figures.test.tsx`, `money-screen-faults.test.tsx`, `prepaid.components.test.tsx`, `customer-financial.components.test.tsx`, `financial-mutations.api.test.ts`, `financial-mutation.schemas.test.ts`

**Interfaces:**
- Consumes: `useDeposits`, `DepositTable`, `AddDepositForm`, `DepositDialogs`.
- Produces: `DepositList(props: { customerId?: string })`. With a customer it hides the Customer column, keeps its filters in memory and starts on All; without one it keeps them in the address with `useListQuery` and starts on Held.

Above the table: `Total held / المحتفظ به` in USD and LBP, and `Deposits held / عدد العربون`. Under them, one line: `Total held is money that could still be refunded, including deposits on invoices not delivered yet. The accounts show only money not yet on a confirmed invoice. / المحتفظ به هو ما يمكن رده، ومنه العربون على فواتير لم تُسلّم. الحسابات تعرض فقط ما لم يدخل فاتورة مؤكدة.`

- [ ] **Step 1: Write the failing tests**

```ts
it('opens on held deposits, with totals from the server', async () => {
  expect(listParams()).toMatchObject({ status: 'HELD', page: 1, pageSize: 25 });
  expect(totals()).toEqual(['$300.00', '895,000 LBP', '3']);
});
it('goes back to page 1 when the filter or search changes', async () => { expect(listParams()).toMatchObject({ status: 'USED', page: 1 }); });
it('does not offer Add deposit until one branch is chosen', async () => { expect(addButton()).toMatchObject({ disabled: true, title: CREATE_NEEDS_BRANCH }); });
it('keeps the rows and offers Retry when a refresh fails', async () => { expect(document.body.textContent).toContain('SO-104'); });
it.each(['Deposits page', 'customer profile', 'Deposits tab', 'Receive payment'])('opens the same form from: %s', async (place) => {
  expect(await openFrom(place)).toContain('Save deposit / حفظ العربون');
});
it('lets an employee add a deposit from the profile', async () => { expect(findButton('Add deposit')).toBeDefined(); });
it('offers a deposit in Receive payment when nothing is unpaid', async () => { expect(findButton('Take a deposit / قبض عربون')).toBeDefined(); });
it('keeps store credit from returns on the Deposits tab', async () => { expect(tabText()).toContain('Store credit from returns'); });
it('no longer creates a prepaid purchase', async () => { expect(newInvoiceChoices()).toEqual(['Single debt', 'Installment Plan']); });
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the list and page.** On the profile page, the Add deposit button uses `canRecordCustomerPayment`, because the buttons beside it are admin only and employees may add deposits.
- [ ] **Step 4: Stop old cancels at the source.** In `CancelDebtDialog`, a `PREPAID_PURCHASE` with money paid shows `Cancel and refund this deposit from the Deposits page. / ألغِ هذا العربون ورد مبلغه من صفحة العربون.` with a link to `/prepaid` and no cancel button. The server already refuses it there. Test this in `customer-financial.components.test.tsx`, replacing the test that offers prepaid cancellation.
- [ ] **Step 5: Delete the replaced files and update the named tests.** Remove a test only when the component it covers is deleted. Edit, bill history, deliver, revert and convert tests stay. Update the figures snapshot by reading the new figures against the mocked data, not by accepting them blindly.
- [ ] **Step 6: Run** `npx vitest run frontend/src/features/deposits frontend/src/features/prepaid frontend/src/features/customer-financial frontend/src/features/treasury frontend/src/features/financial-ledger` and `npm run typecheck:frontend`. Expected: PASS, exit 0.
- [ ] **Step 7: Commit** `feat(deposits): add deposits from the page, the profile and Receive payment`

---

### Task 6: Deposits in New sale

**Files:**
- Modify: `shared/new-sale-model.ts`, `frontend/src/pages/sales-orders/NewSalePage.tsx`
- Create: `frontend/src/features/sales-orders/new-sale/SaleDeposits.tsx`
- Test, all in `frontend/src/features/sales-orders/new-sale/`: `new-sale-model.test.ts`, `new-sale-payload.test.tsx`; create `new-sale-deposits.test.tsx`

**Interfaces:**
- Consumes: `useDeposits`, `DepositRow.free` (Task 1).
- Produces:

```ts
export interface SaleDeposit { advanceId: string; currency: SaleCurrency; free: string }
// SaleDraft gains: deposits?: SaleDeposit[]
/** Cents of the sale currency each deposit pays, in order, never above the total. */
export function depositAmounts(draft: SaleDraft, lbpRate: number): { advanceId: string; cents: number }[];
export function depositTotal(draft: SaleDraft, lbpRate: number): number;
export function followCash<T extends SaleDraft>(draft: T, lbpRate?: number): T; // default 0
```

The amount is always worked out from the current total and never stored, so it cannot go stale. A deposit in the other currency is converted at today's rate and rounded **down** to a whole cent or pound, so the server never needs more than the deposit holds.

- [ ] **Step 1: Write the failing model tests**

```ts
it('uses no more than the total, in the order chosen', () => {
  // $150 sale, deposits of $100 and $80
  expect(depositAmounts(draft, 0).map(d => d.cents)).toEqual([10000, 5000]);
});
it('shrinks when the total falls', () => { /* total becomes $60 */ expect(depositTotal(draft, 0)).toBe(6000); });
it('converts and rounds down', () => { /* 1,000,000 LBP, rate 89500, USD sale */ expect(depositTotal(draft, 89500)).toBe(1117); });
it('makes automatic cash cover only the rest', () => { expect(followCash(quick, 0).payments[0]!.amount).toBe('50.00'); });
it('accepts a quick sale the deposit pays in full, with no empty payment problem', () => { expect(saleProblems(quick, 0, true)).toEqual([]); });
it('asks for a due date only for what is left after the deposit', () => { expect(saleProblems(paidByDeposit, 0, true)).toEqual([]); });
it('sends no deposits key when none is used', () => { expect(buildNewSalePayload(draft, 'k')).not.toHaveProperty('deposits'); });
it('sends each deposit in the sale currency and leaves out an empty automatic payment', () => {
  expect(buildNewSalePayload(quick, 'k')).toMatchObject({ deposits: [{ advanceId: 'd1', amount: '100.00' }], payments: [] });
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the model.** `saleProblems` compares payments plus deposits with the total. Add the problem `Choose the customer whose deposit is used.` for a draft with deposits and no customer. Leave out deposits that pay 0. A sale takes at most 10.
- [ ] **Step 4: Write the failing page tests** in `new-sale-deposits.test.tsx`

```ts
it('says what the customer has and uses it only when asked', async () => {
  expect(document.body.textContent).toContain('Rami has a $100.00 deposit');
  expect(sentWithoutPressing()).not.toHaveProperty('deposits');
});
it('drops the deposit when the customer is changed or Cash is pressed', async () => { expect(sent()).not.toHaveProperty('deposits'); });
it('does not offer a deposit reserved for another invoice, or an old prepaid record', async () => { expect(useButtons()).toHaveLength(1); });
it('still lets the sale be made when deposits cannot be loaded', async () => {
  expect(document.body.textContent).toContain('Deposits could not be loaded');
  expect(buttonWith('Confirm sale')!.disabled).toBe(false);
});
```

- [ ] **Step 5: Run them.** Expected: FAIL.
- [ ] **Step 6: Implement `SaleDeposits` and the page.** It sits above Payment and shows one line for each row of kind `DEPOSIT` with `can.useOnInvoice`, with **Use it / استعمله**, then **Remove / إزالة**. Totals gain a `Deposit used` line between Total and Paid now. Changing the customer, the selling branch or the sale currency clears `deposits`. An automatic payment of 0 is not shown.
- [ ] **Step 7: Run** `npx vitest run frontend/src/features/sales-orders "Mobile Scanner/src/sales"` and `npm run typecheck`. Expected: PASS, and the existing payload snapshots are unchanged.
- [ ] **Step 8: Commit** `feat(sales): use a customer deposit in New sale`

---

### Task 7: The invoice and cancelling a sale

**Files:**
- Modify: `frontend/src/features/sales-orders/types/sales-orders.types.ts`, `frontend/src/features/documents/components/SalesInvoiceDocument.tsx`, `frontend/src/features/sales-orders/components/PaymentSummaryCard.tsx`, `frontend/src/features/sales-orders/components/SalesOrderCancelDialog.tsx`
- Test: `frontend/src/features/sales-orders/order-documents.test.tsx`, `frontend/src/features/sales-orders/order-screen-faults.test.tsx`

**Interfaces:**
- Consumes: `depositsApplied`, `balanceAfterDeposits` on a sales order; `depositsToRelease: { advanceId: string; amount: string; currency: 'USD' | 'LBP' }[]` on the cancel preview. The server already sends all three.

- [ ] **Step 1: Write the failing tests**

```ts
it('prints the deposit and what is left after it', () => {
  // $500 invoice, nothing paid at the counter, $200 deposit
  expect(invoiceTotals()).toMatchObject({ Deposit: '$200.00', Remaining: '$300.00' });
});
it('prints no deposit line when none was used', () => { expect(invoiceTotals()).not.toHaveProperty('Deposit'); });
it('shows the same figures on the order page', () => { expect(paymentCard()).toContain('$300.00'); });
it('says which deposits go back to the customer before a sale is cancelled', () => {
  expect(cancelText()).toContain("goes back to the customer's account");
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The printed line is `Deposit / العربون`, between Paid and Remaining, only when `depositsApplied` is above 0. Remaining prints `balanceAfterDeposits`. The Create Debt and Create Plan buttons keep using `remainingAmount`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sales): show the deposit on the invoice and when a sale is cancelled`

---

### Task 8: Check it in the real app

**Files:** none, except fixes, each with a failing test first.

- [ ] **Step 1: Start a safe copy.** Use a new throwaway database on `127.0.0.1:55432`, migrated and seeded, with sync off and `APPDATA` and `USERPROFILE` pointed at a temporary folder. Confirm the database name and that sync is off before opening the app.
- [ ] **Step 2: Walk the spec's "Done when" list** as an admin:
  - Add a deposit from the Deposits page, the profile and Receive payment.
  - Confirm a $500 invoice with a $200 deposit: the customer owes **$300**.
  - Cancel the $200 deposit: the chosen box drops by $200 and the customer owes **$500**.
  - Make a Quick sale paid by deposit plus cash, and one paid by the deposit alone.
  - Cancel an old prepaid purchase with money on it, and record a refund that was never recorded.
- [ ] **Step 3: Repeat the add as an employee.** The date is locked, and Remove and Cancel are absent.
- [ ] **Step 4: Check the look** at 1366 px and 390 px wide with a long Arabic customer name and a long product name. Nothing scrolls sideways and no name becomes a tall narrow column. Take screenshots for the owner.
- [ ] **Step 5: Run everything:** `npm run typecheck`, `npm run lint`, `npm test`, then `graphify update .`. Expected: exit 0, 0 lint errors, 0 failed tests.
- [ ] **Step 6: Remove** the throwaway database container and temporary folder.

## Not in this plan

- The phone form and list (Part 3).
- Publishing. Parts 1 and 2 are released together, and any database the app runs on first needs migration `20261228100000_deposit_links`.
