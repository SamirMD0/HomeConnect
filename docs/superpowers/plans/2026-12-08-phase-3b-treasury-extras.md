# Phase 3B Treasury Extras Implementation Plan

> Execute task by task in this session. The user supplied the implementation order and authorized continuing; Claude reviews afterwards.

**Goal:** Add expenses, cheque lifecycles, paired-voucher exchanges, customer advances, saved FX differences, and an admin management profit and loss report.

**Architecture:** Reuse `TreasuryService`, `postTreasuryVoucher`, Serializable transactions, current-user authorization, and existing report/export and frontend patterns. Preserve every existing database CHECK, foreign key, index, and migration. Every voucher remains single currency. Written cheques create no money voucher until clearing; exchanges create one ordinary PAYMENT and one ordinary RECEIPT atomically.

**Tech stack:** TypeScript, Prisma/PostgreSQL, Express, React, Vitest, Playwright; existing dependencies only.

**Spec:** User's Phase 3B brief and subsequent “NO CONSTRAINT EXCEPTION” revision. The revision takes precedence for outgoing cheques, currency exchanges, and related checks.

## Global constraints

- Work only in `D:\User\Documents\HomeConnect-phase3b`, branch `feature/phase-3b-treasury-extras`, from `6fde824e`.
- Own node_modules; no links to the main checkout. Preserve all worktrees and unrelated changes.
- Only local `homeconnect_test_phase3b` during development. Read the main checkout's database login in memory, replace only the database name, never print or persist credentials.
- Final CI uses only the explicitly authorized tmpfs Docker container and CI database names from the brief.
- No forbidden ports, live databases, push, merge, release, or phone update.
- Running servers need isolated APPDATA, backups off, phone sync off.
- Additive migrations after `20261207100200`; new enum values in an earlier separate migration. No changes to existing constraints, indexes, migrations, or sql-safety-scanner.ts.
- Money uses exact decimal arithmetic, snapshots, idempotency, reversals, closed dates and nonnegative custody. No new npm package.
- During development run only tests for touched files. Run the complete specified gate at the end.
- Light Home Connect UI, logo blue, green for money received/completed, aligned English/Arabic and RTL, dd/mm/yyyy, loading/empty/error/no-access states.

## Review focus

- Replayed and concurrent operations must preserve one source event and prevent over-application or double clearing.
- A stale admin token must not authorize a demoted user; all detail routes must enforce current role and branch.
- Bounces and corrections must restore obligation and box balances atomically, including paired exchange reversals.
- Cross-currency rounding must preserve native-currency balances and saved FX differences without creating phantom USD debt.
- Pending cheque deposits reserve wallet money without changing posted wallet/bank balances. Owner confirmed: posted wallet = ON_HAND + DEPOSITED; spendable wallet = ON_HAND.

## Tasks and commits

Progress on 09/12/2026: tasks 1–8 have ordered implementation commits through `0647798d`. Task 9 access, relay negotiation and independent checks are implemented and undergoing their final scoped verification. Task 10 screens are being integrated; task 11 remains pending. Supplier native-balance API work is in task 7; its frontend consumers are included with task 10.

Owner clarifications incorporated: wallet posted = ON_HAND + DEPOSITED and spendable = ON_HAND; wallet funds move only through cheque actions; cheque-funded advances may be applied before clearing, bounce voids their applications, and cash refunds wait for clearing.

Implementation choices: supplier FX uses a weighted opening book rate per currency, keeping currencies separate. A shortage write-off is a new immutable record with no cash voucher because the original shortage already reduced cash. Management P&L reuses the existing ex-VAT saved-cost profit report and stays out of the phone report catalog.

### 1. Schema and additive migrations

Files: `backend/prisma/schema.prisma`, new migrations, `backend/src/features/maintenance/sql-safety-scanner.test.ts`, focused schema integration tests.

- [ ] Add failing scanner coverage for every new migration and schema DB assertions for invalid new rows.
- [ ] Run the focused tests and observe the expected missing-schema failure.
- [ ] Add CHEQUE_WALLET only, ExpenseCategory/Expense, Cheque/status history, CurrencyExchange, CustomerAdvance/application/refund, and nullable FX snapshots on allocation rows and supplier payments. Reuse existing relations without changing their keys.
- [ ] Verify scanner, Prisma validation/generation, and schema constraints against the owned database; backend typecheck; commit.

### 2. Expense categories and expenses

Files: `backend/src/features/treasury/expenses.ts`, expense routes/tests, seed integration, receipt adapter.

- [ ] Write and run failing DB tests for admin rent, accountant today-only custody fuel, employee refusal, reversal, duplicate replay and demoted admin.
- [ ] Implement `recordExpense(tx, command)`, `reverseExpense(tx, command)`, category add/rename/deactivate and seeded bilingual categories. PAYMENT for expenses/withdrawals, RECEIPT for capital; source EXPENSE. Reuse supplier receipt file storage without changing it.
- [ ] Verify focused tests and typecheck; commit.

### 3. Incoming cheques

Files: `backend/src/features/treasury/cheques.ts`, customer payment validators/repositories, focused cheque tests.

