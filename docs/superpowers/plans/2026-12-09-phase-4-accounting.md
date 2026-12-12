# Phase 4 Accounting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner has already authorized native execution through Step 11; proceed in this session without another approval gate or delegation.

**Goal:** Add an admin-only general ledger whose immutable USD journals reconcile to existing native-currency business records.

**Architecture:** Store verified source accounts and explicitly identified shop subaccounts. Capture durable immutable source snapshots inside business transactions, derive accounting effects from complete stored sources, and use the same posting service for synchronous writes and catch-up. Opening rolls current balances back by captured effects; all journal corrections append reversals.

**Tech Stack:** Existing TypeScript, Prisma 5/PostgreSQL 16, Express, React/Vite, Vitest and Aurora components.

**Spec:** `docs/reviews/2026-12-10-phase-4-posting-map.md`, superseded where specified by `docs/reviews/2026-12-09-phase-4-owner-review.md`.

## Global Constraints

- Work only on `feature/phase-4-accounting` in `D:\User\Documents\HomeConnect-phase4`, based on local `develop` at `cafe7250`; no push or merge.
- Additive migrations; no DROP; data UPDATE only backfills new NULL columns; separate earlier migrations for new enum values.
- USD reporting; preserve native amount/currency/rate; side DEBIT/CREDIT, amountUsd >= 0, nativeAmount > 0; native-positive zero-USD lines permitted.
- Opening date first day of month, default 2027-01-01, never before captureLiveAt; owner-capital plug visible; accounting OFF until opening commits.
- Every automatic write posts in its SERIALIZABLE business transaction; accounting failure rolls the action back. Capture also while OFF.
- No accounting data in any phone/relay payload, including admin; no relay capabilities or phone changes.
- Accounting access ADMIN only; existing authorized staff business writes still post automatically; no password re-entry.
- English + Arabic UI/messages; desktop Aurora light theme; logo blue, green for money received/done; printable reports.
- No shop PC/live database/Neon/Render; no CSV files, passwords or secrets saved/printed. Database checks only owned disposable Docker postgres:16 on 127.0.0.1:55432 with tmpfs and random in-memory password; remove afterward.
- One implementation commit for each Step 2–11; targeted checks at each checkpoint, full gate only Step 11 (owner's test scope overrides the skill's generic full-suite-at-each-change rule).

## Review Focus

- Capture and posting failures must roll back source, treasury, inventory and event writes together; cover a real DB rollback.
- Closed-month correction and retry must retain old journal lines, shift dates forward and append exactly one reversal/replacement; cover concurrent retry and period closure.
- One-LBP zero-cent receipts must retain native reconciliation; six-decimal inventory must use cumulative cent allocation; cover repeated fractions and partial returns.
- Existing deposits, issued cheques and pending handovers must not create duplicate revenue/cash/payable relief; cover all approved bridges with pending balances.
- Admin phones must receive no accounting metadata; non-admin routes must return 403; cover nested serialization and authenticated accountant/employee requests.

## Step 2 — schema and chart

**Files:** `backend/prisma/schema.prisma`; new migrations; `backend/src/features/accounting/chart-seed.ts`, source data and tests; accounting migration integration tests.

- [ ] Write and run failing chart/SQL constraint tests: exact origins/codes, source collision refusal, singleton settings, native-positive zero-cent line, immutable entries, captureLiveAt and 2027 periods.
- [ ] Add ledger accounts/rules/settings/periods/events/journals, durable source capture support and source recognition dates. Preserve source names and shop provenance; no VAT accounts, 370003 or 473001.
- [ ] Seed mapped leaves and required source groups using pinned data; default expense mappings only for new NULL ledgerAccountId.
- [ ] Validate Prisma, scanner and targeted tests against owned temporary DB; commit.

## Step 3 — engine

**Files:** `accounting/types.ts`, `money.ts`, `periods.ts`, `accounting.service.ts`, capture infrastructure and unit/DB tests.

**Interfaces:** `AccountingService.post(tx, sourceIdentity)` loads the immutable stored event. `captureAccountingEvent(tx, source)` stores snapshot/effects even while OFF. `postingDate(tx, businessDate)` locks/rechecks the period; JV sequence is shop-wide per year.

- [ ] Test first: balance/residue limit, zero-cent native line, OFF switch, idempotency/revisions/reversal, closed-month forward date, serializable rollback and cumulative product cents.
- [ ] Implement exact Decimal arithmetic, immutable posting and database constraints; capture coverage must distinguish monetary, no-effect and opening-absorbed sources.
- [ ] Run targeted unit and DB tests; commit.

## Step 4 — treasury

**Files:** `treasury/treasury-posting.ts`, `treasury-operations.ts`, `treasury-close.ts`, `treasury.service.ts`, expenses/exchanges/cheques/advances and accounting treasury adapters/tests.

