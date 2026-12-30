# Restrictions · final decisions

**Owner's decision, 2026-12-28. Final.** These rules apply to every session from A15 on, on the PC and the phone, and to every fix of an older screen.

- Read this file before writing any code. If it disagrees with the plan, a Dream screenshot or an older note, **this file wins**.
- Do not reopen a rule, and do not add an exception yourself. If a rule cannot be followed, stop and ask the owner.
- A session that breaks a rule is not done, even when its tests pass.

**Testing (owner, 2026-12-29): no full test until the owner says so.** This overrides every "Targeted tests" line in the plan.

- While building: write the tests for the changed code, but do not keep rerunning them.
- At the end of the session, once: typecheck, and the test files of the code that changed. After a failure, rerun only the file that failed.
- No whole-folder runs, no database suites, no end-to-end runs and no large made-up data unless the owner asks. The note lists what was not run.
- One quick look at each changed screen at 1440 and 1024 px.
- If a change touches money, stock or a database migration, name the database suite it needs and ask; do not run it unasked.

## 1. No mini panels for a workflow

A workflow gets a **full page with its own address**, not a small window on top of another page.

| Use a full page when any of these is true | A window is allowed only for |
|---|---|
| It has a product, customer or supplier search | A yes/no confirmation |
| It has more than one item or line | Looking at a photo or a short record |
| It moves stock or money | A short edit of one record: four simple fields or fewer, with no search, no lines and no figures to compare |
| It has steps, or figures the person must compare before saving | |
| It has more than four fields | |

- The page uses the full content width: the form on the main side, and a summary beside it that shows the result **before** saving.
- Back returns to the same list with the same filters. Reloading the page keeps the record or the choice it was opened with.
- Never open a window from inside another window, except a yes/no confirmation or a photo.
- A window that is allowed is still readable: use size `lg` or wider for a form. Nothing is cut off or squeezed, and it does not scroll sideways.
- On the phone, a workflow is a full screen, not a bottom sheet.
- **Dream's popups are not a model for workflows.** Its "Add Stock Transfer" is a small popup, and copying it is how Move stock became too small. Take Dream's lists, toolbars, spacing and field groups; do not take its popup size.

### Move stock, the first one to fix

`MoveStockDialog.tsx` becomes a page, for example `/inventory/warehouses/move`, opened from the warehouse list, a warehouse and a product.

- From and To at the top. Changing them never loses the lines without asking.
- A table of products: photo, name on its own line, in stock at From, in stock at To, quantity to move, and what each place holds afterwards.
- Several products in one move. All of them are saved or none is, and a repeated save never moves twice.
- A summary with the number of products and pieces, and a note that the branch total stays the same.
- "Move everything" for a line, a clear message on the line that has too much, and a success message that links to the move history.
- The server takes one product per move today. Several products need one new request saved in a single transaction. Do not send one request per line from the screen.

## 2. A reason is never required

- Every reason or note is **optional**, for every role and every action: correction, cancel, void, return, reject, adjustment, reversal, exchange, discount, override, reopening a period.
- Label it "Note (optional)". No star, no minimum length, no disabled Save button because of it.
- Remove the rule in all four places: the screen, the server check, the phone, and the phone-to-PC action check. Removing it only on the screen leaves a save that fails.
- When it is empty, the server stores a plain automatic text such as "Stock corrected". Some tables refuse an empty reason; keep that database rule and send the automatic text.
- History still records who did it, when, and the figures before and after. That is the control, not typed text.
- The other protections stay as they are: who is allowed, limits, and the confirmation before something that cannot be undone. No password prompt for a signed-in admin.

## 3. Clean screens

- One main action per page, in blue, always in the same place. Other actions are plain buttons or in the row's three-dot menu.
- Show what the person needs to decide now. Move the rest to a tab or a detail page. No box inside a box inside a box.
- Plain, short words. No technical words, codes or internal names on the screen.
- Line up numbers on the end side with their currency. Keep a long name on its own line (`titleColumn`).
- Use the shared pieces in `frontend/src/components/ui`. Do not make a second version of a button, table or field.
- Products and Inventory stay English only. Other areas keep the languages they have, and right-to-left must work.
- Check each screen at 1440 px and 1024 px, with no data, with a lot of data, and with long names.

