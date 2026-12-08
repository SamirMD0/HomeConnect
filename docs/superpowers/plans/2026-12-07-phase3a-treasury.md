# Phase 3A Treasury Implementation Plan

**Goal:** Record each new cash/bank movement in a branch treasury, keep cash in its receiver's custody until confirmed handover, and reconcile immutable vouchers, balances and daily closes.

**Architecture:** A single TreasuryService posts entries and compare-and-set box balances inside the existing Serializable financial transaction. Business documents retain their own original currency/rate; treasury vouchers preserve that money snapshot. Transfers reserve spendable cash until confirmation. Corrections append reversing vouchers and never rewrite posted financial fields. Fresh roles and branch grants govern treasury access.

**Tech Stack:** Existing Prisma/PostgreSQL, Decimal, Express, React/Tailwind, React Native and Vitest. No new npm package.

**Spec:** [Treasury brief and owner clarification](../specs/2026-12-07-phase3a-treasury.md). The uncommitted main-checkout accounting assessment sections 10–12 are background and remain untouched.

**Execution:** Native implementation in this session; Claude reviews afterwards. The owner's explicit continue instruction authorizes execution and the ten commits below. No additional plan approval or agent delegation is required.

## Global constraints

- Base `80520794`; work only in `D:\User\Documents\HomeConnect-phase3a`, branch `feature/phase-3a-treasury`, with its own dependency directories. Delete no worktree.
- Development data only in `homeconnect_test_phase3a`, local host; read credentials only in memory from the main backend env file, change only the database name, and never log/save authenticated URLs. No shop, production, remote or other test database.
- Ports 3001, 3002, 3003, 3006, 3007 and 3011 are forbidden. A backend uses isolated APPDATA, backups off and phone sync off.
- Add migrations strictly after `20261207090200`; never alter historical migrations/scanner or drop/replace database objects. Backfills only target NULLs in new columns.
- Fresh admin checks use requireCurrentAdmin; settings/label secrets and staff return password confirmation retain their existing policies.
- Targeted touched-file tests during implementation. Full plain/CI/phone gates only at the end. No push, merge, release, phone update, CSV/env/password commit.
- Blue branding, green for money received/done, light theme only, aligned English/Arabic/RTL. Every screen covers loading, empty, error and no-access states.

## Decisions and review focus

- Staff debt/plan recording gains access only on the two named routes, and only for accessible customer branches. Staff date equals today's business date. Financial corrections remain admin-only.
- **Owner decision (2026-12-07):** allow a zero-amount OPENING voucher only. Every other voucher amount remains positive.
- Preserve exact Decimal amounts and whole LBP; treasury balances/entries use 18,2 precision without widening existing financial columns.
- A source event has one voucher per direction. Corrections/restores need an explicit event revision so a new, audited event can post once without losing its original document identity.
- Reservation/CAS tests must race handover against another handover, refunds and confirmation/rejection; pending cash remains in the sender's book balance.
- Owner decision (2026-12-07): old documents and customer imports are excluded. Preserve historical exclusion through void/correction/reissue/restore and into replacements; actual cash changes use an explicit admin adjustment. Test this without minting historical cash.
- Daily closing an earlier date while later entries exist must calculate that date's expected amount and apply only its difference. Closed-date guards cover both boxes of a transfer and reversal date selection.
- Fresh-role tests cover demoted admins choosing boxes, backdating, printing receipts and guessing another user's box/shortage. Branch membership is rechecked at mutation/confirmation time.

## Commit 1 — Schema, additive migration and safety tests

Files: `backend/prisma/schema.prisma`; new `backend/prisma/migrations/20261207100000_treasury/migration.sql`; `backend/prisma/treasury-migration.test.ts`; new `backend/src/features/treasury/treasury-db.test-support.ts`; this plan/spec.

- [x] Add a failing discovery/scanner/schema test before the migration. Assert every new migration is later than average cost and has no unchanged-scanner violations.
- [x] Add CashBox, CashBoxKeeper, TreasuryVoucher, TreasuryEntry, TreasurySequence, StaffShortage and DailyClose with restrictive references, uniqueness, currency/precision/owner/negative-balance checks. Use branch closure for linked boxes and vouchers.
- [x] Add source revision/exclusion fields needed by existing Payment, CashRefund and SupplierTransaction. NULL-guard the historical exclusion backfills.
- [x] Seed unopened Cash USD, Cash LBP and Bank USD for each existing branch, without historical vouchers. Custody remains lazy.
- [x] Test real constraints and seeded state in the owned development database; generate Prisma, run affected checks and commit a buildable schema.

