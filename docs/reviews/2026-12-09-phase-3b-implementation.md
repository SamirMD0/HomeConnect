# Phase 3B implementation and verification

Branch: `feature/phase-3b-treasury-extras`, worktree `D:\User\Documents\HomeConnect-phase3b`, base `6fde824e3ea52dadb1f41ad30ae017a4c184318d`.

Implemented the revised design. No `CHEQUES_ISSUED` box or `EXCHANGE` voucher type was added. Every voucher remains single currency. Existing migrations, CHECK constraints, foreign keys and indexes are unchanged. All schema changes are additive.

## Commits in the requested order

| Step | Commit | Area |
|---|---|---|
| 1 | `1789ae3c` | Additive schema and migration scanner coverage |
| 2 | `9c70e8a4` | Expenses, categories, owner movements and bill photos |
| 3 | `2d6943e6` | Received cheque lifecycle |
| 4 | `faf1d091` | Written cheque lifecycle, bank payout only at clearing |
| 5 | `777c6209` | Paired ordinary currency-exchange vouchers |
| 6 | `a8c54d06` | Customer advances and all balance readers |
| 7 | `1bbcb99d` | Saved settlement FX and supplier native balances |
| 8 | `0647798d` | Admin management P&L and shortage write-offs |
| 9 | `7f947560` | Access, capability negotiation, sync and independent checks |
| 10 | `a851cb63` | Bilingual screens, forms, navigation and synthetic screenshots |
| 11 | Final verification commit containing this report | Gate evidence and final access/catalogue regressions |

## Migrations

All migrations below are new, applied to the owned development database, and included in `sql-safety-scanner.test.ts`. The scanner implementation is unchanged.

- `20261208100000_cheque_wallet_enum`
- `20261208100100_treasury_extras`
- `20261208100200_advance_application_reversals`
- `20261209100000_staff_shortage_write_offs`
- `20261209100100_customer_advance_sync`

## Files by area

- `backend/prisma/schema.prisma` and the five migration directories: new expense, cheque, exchange, advance, application/refund and shortage-write-off records; nullable allocation FX snapshots; relay capability state.
- `backend/src/features/treasury/`: transaction writers, register reads, privacy rules, bank outstanding figures, wallet restrictions, bill storage adapter, routes and database tests.
- `backend/src/features/financial/`: advance-aware debt/installment balances, overpayment split, payment void/reissue handling, statement, receivables, ledger and saved FX. Existing default overpayment refusal is retained.
- `backend/src/features/suppliers/`, `dashboard/`, `reports/`, `sales/` and `customers/`: native supplier ledgers and weighted USD valuation, advance-aware readers, merge/transfer guards, returns/cancellation consistency, management P&L and exports.
- `backend/src/features/maintenance/invariants/`: independent expense, cheque, both-wallet-balances, exchange pair/gain, advance, report parity and overdue checks; corresponding screen labels.
- `backend/src/features/sync/worker/`, `backend/src/relay/` and `shared/`: explicit `customerAdvances` capability, old-relay omission, customer resnapshot on capability changes, customer-only held figures and shared staff cost/profit projection.
- `frontend/src/features/treasury/`: expense/cheque/exchange screens, customer advances, status actions, due alerts, source details and shared native/held balance displays. Related payment and supplier forms collect cheque details and explicit overpayment consent.
- `frontend/src/features/reports/`, `documents/`, `receivables/`, `dashboard/`, `suppliers/` and related pages: P&L with drill-downs, native supplier balances and separate held funds.
- `Mobile Scanner/src/customers/customer-model.ts`, its test, and `lookup/screens/CustomerDetailScreen.tsx`: only the customer advance-held display is new. The report catalogue test explicitly excludes the PC-only management report.

## Money writers and their evidence

All money writers run through `TreasuryService` / `postTreasuryVoucher` inside Serializable transactions. Saved FX and applications do not create money vouchers.

