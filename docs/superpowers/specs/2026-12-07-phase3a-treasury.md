PHASE 3A: FUNDS BOX (TREASURY) — CASH BOXES, VOUCHERS, CUSTODY, HANDOVER, DAILY CLOSE (Home Connect ERP)

You are the builder. Claude reviews afterwards. Build only what is listed here.
Read the code first. If it conflicts with this brief on money, stock or access, stop and report.

SKILLS
- Use the skills you already have: planning, test-first for money code, debugging, verification before you report, and frontend/UI skills for every screen.
- You may download a missing skill only from OpenAI's official skills or another well-known publisher. Read SKILL.md and every script first, install it in your own Codex skills folder, never commit it, and never run a script you have not read.
- Keep the Home Connect look: logo blue, green means money in or done, light only. English and Arabic must line up correctly, including right-to-left text. Every screen needs loading, empty, error and no-access states. Add no new npm package.
- List skills used and download sources in the report.

SETUP
- Repo: D:\User\Documents\Home Connect. Base: local branch develop, commit 80520794 (Phase 2 complete, not pushed).
- New worktree outside the repo: D:\User\Documents\HomeConnect-phase3a, new branch feature/phase-3a-treasury. Give it its own node_modules; never junction or link the main one. Delete no worktree.
- Follow CLAUDE.md and run scoped `graphify query` before searching code.
- Background: docs\reviews\2026-12-01-erp-accounting-gap-assessment.md in the main checkout (uncommitted). Read sections 10, 11 and 12 (12.3 and 12.4 are built here).

HARD LIMITS
- Use only your own throwaway database homeconnect_test_phase3a on localhost or 127.0.0.1. Read the login from the main checkout's backend/.env in memory only, change only the database name, and never print, save or commit it. Never connect to homeconnect, any other homeconnect_test_* database, Neon, Render or the shop PC.
- Do not use ports 3001, 3002, 3003, 3006, 3007 or 3011.
- Any running backend needs its own APPDATA, automatic backups off and phone sync off.
- No push, merge, release or phone update. Commit no CSV, .env file or password.
- Never edit an existing migration. Never drop or replace a table, column, index, constraint or type. Do not change sql-safety-scanner.ts. Backfill only with UPDATE ... WHERE <new column> IS NULL. Add a test that scans every new migration and expects no violations. Name new migrations after 20261207090200.
- Never ask a signed-in admin for a password; use requireCurrentAdmin. Settings and label-secret prompts stay as they are. Staff still confirm returns with their own password.
- During the work, run only the tests for files you touch. Run the full gate at the end.

OWNER DECISIONS
- Books are in USD. Each branch has its own boxes. Every money movement is a numbered voucher.
- A posted voucher is never edited or deleted. Mistakes are fixed with a reversing voucher.
- Cash goes into the personal custody box (عهدة) of the person who receives it. It moves to the branch box only when they hand it over and the receiver confirms. Until then it still counts as held by that person.
- Staff refund cash only from cash they hold.

1. DATA
- CashBox: id, branchId, name, kind (CUSTODY, BRANCH_CASH, BANK), currency (USD or LBP), ownerUserId (custody only, required for it), isActive, openedAt, openedById, balance (Decimal 18,2 for USD, whole numbers for LBP; enforce with CHECK).
- Uniqueness: one CUSTODY box per user + branch + currency.
- No negative balance once openedAt is set, except a BANK box an admin marks allowNegative.
- Before opening, a box may go negative and screens show it as "not counted yet".
- TreasuryVoucher:
  - number, unique per branch and year: RV- receipt, PV- payment, TV- transfer, AV- adjustment/opening, XV- reversal, numbered gapless inside the transaction.
  - type: RECEIPT, PAYMENT, TRANSFER, OPENING, ADJUSTMENT or REVERSAL.
  - status: POSTED, PENDING (transfer awaiting confirmation), REJECTED or REVERSED.
  - branchId, business date, amount (positive), currency, exchangeRate, baseUsd.
  - fromBoxId and/or toBoxId.
  - sourceType + sourceId (the payment, refund, supplier transaction, return reversal and so on) with a unique key per source and direction, so one source can never create two vouchers.
  - reversesVoucherId, reason, createdById, confirmedById/confirmedAt, rejectedById/rejectedAt/rejectReason.
- TreasuryEntry: voucherId, boxId, signed amount. A box balance = sum of its entries. Update balance and entries in the same Serializable transaction, with compare-and-set on the box row.
- StaffShortage: userId, branchId, currency, amount, source (daily close, unrecovered refund), reason, settledAt, settledVoucherId. It records money a person owes the shop. Admins can settle it with a receipt voucher.
- Migration: for every branch create BRANCH_CASH USD "Cash USD", BRANCH_CASH LBP "Cash LBP" and BANK USD "Bank USD", unopened. Create no vouchers for old history. Custody boxes are created on first use.