## 4. Colors that mean something

A color always has the same meaning. Never use one only as decoration, and never as the only sign: add a word or an icon.

| Color | Meaning |
|---|---|
| Blue (logo) | Main action, link, the selected item, information |
| Green | Money in, paid, in stock, done |
| Amber | Needs attention soon: partly paid, low stock, due, waiting |
| Red | Overdue, out of stock, failed, or an action that removes something |
| Gray | Neutral, inactive, draft, cancelled |

- A normal money-out figure is not an error, so it is not red.
- Text stays readable on its background: contrast of at least 4.5 to 1.

## 5. No logic without error handling

Every read and every save handles **all** of these before the session is done:

| Case | What the person sees |
|---|---|
| Loading | A loading state, never a false zero or an empty list |
| Nothing there | A sentence that says so, and what to do next |
| Read failed | What failed and a Retry button. Old figures stay visible and are marked as old |
| Wrong entry | The message beside the field, before saving. Everything typed stays |
| Server refused | The real reason in plain words. Everything typed stays |
| Someone else changed it | The new figures, and a chance to check and save again |
| Connection lost during a save | "It may have been saved", with a way to check. The retry uses the same key, so it cannot save twice |
| Not allowed, or the record is gone | A clear sentence and a way back, not a blank page |
| Double click on Save | One save |

- The server checks every rule itself. The screen is not a protection.
- Stock and money changes that belong together are saved in one transaction.
- Never hide an error: no empty `catch`, and no success message before the server has answered.
- Each case that applies gets a test, including the failing ones.

## 6. No N+1 queries

- Never run a database query inside a loop, `map` or `forEach` over rows. Load all the rows with one `in` query, a relation or a grouped query, then match them in memory.
- Never send one request per row from a screen. Add one read that returns what the list needs.
- Lists are paged on the server when they can grow. Totals come from the database, not from adding up one page.
- For every new or changed list, a test proves that the number of queries is the same for 1 row and for 50 rows.
- Read only the columns the screen shows, and check that filtered and sorted columns have an index.

## 7. Look at real ERPs first

Before designing a screen, look at how ERPs do that job, and write two or three lines in the session note: what was looked at, what was taken and what was left out.

1. The Dream pages in `dream erp references/` for the look, with the popup limit in rule 1.
2. At least one working ERP for the workflow: Odoo, ERPNext, SAP Fiori or similar, from its own documentation.
3. The existing Home Connect screen and its rules. No action may disappear.

Already checked for moving stock:

- [Odoo](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/barcode/operations/transfers_scratch.html): choose the source and destination, add product lines, validate once.
- [ERPNext](https://docs.frappe.io/erpnext/stock-entry): one document with an items table. The default source and target fill each row.
- [SAP Fiori](https://www.sap.com/design-system/btp/patterns/creation-pre-horizon/dialog-creation/usage): do not create in a dialog when the person needs the page's context.

## 8. Graphify, before and after

- Before searching the code: `graphify query "<question>"`. Use `graphify path` and `graphify explain` for how things connect.
- After changing code: `graphify update .`, then check that the graph knows the new files. The git hooks also refresh it on commit.
- When the graph is out of date or does not answer, say so in the session note and search the files directly.

## Check before saying "done"

- [ ] No workflow in a window (rule 1)
- [ ] No required reason on the screen, server, phone or phone-to-PC check (rule 2)
- [ ] Looked at on screen at 1440 px and 1024 px: empty, full and long names (rules 3 and 4)
- [ ] Every case in the error table handled and tested (rule 5)
- [ ] No query or request per row, with the query count test (rule 6)
- [ ] ERP comparison written in the session note (rule 7)
- [ ] Graph updated (rule 8)

The reviewer goes through the same list and reports every broken rule as a fault.

## What breaks these rules today

Found on 2026-12-28 by searching the code. This is a starting list: search again before each fix.

### Workflows still in a window

| Screen | File under `frontend/src` | When |
|---|---|---|
| **Move stock** | `pages/inventory/MoveStockPage.tsx` (the window is deleted) | **Done 2026-12-28**, see below |
| Stock count and correction, opening count, missing or damaged stock | `features/inventory/components/` `StockMovementDialog.tsx`, `VerifyOpeningCountDialog.tsx`, `ReportStockExceptionDialog.tsx` | Clean-up session |
| Stock exception actions | `pages/inventory/StockExceptionsPage.tsx` | Clean-up session |
| Add and edit product, fill costs, product import | `features/products/components/` `ProductFormDialog.tsx`, `ProductCostFillDialog.tsx`, `ProductCsvImportDialog.tsx` | Clean-up session |
| Supplier bill, supplier payment | `features/suppliers/components/` `SupplierPurchaseFormDialog.tsx`, `SupplierTransactionFormDialog.tsx` | Clean-up session |
| Sales order, quick order, return | `features/sales-orders/components/` `CreateSalesOrderDialog.tsx`, `ScannerQuickOrderDialog.tsx`, `SalesReturnDialog.tsx`, `ReturnActionDialogs.tsx` | Clean-up session |
| Customer import, merge customers | `features/customers/components/` `CustomerCsvImportDialog.tsx`, `CustomerMergeDialog.tsx` | Clean-up session |
| Deposits, old prepaid purchases, collecting a payment | `features/deposits/` `AddDepositButton.tsx`, `DepositDialogs.tsx`, `OldPrepaidDialogs.tsx`; `features/collections/FollowUp.tsx`; `pages/AccountsReceivablePage.tsx` | Clean-up session |
| Stock on an order, damaged returns | `features/sales-orders/components/` `SalesOrderInventoryPanel.tsx`, `DamagedReturnRecoveryPanel.tsx` | Clean-up session |
| Debt and installment plan details | `pages/LedgerPage.tsx` | Clean-up session |
| Funds box money windows | `features/treasury/TreasuryDialogs.tsx` | Clean-up session |
| Expenses, cheques, exchange | `features/treasury/` `ExpensesPage.tsx`, `ChequesPage.tsx`, `CurrencyExchangesPage.tsx` | **Done 2026-12-28** (A15) |
| New repair, update status | `pages/service/` `NewServiceJobPage.tsx`, `ServiceJobStatusPage.tsx` (the windows are deleted) | **Done 2026-12-30** (A20) |

### Reasons still required

| Area | Server files under `backend/src/features` | When |
|---|---|---|
| Stock: corrections, counts, exceptions, transfers, receiving | `inventory/`, `stock-transfers/` | **Done 2026-12-28** |
| Sales: returns, below-minimum price, custom rate, stock on orders | `sales/` | **Done 2026-12-28** |
| Suppliers and customers: adjusted bill total, credit limit | `suppliers/purchases/`, `financial/credit-limits/`, `financial/domain/immutable-policy.ts` | **Done 2026-12-28** |
| Funds box: adjustment, rejected handover, deposit refund | `treasury/treasury-operations.ts`, `treasury/customer-advances.ts` | **Done 2026-12-28** |
| Actions sent from the phone | `sync/worker/worker-actions.ts` | **Done 2026-12-28** |
| Expenses, cheques, exchange | `treasury/` `expenses.ts`, `cheques.ts`, `currency-exchanges.ts` | **Done 2026-12-28** (A15) |
| Accounting: journals, periods, reviews | `accounting/` | **Done 2026-12-28** (A16) |

Each row also has its screen on the PC, and on the phone where the phone has that action. The PC goes out before the phone: an older PC would refuse an empty reason sent by a newer phone.

### Done on 2026-12-28 (branch `codex/dream-erp-a1-shell`, not released; reviewed and six faults fixed the same day)

The session note with the ERP comparison, the checks and the query counts is in `04-inventory/README.md`.

- **Move stock** is a full page at `inventory/warehouses/move`, with several products saved in one transaction.
- **Reasons** are optional in every row above, on the server, the PC, the phone and the phone-to-PC check. An empty note is stored as a plain automatic text (`backend/src/lib/automatic-notes.ts`). Going past a limit is now a box that must be ticked.
- **After the review:** New sale on the PC and the phone has the box to sell below the minimum price (admins only; a changed price must be agreed to again). The phone's return has "Allow a late return" for admins. A damaged return goes back to stock with an empty note.
- **Left out:** expenses, cheques and currency exchange (A15) and accounting (A16), with their phone screens.
- **Phone:** changed in code only. Release it after the PC.
