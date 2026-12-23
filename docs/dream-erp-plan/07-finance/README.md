# 07 · Finance, treasury, tax and reports

[Master plan](../README.md) · Previous [Purchasing, receiving and vendors](../06-purchase/README.md) · Next [Point of sale and printing](../08-pos/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 05–06  
**Existing touchpoints** [frontend/src/pages/TreasuryPage.tsx](../../../frontend/src/pages/TreasuryPage.tsx) · [frontend/src/pages/LedgerPage.tsx](../../../frontend/src/pages/LedgerPage.tsx) · [frontend/src/pages/ReportDetailPage.tsx](../../../frontend/src/pages/ReportDetailPage.tsx) · [frontend/src/features/accounting](../../../frontend/src/features/accounting) · [backend/src/features/treasury](../../../backend/src/features/treasury) · [backend/src/features/accounting](../../../backend/src/features/accounting) · [backend/src/features/tax](../../../backend/src/features/tax) · [backend/src/features/reports](../../../backend/src/features/reports)  
**Regression anchor** [frontend/src/pages/ReportDetailPage.test.tsx](../../../frontend/src/pages/ReportDetailPage.test.tsx)

Keep the Lebanese chart of accounts, one USD general ledger for all branches, January–December year and admin-only month close via closePeriod. Reuse LedgerAccount, JournalEntry, JournalLine, AccountingPeriod and AccountingService. Every line carries branchId, amountUsd, currency, nativeAmount and exchangeRate. Retain native LBP and show the LBP equivalent from the recorded rate on each line. Never use today’s rate to restate history.

Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting. Reuse CashBoxKeeper, TreasuryDailyClose, Expense, ExpenseCategory, Cheque, CurrencyExchange and CustomerAdvance. Keep branch boxes, custody, handover, receipt and payment vouchers, daily close, cheques, exchange and advances in the funds box. Product and applyInventoryCost retain one weighted average across branches.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Existing box, voucher, expense/category and cheque projections and authorized payment actions | Synced | Allowed | Now |
| Budget records, purchase VAT breakdown and report, finance exports, journal and period actions | PC-only | Denied | Desktop |
| New consolidated cashflow and dashboard projections | PC-only | Denied | Desktop |

**Staff phone impact.** Changes to synced vouchers, boxes, categories and balances affect all phones. Confirm one receipt and one reversal across delayed sync.

Work through the sessions below in order. Apply the [checkpoint rules](../README.md#delivery-rules) to each change.

## B07A · Funds box forms and registers

**Checklist**

- [ ] 049–050. List expense ID, name, category, amount, method and state. Category rows show code, name, description, creation and status. Keep expense attachments, date, cash box, currency and amount in the form even where the small reference modal omits them. Link a category by ID and retain historical names.
- [ ] 051–052. Payments show ID, payee, method, bank, amount, date and status. Cashflow shows reference, bank, inflow or outflow, method, amount, date and status. Use a typed source reference for receipts, disbursements and manual vouchers. Derive the second view from the first where applicable. Map corrections to linked reversals in the source service.
- [ ] 049, 051 and 052 are views and forms over expenses and vouchers. Create no parallel payment, expense or cashflow table. Treat reference edit dialogs as reversal and replacement previews. Require a box on every leg including POS, cash sale, exchange and refund.

**Pass when** One expense creates one source expense and corresponding voucher effect. Payments and Cashflow agree. Reject a missing or wrong-branch box. Reverse once and preserve the original. Handover and daily close reconcile.

**Targeted tests** expenses-db.integration.test.ts, treasury-payments-db.integration.test.ts, treasury-corrections-db.integration.test.ts, treasury-handover-db.integration.test.ts and treasury-close-db.integration.test.ts.

Additional captures · [08 payments](../../../dream%20erp%20references/08-payments.png)

| Full page | Related dialogs and drawers |
|---|---|
| [049 expenses](../../../dream%20erp%20references/full-crawl/pages/049-expenses.png) | [add expense modal](../../../dream%20erp%20references/full-crawl/modals/049-expenses--add-expense-modal.png) · [edit expense modal](../../../dream%20erp%20references/full-crawl/modals/049-expenses--edit-expense-modal.png) |
| [050 expense category](../../../dream%20erp%20references/full-crawl/pages/050-expense-category.png) | [add expense modal](../../../dream%20erp%20references/full-crawl/modals/050-expense-category--add-expense-modal.png) · [edit expense modal](../../../dream%20erp%20references/full-crawl/modals/050-expense-category--edit-expense-modal.png) |
| [051 payments](../../../dream%20erp%20references/full-crawl/pages/051-payments.png) | [add payments modal](../../../dream%20erp%20references/full-crawl/modals/051-payments--add-payments-modal.png) · [edit payments modal](../../../dream%20erp%20references/full-crawl/modals/051-payments--edit-payments-modal.png) |
| [052 cashflow](../../../dream%20erp%20references/full-crawl/pages/052-cashflow.png) | [add cashflow modal](../../../dream%20erp%20references/full-crawl/modals/052-cashflow--add-cashflow-modal.png) · [edit cashflow modal](../../../dream%20erp%20references/full-crawl/modals/052-cashflow--edit-cashflow-modal.png) |

## B07B · Budgets and VAT included in cost

**Checklist**

- [ ] 053. Budget rows show ID, category, period, budget, spent and remaining with utilization. Derive spent from eligible posted expenses. Flag overruns and handle zero budget without division.
- [ ] 054 becomes a purchase VAT reference showing supplier bill, item, input mode, net if known, disclosed VAT if known and cost including VAT. Use the linked purchase record for corrections. No sales-tax setup, reclaim or VAT return.
- [ ] 059 replaces Purchase Tax with “VAT included in cost”. Show supplier, bill, period, method, gross cost and known VAT component. Separate unknown merged amounts from zero. Summarize only disclosed VAT with coverage counts. Build the Sales Tax tab as a non-registered status and sales reconciliation view. Show sales totals and zero output VAT, with no tax collection, VAT liability or return.

**Pass when** Both 06B examples show 220 gross each. A merged invoice without breakdown contributes no invented VAT to the disclosed total. There is no VAT receivable or output tax. Budget overruns are visible even with a zero budget.

**Targeted tests** inventory-cost-db.integration.test.ts, supplier-sources-db.integration.test.ts and new merged, separate and budget tests.

| Full page | Related dialogs and drawers |
|---|---|
| [053 budgeting](../../../dream%20erp%20references/full-crawl/pages/053-budgeting.png) | [add budget modal](../../../dream%20erp%20references/full-crawl/modals/053-budgeting--add-budget-modal.png) · [edit budget modal](../../../dream%20erp%20references/full-crawl/modals/053-budgeting--edit-budget-modal.png) |
| [054 taxes](../../../dream%20erp%20references/full-crawl/pages/054-taxes.png) | [add taxes modal](../../../dream%20erp%20references/full-crawl/modals/054-taxes--add-taxes-modal.png) · [edit taxes modal](../../../dream%20erp%20references/full-crawl/modals/054-taxes--edit-taxes-modal.png) |
| [059 tax summary](../../../dream%20erp%20references/full-crawl/pages/059-tax-summary.png) | — |

## B07C · Statements and dashboard

**Checklist**

- [ ] 055–056. Above each searchable register display total, highest category, average and growth. Expense rows include ID, name, category, description, amount, payment method, expense date and status. Income rows include ID, vendor or customer, category, amount, method, income date and status.
- [ ] 057–058. Profit & Loss shows revenue, expenses, net profit and margin followed by line item, category, comparable quarters and total. Income vs Expense shows income, expenses, difference and ratio with period, signed amounts, difference and trend.
- [ ] 005. Pair revenue versus expense bars with recent invoices. Add revenue, expense, pending invoices, budget utilization and net profit or loss cards, revenue and expense rings, profit margin versus sales lines and recent payments with invoice and account references. Use posted journal lines for profit, treasury entries for cash and open documents for outstanding amounts. Expose drilldown and reconciliation exceptions.
- [ ] Keep month close admin-only. Reconcile posted revenue, expenses and margin to the single branch-tagged ledger. Preserve native amounts, USD books and LBP visibility through export.

**Pass when** For revenue 150 and expenses 100 in one currency, difference is 50 and margin is 33.33% at two decimals. A transfer between cash boxes changes neither profit nor consolidated cash. Reject changes in closed periods. Verify refunds, partial settlement, missing exchange rate, no prior period, and separate USD and LBP exports. A non-admin cannot close a month.

**Targeted tests** accounting-engine-db.integration.test.ts, period-manual-db.integration.test.ts, reports-db.integration.test.ts and treasury-reports-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [005 finance dashboard](../../../dream%20erp%20references/full-crawl/pages/005-finance-dashboard.png) | — |
| [055 expense summary](../../../dream%20erp%20references/full-crawl/pages/055-expense-summary.png) | — |
| [056 income summary](../../../dream%20erp%20references/full-crawl/pages/056-income-summary.png) | — |
| [057 profit loss](../../../dream%20erp%20references/full-crawl/pages/057-profit-loss.png) | — |
| [058 income expense](../../../dream%20erp%20references/full-crawl/pages/058-income-expense.png) | — |