- [ ] Write and run failing DB tests for a $500 CHECK receipt, deposit/clear, bounce restoring debt, return while ON_HAND, optional fee, duplicate reason, invalid transition, concurrency and branch/role access.
- [ ] Require cheque details on new CHECK payments; post receipt into counted zero CHEQUE_WALLET. Admin deposit creates PENDING TRANSFER; cheque-specific confirm/reject reuses pending mechanics without changing custody handovers. Bounce/return uses existing payment void behavior inside the same transaction.
- [ ] Verify focused tests and typecheck; commit.

### 4. Outgoing cheques

Files: cheque service, supplier payment creation/validator/correction paths, treasury reconciliation and focused tests.

- [ ] Write and run failing DB tests for $800 issuance with no voucher, clearing from bank, cancellation/bounce restoring supplier balance and two simultaneous clears.
- [ ] Require details for CHEQUE supplier payments. ISSUED has no voucher; CLEARED has one PAYMENT with source CHEQUE_OUT and clearing date. Remove the supplier transaction on bounce/cancel before clearing with reason and audit. Prevent generic corrections from bypassing cheque lifecycle.
- [ ] Verify focused tests and typecheck; commit.

### 5. Currency exchange

Files: `backend/src/features/treasury/currency-exchanges.ts`, treasury service/routes and tests.

- [ ] Write and run failing DB tests for $100 to LBP at a better actual rate, missing cash, closed source/target, wrong branch/currencies, replay, pair rollback and paired reversal.
- [ ] Implement `recordCurrencyExchange(tx, command)` and `reverseCurrencyExchange(tx, command)` through TreasuryService and postTreasuryVoucher: two ordinary single-currency vouchers with common CURRENCY_EXCHANGE source and OUT/IN directions. Save actual/official rates and USD gain. Reverse both atomically with distinct reversal source directions.
- [ ] Verify focused tests and typecheck; commit.

### 6. Customer advances

Files: new advance service, customer payment services/repositories/validators, all customer balance/statement/receivable/month-end readers and focused tests.

- [ ] Write and run failing DB tests for receipt, $70 debt/$100 payment with optional $30 advance, default refusal, installment overpayment, application to each target, refund, concurrency, cross-currency application, replay, branch and current-role access.
- [ ] Implement receipt, overpayment split in one transaction/one full receipt voucher, idempotent application without money movement, admin PAYMENT refund. Keep advances distinct from return credit and debt in all readers.
- [ ] Verify touched tests and typechecks; commit.

### 7. FX snapshots and supplier balances

Files: allocation writers, supplier summary/statement/payables/report readers, frontend supplier consumers and focused tests.

- [ ] Write and run failing tests for settled LBP amount at old/new rates, historical NULL preservation and zero LBP native balance with zero USD residual.
- [ ] Save USD difference per new non-USD allocation. Supplier payments use documented opening-ledger rate per currency. Show supplier native currency balances plus USD valuation everywhere that previously summed baseAmount alone.
- [ ] Verify touched tests and typechecks; commit.

### 8. Management profit and loss

Files: management report service, report registration/export/detail paths, focused DB tests.

- [ ] Write and run failing tests for sales, saved COGS/adjustments, damaged return, rent, FX gain and owner withdrawal excluded from net profit; enforce admin access.
- [ ] Reuse existing sales/profit report definitions for net sales and COGS. Add losses, expenses by category, saved FX differences, net profit and owner movements below net profit. Include estimated flags, detail links and “Management report — not the official accounts”.
- [ ] Verify focused tests and typecheck; commit.

### 9. Access, phone data and invariants

Files: access guards, relay capability negotiation/sync customer serializers, maintenance treasury extras checks and screen labels/tests.

- [ ] Write and run failing tests for declared advance capability, old-relay omission, forbidden ID reads, good data and planted failures for every new invariant.
- [ ] Add capability-gated customer “Advance held” only. Add expense, cheque, exchange pair/gain, advance balance and P&L parity checks; preserve single-currency checks. Add due/overdue cheque alerts and bank outstanding cheque figures.
- [ ] Verify touched tests and all four typechecks; commit.

### 10. Screens

Files: treasury expenses/cheques/exchanges pages and forms, customer advances, P&L report, navigation/translations and focused UI tests.

- [ ] Consult UI skill guidance against existing Home Connect components and tokens.
- [ ] Implement accessible bilingual screens with date formatting, role-aware actions and all required states, and payment cheque/overpayment inputs.
- [ ] Verify touched UI tests/typechecks, inspect responsive/RTL screens, capture five requested screenshots with synthetic data; commit.

### 11. Final gate and report

- [ ] Run plain npm test with DATABASE_URL absent and record exact totals.
- [ ] Stop if Docker container hc-phase3b-ci already exists. Otherwise use postgres:16, available allowed loopback port, tmpfs only and random in-memory password. Follow CI setup order and run test:ci with zero failures/skips. Remove only that container and verify removal.
- [ ] Run phone tests and all four typechecks, build, `graphify update .`, inspect diff/credential exclusions and commit final verification artifacts.
- [ ] Report commits, migration names, files by area, each money writer/voucher/test, exact totals, screenshots, skills and unresolved questions. Verify clean worktree and no prohibited actions.