| Writer/action | Voucher or balance effect | Database tests |
|---|---|---|
| `recordExpense` / owner withdrawal | One PAYMENT, source `EXPENSE` | `expenses-db.integration.test.ts` |
| `recordExpense`, category CAPITAL_IN | One RECEIPT, source `EXPENSE`; outside profit | `expenses-db.integration.test.ts`, `management-profit-db.integration.test.ts` |
| `reverseExpense` | One linked REVERSAL; original retained | `expenses-db.integration.test.ts` |
| `recordReceivedCheque` via customer payment | RECEIPT to CHEQUE_WALLET, source `CUSTOMER_PAYMENT`; obligation reduced immediately | `cheques-in-db.integration.test.ts` |
| Received cheque deposit | PENDING TRANSFER, source `CHEQUE_DEPOSIT`; reserves wallet funds | `cheques-in-db.integration.test.ts` |
| Received cheque clearing | Confirms the pending transfer; wallet OUT, bank IN on clearing date | `cheques-in-db.integration.test.ts` |
| Received cheque bounce / on-hand return | Reject pending transfer when present; existing payment void creates receipt REVERSAL; applications void atomically | `cheques-in-db.integration.test.ts`, `customer-advances-db.integration.test.ts` |
| Optional bounce fee | Ordinary bank-fee expense PAYMENT | `cheques-in-db.integration.test.ts` |
| `recordWrittenCheque` via supplier payment or paid purchase | No voucher at issuance; supplier payable reduced | `cheques-out-db.integration.test.ts` |
| Written cheque clearing | One PAYMENT from bank, source `CHEQUE_OUT`, source id cheque id | `cheques-out-db.integration.test.ts` |
| Written cheque bounce / cancellation before clearing | No voucher; supplier transaction REMOVED with reason | `cheques-out-db.integration.test.ts` |
| `recordCurrencyExchange` | Exactly one PAYMENT OUT and one RECEIPT IN with shared `CURRENCY_EXCHANGE` source/id, atomic | `currency-exchanges-db.integration.test.ts` |
| `reverseCurrencyExchange` | Both linked reversals together, reason required | `currency-exchanges-db.integration.test.ts` |
| `recordCustomerAdvance` | Full RECEIPT using customer payment cash/bank/wallet rules | `customer-advances-db.integration.test.ts` |
| Debt/installment payment with `keepExtraAsAdvance` | One RECEIPT for full amount; excess becomes advance in same transaction | `customer-advances-db.integration.test.ts` |
| `applyCustomerAdvance` | No voucher; settles one permitted obligation, consumes native advance, snapshots FX | `customer-advances-db.integration.test.ts`, `fx-balances-db.integration.test.ts` |
| `refundCustomerAdvance` | One PAYMENT, source `CUSTOMER_ADVANCE_REFUND`; cheque-funded advances wait for clearing | `customer-advances-db.integration.test.ts` |
| Void advance funding | Existing receipt REVERSAL and voided applications; disallowed after cash refund | `customer-advances-db.integration.test.ts` |
| `writeOffShortage` | No voucher: original cash shortage was already posted; explicit immutable P&L loss | `management-profit-db.integration.test.ts` |
| Legacy Phase 3A bank cheque correction | Original bank reversal and replacement ordinary receipt/payment; no new registered cheque | `legacy-cheques-db.integration.test.ts` |
| Payment / return-credit allocations and supplier FX snapshots | Report-only saved differences; no extra voucher | `fx-balances-db.integration.test.ts` and focused allocation/return tests |

Reconciliation and security evidence also includes `treasury-extras-db.integration.test.ts`, `treasury-api-db.integration.test.ts`, `customer-advance-balances-db.integration.test.ts`, `management-profit-parity.test.ts`, `customer-advance-projection.test.ts`, relay capability/resnapshot tests and `service-policy.test.ts`. Tests cover concurrent clears and advance applications, stale admins, guessed ids, closed dates, source restrictions, replay, good data and planted inconsistencies.

## Owner decisions and implementation choices