2. WHERE MONEY GOES (one central TreasuryService used by every money writer, in the same transaction as the business document)
Money in:
- Customer payments (debt, installment, counter receipt at sale, prepaid deposit), cash: RECEIPT into the receiving user's CUSTODY box in the payment currency.
- CARD or BANK_TRANSFER: into the branch's active BANK box of that currency. If none exists, refuse with a clear message telling an admin to create one.
- OTHER: admins must choose a box; staff go to custody.
- Phone and cloud actions use the acting user, exactly as the PC worker signs them today.
- Return reversal where refunded cash was recovered: RECEIPT into the custody of the admin who records it.
Money out:
- Cash refund on a return: PAYMENT from the processing user's CUSTODY box in that currency. If it holds less than the refund, refuse: "You do not hold enough cash for this refund. Ask an admin to pay it from the branch box." Admins may choose a branch box instead.
- Supplier payment: CASH_USD or CASH_LBP from the payer's custody, or a box an admin chooses. BANK_TRANSFER from the branch BANK box of that currency. CHEQUE: from the branch BANK box for now (cheques come in Phase 3B).
Corrections:
- Voiding a customer payment: REVERSAL of its voucher out of the same box. If that box cannot cover it, an admin must choose another box; staff are refused.
- Payment correction or reissue: reverse the old voucher and post a new one.
- Supplier transaction edit of amount, currency or method: reverse and post again. Remove: reverse. Restore: post again.
- Reallocating a payment between debts moves no money, so no voucher.
- Return reversal with unrecovered cash: no voucher; create a StaffShortage for the user who paid the refund, with the admin's note.
Excluded:
- Customer import and opening-balance rows (historical) create no vouchers. Mark them so checks ignore them.
Every voucher stores its source. Check every place that creates or changes money (debts.service, installment-plans.service, payments.repository and payments.service, counter-payment, prepaid, sales-returns, return reversals, supplier-transactions, supplier-purchases, sync worker actions), and list each in the report with its test.

3. OPENING AND ADJUSTMENTS (admin only)
- Open a box: enter counted cash, as an OPENING voucher. Allowed once, and sets openedAt. If the box already has vouchers, the opening amount is what makes the counted balance correct; show the expected and counted figures before saving.
- Adjustment: admin only, with a reason, posted to a chosen box. Used rarely; listed separately in reports.

4. HANDOVER
- A custody owner creates a TRANSFER from their custody box to a BRANCH_CASH box of the same branch and currency, in PENDING status.
- Pending money is not spendable by the sender and does not count in the receiving box yet.
- Receivers: admins, plus users an admin names as keepers of that box. Keepers need access to the branch. A receiver confirms (POSTED: money moves) or rejects with a reason (money stays with the sender).
- Transfers between two branch boxes or to a bank box (a deposit) are admin only and post at once. Same currency only; currency exchange is Phase 3B.
- Sending or confirming twice must have no extra effect.

5. DAILY CLOSE
- A close covers one box and one business date. The expected balance = opening of the day + entries of the day. The closer enters the counted amount, and the difference is shown.
- Custody boxes: the owner or an admin closes. Branch boxes: keepers or admins.
- A difference needs a reason. A shortage creates an ADJUSTMENT voucher bringing the box to the counted amount, plus a StaffShortage for the custody owner (or for the closer on a branch box). An overage creates an ADJUSTMENT receipt. Both are listed in reports.
- After a box/date is closed, no voucher may be dated on or before that date for that box. Later corrections post on the current date.
- Unclosed past days show as an admin alert, but nothing is blocked.

6. ACCESS
- Staff see their own custody boxes and the branch boxes they keep. Admins see all boxes in scope. Use branch scope as today; "All branches" is read-only for writes.
- Staff never see other people's custody or shortages.
- Accountant has employee rights here.

7. SCREENS (desktop)
- "Funds box / الصندوق" in the menu.
- Box list with balances by branch and currency, flags for "not counted yet" and pending handovers.
- Box statement: voucher list with running balance, date filters and a printable voucher.
- My cash (staff): what I hold, Hand over, and Close my day.
- Pending handovers for receivers, with confirm and reject.
- Daily close screen.
- Open box and Adjustment dialogs (admin).
- Staff shortages list (admin) with settle.
- Payment, refund and supplier-payment dialogs show which box the money goes to or comes from, and let admins choose where allowed.
- A badge on Funds box for pending handovers (receivers) and unclosed days (admins), reusing the Returns badge pattern.
- Phone: no new screens. Phone payments must create vouchers through the PC exactly as above.

8. REPORTS AND CHECKS
- Reports:
  - Box balances by branch and currency, with USD totals at today's rate clearly labelled.
  - Treasury movements by type for a period.
  - The existing cash-flow report gains a treasury view that reconciles payments, refunds and supplier payments to vouchers.
  - Staff shortages.
  - Daily close history.