- [ ] Test first: every T/Q monetary event, pending/rejected handover no journal, deposit collect-to-clearing bridge, written cheque issue no journal then saved-book relief at clearing, shortages/owner flows and FX.
- [ ] Capture complete stored events and invoke engine inside caller transaction; prevent receipt/voucher/fee double posting. Cover source changes while OFF.
- [ ] Run targeted treasury/accounting tests; commit.

## Step 5 — customers

**Files:** sales orders/fulfillments/returns; debt/plan/payment/prepaid services; import/merge/branch transfer services; accounting customer adapters/tests.

- [ ] Test first: sale is revenue owner on leaving DRAFT, independent debt/plan recognitionDate, draft payments held, prepaid deliver/revert, allocations/advance application/refund/void, return store credit and unrecovered refund shortage, imports against capital, immutable party/branch reclassification.
- [ ] Capture stored full source and corrections after aggregate completion; saved FX and historical carrying values only; no new store-credit feature.
- [ ] Run targeted source/accounting tests; commit.

## Step 6 — suppliers and inventory

**Files:** supplier purchase/transaction/receiving services/validators; stock and transfer services; accounting supplier/inventory adapters/tests; additive VAT/transfer snapshot migration if needed.

- [ ] Test first: receipt/GRNI/invoice ownership, manual expense and purchase-price difference, separate/merged non-reclaimable VAT included once in average cost, paid invoices/cheques, partial saved costs, count/damage/transfer loss, unassigned home branch, send-time value and cumulative cents.
- [ ] Add VAT entry option and accounting-only transfer/location snapshots without changing existing stock quantities or cost policies otherwise.
- [ ] Run targeted supplier/stock/accounting tests; commit.

## Step 7 — opening and catch-up

**Files:** `accounting/opening.ts`, `balances.ts`, `catch-up.ts`, routes and integration scenarios.

- [ ] Test first: current-minus-captured preview columns for every source; pre-capture date refusal; uncovered rollback blocks; prominent capital plug; post once/concurrent refusal; catch-up replay produces zero new entries; event-level completeness.
- [ ] Implement serializable preview validation/post and deterministic event dependency order, including opening corrections and zero-effect sources.
- [ ] Run targeted opening/catch-up tests; commit.

## Step 8 — periods and manual journals

**Files:** `accounting/periods.ts`, `manual.ts`, controller/routes/validators, authorization tests.

- [ ] Test first: employee/accountant 403 on every accounting route; close/reopen admin with reason/audit; no entry in closed/pre-start month; manual reason/balance/control-account refusal; no password requirement.
- [ ] Implement routes using current signed-in-admin authorization, period locks and logged events.
- [ ] Run targeted authorization/period/manual tests; commit.

## Step 9 — reports and reconciliation

**Files:** `accounting/reports.ts`, `reconciliation.ts`, report source links and scenario tests.

- [ ] Test first: journal/GL filters by branch/party/box/date; TB/P&L/BS and party statements; zero native/cent differences for every seeded event; supplier issued-cheque and wallet bridges; historical branch values and management P&L explanation; sample 200 entries against source snapshots.
- [ ] Implement read-only ledger reports and explicit control schedules; no VAT/AI/export additions.
- [ ] Run targeted reports/scenario tests; commit.

## Step 10 — Aurora screens

**Files:** `frontend/src/features/accounting/`, pages/router/navigation/translations using current project conventions; `shared/branch-stock-projection.ts`; sync serialization tests.

- [ ] Read current UI source and use UI/UX Pro Max + better-interface for every screen; test supported admin flow and nested data hiding before implementation.
- [ ] Build chart/rules/category mapping, opening preview/post, journal/detail, ledger/TB/P&L/BS, close/reopen, manual journal and reconciliation with English/Arabic copy and printing.
- [ ] Verify keyboard/focus/RTL/light-theme semantics and rendering, type checks and targeted tests; commit.

## Step 11 — final gate

- [ ] Run `graphify update .` with structural extraction only.
- [ ] Run `npm test` with DATABASE_URL absent, then `npm run test:ci` with all DB flags in owned temporary postgres:16 / tmpfs on 127.0.0.1:55432; database `homeconnect_ci_phase4_phase5_phase6`, relay `homeconnect_relay_ci`, random in-memory password, cleanup in finally.
- [ ] Run SQL safety/release checks, lint, frontend/backend type checks and build; resolve failures and rerun affected gates; zero failures/skips for enabled CI scenarios.
- [ ] Write `docs/reviews/2026-12-09-phase-4-implementation.md` with exact evidence/totals, approved decisions, each checkpoint commit and limitations; commit and verify clean worktree.

The owner's explicit approval authorizes proceeding without a plan approval pause. This plan records implementation order and checks; the approved review remains the authority on accounting policy.