- Posted wallet balance = ON_HAND + DEPOSITED. Spendable wallet balance = ON_HAND. Both are checked independently.
- Wallet funds move only through cheque actions. Expenses, exchange, manual adjustments and ordinary transfers exclude wallets.
- Cheque-funded advances can be applied before clearing. Bounce voids applications and restores the debts. Cash refund requires clearing.
- Supplier valuation uses a weighted opening book rate **per currency**. A reduction consumes only that currency's book value; zero native balance has zero USD value. Excess supplier credit uses its own saved rate.
- Management sales and COGS reuse the existing **ex-VAT saved-cost profit** definition. Owner capital/withdrawals are shown below profit; shortage write-offs create no second cash movement.
- Owner withdrawals and capital are admin-only (owner review fix, 09/12/2026). The server refuses any non-admin in `recordExpense` and again in `TreasuryService.expenseMovement`, accountants' category lists show only active EXPENSE categories, and the desktop form hides owner-money categories from them. Accountants still record ordinary expenses from their own custody, dated today.
- The new management report remains PC-only, consistent with the instruction that the phone adds only advance held. Relays receive new held fields only after explicitly declaring support.

## Verification

Development verification included 73 scoped UI/form tests, the new database acceptance suites, all four project typechecks, phone typecheck, source access checks and a 390px RTL cheque-register check with no document overflow.

### Step 11 final gate (09/12/2026)

Codex ran out of usage during step 11. Claude Code finished the gate in the same worktree. The worktree has its own real `node_modules` folders (root and `Mobile Scanner`), not junctions.

| Check | Result |
|---|---|
| `npm test` (DATABASE_URL and RELAY_DATABASE_URL unset) | 479 files passed, 70 skipped (549); **3,940 tests passed, 0 failed, 772 skipped** (the skipped tests are the database suites, which need `test:ci`) |
| `npm run test:ci` (throwaway container) | 549 files passed of 549; **4,712 tests passed, 0 failed, 0 skipped**; `assert-zero-skips` passed |
| `npm run lint` | 0 errors (234 existing warnings) |
| `npm run typecheck` (frontend, backend, relay check) | pass |
| `npm run typecheck:electron` | pass |
| Phone tests (`Mobile Scanner`, `vitest run`) | 74 files passed; **551 tests passed, 0 failed** |
| Phone typecheck (`tsc --noEmit`) | pass |
| `npm run build` | pass |
| `graphify update .` | run (`graphify-out/` is git-ignored, so not committed) |

Database setup for `test:ci` followed `.github/workflows/ci.yml`: Prisma generate, `migrate deploy`, relay database creation, `relay:generate`, `relay:migrate:deploy`, `relay:typecheck`, backend declaration emit, typecheck, lint, then `test:ci`. It ran in a temporary `postgres:16` container named `hc-phase3b-ci`. The container was published on `127.0.0.1:55432` only, used tmpfs storage with no volume or folder mount, and held only `homeconnect_ci_phase4_phase5_phase6` and `homeconnect_relay_ci`. The password was random and lived in process memory only. A script checked both URLs for host, port and database name before running. APPDATA, the config folder, backups and receipts pointed at a temporary folder with no sync credentials. The container was created and removed three times (one run per gate attempt). Each time, `docker ps -a` confirmed it was gone. No other container, image, volume, port 5433 or homeconnect database was touched.

### Uncommitted Codex changes reviewed

Kept, because each one is correct and needed:

- `shared/branch-stock-projection.ts`: adds `fxDifferenceUsd`, `fxOpeningRate`, `gainUsd`, `exchangeDifferences` and `netProfit` to the fields hidden from non-admins. This only removes fields: the PC API middleware, the relay and the phone all apply this projection, so it adds no data, cost or other-branch exposure. These fields are new in 3B. No staff screen reads them: currency exchanges are admin-only to view, and the management P&L is admin-only. `service-policy.test.ts` adds the matching test.
- `frontend/src/features/reports/components/report-columns.tsx`: the supplier movement label goes back to `Owed now`, as on base `6fde824e` and on the phone. The new native balances column is marked `desktopOnly`. `report-columns-parity.test.ts` skips desktop-only columns.
- `Mobile Scanner/src/lookup/lookup-logic.test.ts`: the phone catalogue parity check excludes the PC-only `management-profit-loss` report, which the registry marks `desktopOnly: true`.
- `branches.service.test.ts`: branch creation now reads the branch creator and creates 5 boxes (the 2 new cheque wallets added by `treasury-admin.ts`).
- `monthly-debts.repository.range.test.ts`: mocks the new `customerAdvance.findMany` and `$queryRaw` reads.
- `customer-financial.components.test.tsx`, `dashboard-frontend.test.tsx`: wrap in `QueryClientProvider`, because `CustomerAdvancesPanel` and `ChequeAlerts` use React Query.
- `ReportsPage.test.tsx`: escapes `&` in the new `Management profit & loss` title, because rendered HTML escapes it.
- The progress update in the plan document.