- Extend ledger-invariants and its screen:
  a) box balance = sum of its entries;
  b) every voucher's entries balance (a transfer has -amount and +amount; a receipt or payment has one entry);
  c) every non-voided customer payment created after the migration has exactly one live voucher, and every voided one has its reversal (imports excluded);
  d) every cash refund after the migration has a voucher;
  e) every active supplier payment after the migration has a live voucher, and every removed one is reversed;
  f) no opened non-bank box is negative;
  g) pending handovers are listed with their age;
  h) open staff shortages are listed.

OUT OF SCOPE
Expenses, cheques and their clearing, currency exchange between boxes, customer advances, FX gain or loss, general ledger, VAT, phone treasury screens, bank reconciliation imports.

ACCEPTANCE CHECKS (database tests)
- An employee takes $100 cash on a debt: their USD custody gets RV +100. They hand over $100: PENDING. The branch box is unchanged and their spendable cash is 0. The keeper confirms: custody 0, branch +100. Reject restores spendable cash.
- An LBP payment goes to the LBP custody box; a card payment goes to the bank box; with no bank box it is refused.
- A cash refund larger than custody is refused for staff; an admin paying from the branch box works.
- Void a payment after handover: reversal from the branch box with an admin's choice; staff refused.
- Supplier payment edit, remove and restore produce the right reversals and new vouchers. Two concurrent edits: one wins.
- A return reversal with unrecovered cash creates a StaffShortage; with recovered cash, a receipt.
- Opening a box sets openedAt and an opened box cannot go negative.
- Daily close: shortage, overage and exact. A closed date blocks a backdated voucher.
- A phone (cloud) payment replayed twice creates one voucher.
- Two sales with counter cash at the same moment by the same user: both vouchers posted, balance correct.
- Old payments get no vouchers; imports are ignored by the checks.
- Staff cannot see another person's custody or shortages by guessing IDs; accountant and demoted admin are covered.
- Every check passes on good data and catches planted bad data.

WORK ORDER (one commit each, worktree always buildable)
1) schema + migration + scanner test
2) TreasuryService (vouchers, entries, numbering, balances)
3) money in: customer payments, counter cash, prepaid, phone actions
4) money out and corrections: refunds, voids, reissue, supplier payments, return reversals, shortages
5) opening, adjustments, handover
6) daily close
7) access and reads
8) reports and checks
9) screens
10) final gate

FINAL GATE
- Plain `npm test` without DATABASE_URL: no failures.
- `npm run test:ci` in a temporary Docker container hc-phase3a-ci (postgres:16, stop if the name exists, 127.0.0.1:55432 or 55433, tmpfs only, random in-memory password, databases homeconnect_ci_phase4_phase5_phase6 and homeconnect_relay_ci inside it, CI setup order from .github/workflows/ci.yml): no failures and no skipped tests. Touch no other container, image or volume. Remove only that container afterwards and confirm.
- For a failure that looks older, check it on 80520794 before saying so.
- Phone tests and all four type checks. `graphify update .`. Worktree clean.

FINAL REPORT
- Commits, migration names, files by area.
- A table of every money writer, the voucher it creates, and the test that covers it.
- Exact totals for npm test, test:ci and phone tests.
- Screenshots of: box list, My cash with a pending handover, the daily close with a shortage, and a printed voucher, using made-up data.
- Skills used and download sources. Anything this brief did not settle.
- Confirm: no live database, push, merge, release or phone update.

END OF BRIEF. If you cannot see this line, the message was cut off: stop and ask for the rest.
## Owner clarification — 2026-12-07

Employees and accountants may RECORD customer debt and installment payments on desktop and phone (LAN and cloud). Cash belongs to the recording user's custody box until confirmed handover. Voids, corrections, reissues and reallocations stay admin-only.

Only the two record-payment routes gain ACCOUNTANT/EMPLOYEE access; every other route stays unchanged. Retain branch scope and recordScopeGuard, with guessed cross-branch ID tests. Staff payment dates must equal today's business date; reject any other date. Admins retain date choice. Preserve overpayment/cancelled-debt/idempotency/fingerprint/FX/status rules.

Test employee cloud replay through the actual worker: one payment and one voucher, into their custody. Change only phone record-payment visibility where needed; keep correction controls hidden. Desktop customer/debt/plan screens expose recording to staff. Staff may print their own recorded payment receipts.

Acceptance adds each staff role recording each payment kind; custody increases; staff correction attempts refused; staff backdates refused/admin backdates accepted; immediate demotion enforcement. Continue without stopping except for hard limits or another money, stock or access conflict.

## Owner clarification — zero opening

Allow a zero-amount OPENING voucher only; keep all other voucher amounts positive.

## Owner clarification — historical corrections

Keep pre-treasury historical payments/supplier payments and their replacement records excluded through void, correction, reissue and restore. Record any actual cash correction separately through an explicit admin adjustment.

## Owner clarification — customer cheques

Customer CHECK payments go to the branch BANK box in that currency, like supplier cheques. The desktop already offers CHECK; the backend enum needs an additive value to accept it. Cheque clearing remains out of scope.