## Commit 2 — TreasuryService posting primitives

Files: new `backend/src/features/treasury/treasury.service.ts`, `treasury-money.ts`, `treasury-policy.ts`, `treasury-posting.ts`, unit and `treasury-db.integration.test.ts` tests.

Interfaces: `TreasuryService` consumes the caller's `Prisma.TransactionClient`; it never opens a second transaction. Posting input includes source identity/revision/direction, actor, branch, business date, currency, amount/rate/base USD, type and from/to boxes. Box balances and entries commit together; numbers come from a transactional branch/year/prefix counter.

- [x] Red/green tests for receipts, payments, transfers, exact USD/LBP, missing bank, rollback, source replay/fingerprint mismatch, gapless numbering and concurrent receipt CAS.
- [x] Implement lazy custody, active bank routing, current actor/grant checks, spendable balance including pending reservations and closed-date guards.
- [x] Verify that failure anywhere rolls back business transaction, entries, balance and numbering. Run touched tests/typecheck and commit.

## Commit 3 — Money in and staff recording rights

Files: `financial/debts/debts.repository.ts`, `debts.routes.ts`, `financial/installment-plans/installment-plans.repository.ts`, `installment-plans.routes.ts`, `financial/payments/payments.repository.ts`, `financial/payments/counter-payment.ts`, `customers/customer-import.service.ts`; payment input schemas; authorization/branch meta tests; `sync/worker/worker-db.integration.test.ts`; desktop customer financial/debt/plan components; phone `src/permissions/can.ts` and payment entry points.

Interfaces: repository payment creation calls `TreasuryService.receivePayment(tx, payment, options)` before returning. The import writer explicitly excludes historical imports. Only staff recording permissions change; existing allocation/status/FX/idempotency paths remain authoritative.

- [x] Red/green DB tests for each staff role recording debt and installment payments, cash custody, card/bank routing, OTHER routing, concurrent counter receipts and prepaid deposit receipts. Owner also selected currency-bank routing for CHECK; added the missing enum through a new additive migration.
- [x] Retain recordScopeGuard. Test guessed cross-branch IDs, All scope writes, cancelled/overpaid obligations, conflicting replays, today-only staff dates and admin backdates.
- [x] Add actual worker replay coverage proving the real employee identity receives one custody voucher. Cover fresh demotion, staff-owned receipts and forbidden correction routes.
- [x] Show only record-payment controls to staff on desktop and phone; correction/void/reallocate stay hidden. Test visibility and receipt printing. Commit after affected verification.

## Commit 4 — Money out, corrections and shortages

Files: `sales/returns/sales-returns.service.ts`, `sales-return-reversals.service.ts`; `financial/payments/payments.service.ts` and input schemas; `suppliers/transactions/supplier-transactions.service.ts`, repository/validator; `suppliers/purchases/supplier-purchases.service.ts`; targeted writer DB tests and fixtures.

Interfaces: `TreasuryService.payRefund`, `reverseSource`, `receiveRecoveredRefund`, `recordUnrecoveredRefund`, and `postSupplierPayment` execute inside each business transaction. Correction options carry an admin-selected box; source revisions and optimistic CAS distinguish audited update/remove/restore events.

- [x] Red/green tests: staff cannot refund beyond spendable custody; admin branch-box refund; void after handover using an explicit admin box; same-ID correction and amount reissue reverse then post.
- [x] Supplier amount/currency/method edits, remove and restore append appropriate vouchers; concurrent edits have one winner. Reallocation creates no treasury entry.
- [x] Return reversal with recovered cash receipts into the acting admin's custody; unrecovered cash creates exactly one shortage against the original refund payer.
- [x] Preserve stock/value/VAT/receivable behavior and return password rules. Scope fixture cleanup to its own newly created treasury rows. Verify and commit.

## Commit 5 — Opening, adjustments and handover

Files: treasury opening/transfer services and tests; keeper assignment policy and admin API as needed.

- [ ] Red/green opening once (existing vouchers reconciled to count), negative-balance protection, signed adjustments with required reasons and fresh admin authorization.
- [ ] Red/green custody handover reservation, keeper/admin confirm or reasoned reject, current branch access and same-branch/currency checks.
- [ ] Test double-send/confirm/reject replay, concurrent reservations, staff sender ownership, admin-only instant branch/bank transfers and both-box atomic rollback. Verify and commit.