Reverted:

- All 7 `__snapshots__/*.snap` files. They changed line endings only (vitest rewrites them to LF on Windows). Their content was unchanged.
- `ManagementProfitReport.tsx` (`&` changed to `&amp;` in JSX text). It renders identically and no test needed it.

### Failures fixed in step 11

| Failure | Cause | Fix |
|---|---|---|
| Lint: 5 `no-useless-escape` errors in `CurrencyExchangesPage.tsx`, `CustomerAdvancesPanel.tsx`, `ExpensesPage.tsx` | `'[0-9]+(\.[0-9]{1,2})?'` in a JS string is `[0-9]+(.[0-9]{1,2})?`, so the USD amount `pattern` accepted any character as the decimal point (for example `12x34`) | Changed to `'\\.'`, so the HTML pattern has the literal dot that was intended |
| 5 tests in `branch-financial-scope-db` and `branch-report-scope-db` returned 400 `USD exchange rate must be 1` | The generic migration-row fixture filled `customer_credits` with currency USD and rate `10.00`. Real credits copy the order's rate, which `sales_orders_usd_rate_check` pins to 1. The new 3B `summarizeStoreCredit` reader converts store credit, so it rejected the impossible fixture row | Both fixtures now set `currency: 'USD', exchangeRate: '1'` |
| `customer-merge-db`: list of tables that reference a customer | 3B adds `cheques`, `customer_advances` and `customer_advance_applications`. `CustomerMergeService.merge` already moves all three | Added them to the expected list |
| `financial-db` INV-25 supplier balance expected `'200000'` | 3B per-currency `SuppliersRepository.balances` formats with `toFixed(2)` (`'200000.00'`), the same as its own `'0.00'` default; the value is unchanged | Expectation updated |
| 3 `cloud-e2e` tests: phone copy lacked `storeCreditHeld`, `balanceByCurrency`, `valuationMethod` | The worker deliberately strips new 3B fields for phones and sends only customer `advanceHeld` figures (`customer-advance-projection.ts`). The test compared the phone with raw PC data | The test applies `projectCustomerAdvances(…, true)` to its expected PC data, as the worker does |
| Second gate run only: `customer-import-db` trial-balance test timed out at 5 s | One-off stall: it took 453 ms in run 1, 442 ms in run 3, and passed in all 5 isolated repeats. 3B adds only one include there | No code change |

## Screenshots

Captured against `homeconnect_test_phase3b` with synthetic accounts and transactions. The preview imported `app` directly with `NODE_ENV=test`, isolated APPDATA, no scheduler startup, and ports 3025/5179. Both preview listeners were stopped after capture. No business records were used.

- [Expenses register](phase-3b-screenshots/expenses.png)
- [Cheque register with a cheque due within seven days](phase-3b-screenshots/cheques.png)
- [Currency exchange with both ordinary vouchers](phase-3b-screenshots/exchange.png)
- [Customer with advance held separate from return credit](phase-3b-screenshots/advance.png)
- [Management profit and loss](phase-3b-screenshots/profit-loss.png)

## Skills and sources

Used the installed `writing-plans`, `test-driven-development` (including its test guidance), `systematic-debugging`, `verification-before-completion`, and `ui-ux-pro-max` skills from `C:\Users\User\.codex\skills`. Used existing Home Connect components, tokens and workflows. No skills were downloaded, no new npm package was added, and no external template or asset was introduced.

## Scope and safety

No unresolved owner decision remains. The three clarifications above are incorporated. Historical allocation FX remains NULL and is excluded from FX reporting, as specified. This is a management report, not statutory accounts.

No live database, forbidden port, push, merge, release or phone update was used. No worktree was deleted. Main checkout changes were preserved. No CSV, environment file or credential is committed. The CI container was removed after each run (see Verification), and the step-11 commit leaves the worktree clean. Nothing was pushed or merged, and no phone update was published.