## Commit 6 — Daily close

Files: new treasury close service, types and targeted DB tests.

- [ ] Red/green exact/shortage/overage closes; compute day opening plus entries with Decimal; a difference needs a reason.
- [ ] Post shortage/overage adjustment in the same transaction. Assign shortage to custody owner or branch-box closer. Preserve later-day entries when closing an earlier date.
- [ ] Test one close per box/date, owner/keeper/admin access, closed-date refusal on every posting direction and current-day correction behavior. Verify and commit.

## Commit 7 — Scoped reads and API

Files: treasury routes/controller/validators/read service; `backend/src/app.ts`, `backend/src/app-branch-scope-meta.test.ts`, existing authorization registry and branch fixtures.

- [ ] Add box list/statement, voucher detail, destinations, pending handovers, close history, admin shortages/settlement, badges and scoped mutation endpoints.
- [ ] Staff reads include only own custody and kept boxes; admin reads include all boxes in scope. Test guessed IDs for accountant/employee/demoted admin, inactive users and withdrawn branch grants. Treat All scope as read-only even with one accessible branch.
- [ ] Add admin box creation/activation/allow-negative-bank controls and keeper management without exposing unrelated user or custody data. Make new branches receive default boxes through their existing create transaction.
- [ ] Verify API/role/branch architecture tests and commit.

## Commit 8 — Reports and invariants

Files: treasury report/invariant services; `maintenance/invariants/ledger-invariants.ts` and screen types; existing reports cash-flow service/types/tests; targeted integration tests.

- [ ] Report box balances with clearly labelled today's-rate USD total, period movements, shortages and close history. Reconcile cash-flow customer payments/refunds/supplier payments to source vouchers.
- [ ] Add all eight requested checks: ledger sums, voucher entry shapes, payment lifecycle, cash refunds, supplier payment lifecycle, opened-box negatives, aged pending handovers and open shortages.
- [ ] Good-data tests and deliberately planted missing/mismatched/duplicated source/entry data must prove diagnostics; database constraints must reject impossible negative/precision violations. Historical/import exclusions stay visible in reconciliation counts.
- [ ] Verify read-only behavior, currency/rate labelling, scope/access and commit.

## Commit 9 — Desktop screens and payment destinations

Files: new `frontend/src/features/treasury/` components/API/hooks/types, treasury page and existing route/menu registry; payment/refund/supplier dialogs; existing Returns badge pattern; bilingual ledger invariant labels.

- [ ] Apply UI/UX and accessibility/layout/typography/color/writing/polish skills to each screen using existing components/tokens. No new design dependency or phone treasury screen.
- [ ] Implement Funds box list/statement/print, My cash, pending receiver handovers, daily close, admin opening/adjustment/shortage settlement and cash-flow treasury view.
- [ ] Every screen has loading, empty, error and no-access states. Display expected/counted/difference, currency, pending reservation and not-counted flags clearly; admins choose boxes only where authorized.
- [ ] Test keyboard/dialog focus, English/Arabic/RTL, staff/admin controls and narrow layouts. Capture made-up-data screenshots: box list, My cash pending handover, shortage close and printed voucher. Verify and commit.

## Commit 10 — Final gate and review handoff

Files: package test:ci flags for treasury DB opt-in, `docs/reviews/phase3a/` evidence/report, plan progress.

- [ ] Plain `npm test` with database URLs/RUN_* absent, no failures. Run serially with other expensive gates idle.
- [ ] Full CI only in new `hc-phase3a-ci`, PostgreSQL 16 on loopback 55432 or 55433, tmpfs only, random memory-only credentials. Stop if the name exists; use existing image only. Validate both exact CI database URLs and follow workflow setup order.
- [ ] `npm run test:ci` must pass with zero skips. Remove only the randomly labelled owned container in finally and confirm absent, including failure paths. Investigate suspected older failures on `80520794` before claiming baseline.
- [ ] Phone tests and frontend/backend/relay/phone typechecks. Local structural `graphify update .`. Commit the final handoff and confirm a clean worktree.
- [ ] Report ten commits, migrations/files, complete money-writer/voucher/test mapping, exact totals, four screenshots, skills/download sources, unsettled decisions and no live DB/push/merge/release/phone update.
