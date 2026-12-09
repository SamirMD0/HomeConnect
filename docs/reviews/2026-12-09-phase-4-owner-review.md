# Phase 4 owner review — approved decisions

REVIEW OF STEP 1 (posting map 113a4fcd). Approved with the decisions below. Proceed to Step 2 and continue through Step 11, stopping only for a real blocker. Everything not mentioned here is approved as written in the map.

=== A. ACCOUNT CODES (source gap resolved) ===
Source stays pinned: Odoo Community 18.0 l10n_lb_account @ 4bbcc57986a5948c846ed284020720fcf4c66c12 (account CSV, group CSV, template_lb.py). Rule for gaps:
- Where the source has only a GROUP, the shop adds its OWN sub-account under that group. This is the same mechanism the source uses itself: template_lb.py sets bank prefix 5121, cash prefix 5300, transfer prefix 5400 and code_digits 6, and Odoo generates the leaves.
- Every such row is stored with origin = SHOP_SUBACCOUNT and its parent group code. It is shown as "shop sub-account / حساب فرعي للمحل" and is never presented as an official code.
- Verified source rows are stored with origin = SOURCE.
- Assert in a test that no shop code collides with a source code.

Use exactly:
| Key | Code | Origin | Shop label EN / AR |
| CASH_ON_HAND (USD) | 530010 | shop, group 5300 | Cash – USD / النقد – دولار |
| CASH_ON_HAND (LBP) | 530011 | shop, group 5300 | Cash – LBP / النقد – ليرة |
| BANK (USD) | 512110 | shop, group 5121 | Bank – USD / البنك – دولار |
| BANK (LBP) | 512111 | shop, group 5121 | Bank – LBP / البنك – ليرة |
| CHEQUES_TO_COLLECT (USD) | 540010 | shop, group 5400 | Cheques to collect – USD / شيكات برسم التحصيل – دولار |
| CHEQUES_TO_COLLECT (LBP) | 540011 | shop, group 5400 | Cheques to collect – LBP / شيكات برسم التحصيل – ليرة |
| CHEQUES_IN_CLEARING | 540003 | source "Outstanding Receipts" | approved |
| STORE_CREDIT_LIABILITY | 419110 | shop, group 4191 | Store credit from returns / رصيد مرتجعات للعملاء |
| CUSTOMER_ADVANCES | 419101 | source | nature LIABILITY (do not copy Odoo's receivable type) |
| OWNER_CAPITAL | 101301 | source | label "Owner capital / رأس مال المالك" |
| OWNER_CURRENT | 451521 | source "Partners balance Cr." | label "Owner current account / الحساب الجاري للمالك"; may carry a debit or credit balance |
| RETAINED_RESULTS | 101401 | source | approved |
| INVENTORY (shelves, unassigned, in transit) | 370001 | source | ONE account; location dimension SHELF/UNASSIGNED/IN_TRANSIT |
| GOODS_RECEIVED_UNBILLED | 370002 | source | approved |
| COGS | 611701 | source | approved |
| OTHER_EXPENSES (default category) | 626991 | source "Miscellaneous" | use this, not 626990 |
| BANK_FEES | 673900 | source | approved |
| BAD_DEBT / STAFF_SHORTAGE write-off | 661200 | source | approved |
| STOCK_LOSS and CASH_SHORTAGE (count deficit, damage, transfer loss, box decrease) | 688000 | source "Losses exceptional events" | |
| STOCK_GAIN and CASH_OVERAGE (count surplus, box increase, daily-close excess) | 788100 | source "Exceptional revenues on business operation" | |
| FX_LOSS / FX_GAIN | 675100 / 775100 | source | also used for conversion ROUNDING (≤ 0.05 USD per entry, line description "rounding / تقريب") |
| SALES_REVENUE / SERVICE_REVENUE | 701000 / 713000 | source | |
| STAFF_RECEIVABLE | 428001 | source | |
| SUPPLIER_PAYABLE | 401101 | source | |
| CUSTOMER_RECEIVABLE | 411111 | source | |
Dropped keys: INTERNAL_TRANSFERS_IN_TRANSIT (see R1), PURCHASE_VARIANCE, IMPORT_BALANCE_CLEARING, UNBILLED_PURCHASES (= GRNI 370002). Do not seed 370003 or 473001.

=== B. DECISIONS ON R1–R16 ===
R1 Pending handovers: NO journal at proposal. At confirmation, post Dr receiver box / Cr sender box, dated with the confirmation business date. A rejection posts nothing. The raw cash = treasury box equality then holds with no bridge.
R2 Approved as proposed (collect → clearing at deposit; per wallet, collect + clearing = wallet native balance until it clears).
R3 Approved: no journal at issue; payable relief at CLEAR. The supplier reconciliation shows the "issued, not yet cleared" bridge per supplier and currency. Relieve the payable at the payment's saved book rate, credit the bank at the clearing rate, and post the difference to FX.
R4 Revenue has ONE owner, the sale. Recognize at the sale's confirmation (leaving DRAFT): Cr 701000 for the full sale total (delivery fee, if saved separately, Cr 713000); Dr CUSTOMER_ADVANCES for money received while it was a draft; Dr CUSTOMER_RECEIVABLE for the remainder (debt or plan); Dr cash for the counter payment taken at confirmation. A debt or plan linked to a sale NEVER recognizes revenue itself. COGS at fulfillment with the saved cost. Cancellation reverses on the cancellation date.
R5 Approved as proposed.
R6 Store credit uses its own account, 419110. No new store-credit feature.
R7 Approved (receipt Dr inventory / Cr GRNI; invoice Dr GRNI / Cr payable; same-command purchase may net; non-reclaimable VAT goes into cost once). An invoice-vs-receipt difference > 0.05: if the existing code writes an inventory cost adjustment, post it as I26; otherwise post it to COGS 611701, described "purchase price difference / فرق سعر شراء". MANUAL non-stock invoice lines go to the mapped expense account (default 626991).
R8 Approved. A transfer carries value at the average cost at send time (accounting snapshot only; average cost unchanged). Branch figures are historical; say so on the report.
R9 Add accountingSettings.homeBranchId (admin picks; default the branch named Main, else the oldest active branch). Unassigned stock lines use it with location UNASSIGNED.
R10 Approved: release the advance at its original carrying value; the difference goes to FX gain or loss as its own line.
R11 Approved: recognition date = createdAt converted to a Beirut business date. Save a recognitionDate on new debts and plans from now on.
R12 Customer imports after the start date are opening corrections: the counter-account is OWNER_CAPITAL 101301, kind OPENING_CORRECTION, never cash or revenue. Branch transfer, merge and KEEP_ONLY append reclassification entries on the change date; never rewrite old lines.
R13 Entry date = the source date if its month is OPEN; otherwise the first day of the EARLIEST OPEN month AFTER the source date. Re-check under lock. Periods are created OPEN on demand; never post into a closed month or before the start date.
R14 Approved: per-product cumulative cent posting (cents posted = round(cumulative exact value) − cents already posted). The inventory reconciliation must match the rounded six-decimal total exactly.
R15 Approved: durable accounting event capture (event key, revision, immutable snapshot) for every relevant write, starting the moment this code is installed, including while accounting is OFF.
R16 Line shape: side DEBIT/CREDIT, amountUsd ≥ 0, nativeAmount > 0. A cash or bank line may have amountUsd = 0.00 with a non-zero native amount. Every entry balances in USD.

=== C. OPENING BALANCES: SIMPLER METHOD (replaces the history reconstruction in section 10) ===
- startDate is an accounting setting: the first day of a month, default 2027-01-01.
- startDate may not be earlier than the date event capture (R15) went live on this database; store captureLiveAt at migration time.
- Opening preview = CURRENT system balances (cash per box, cheques, inventory, receivables, advances, store credit, payables per supplier and currency, staff receivables, GRNI) MINUS the captured effects of every event dated on or after startDate. Show both columns plus the rolled-back result.
- If the requested startDate is before captureLiveAt, refuse with a bilingual message suggesting the first day of the next month.
- Owner capital is the plug, shown prominently. Any balance whose roll-back is not covered by captured events blocks posting and is listed.
- After the opening is posted, catch-up posts the captured events dated ≥ startDate.

=== D. OTHER CONFIRMATIONS ===
- Keep accounting out of ALL sync payloads for every role, including admin phones, as you proposed. Do not touch the relay capability list.
- Automatic posting runs on any user's authorized business action; only accounting screens, routes and manual posting are admin-only. Agreed.
- Manual debts with no sale: Dr 411111 / Cr 701000 by default; the admin can reclassify the revenue side with a manual entry.
- The journal sequence is shop-wide per year: JV-YYYY-000001.
- Seed file header: source repo/module/version/commit/blob URLs, retrieval date, LGPL-3 attribution, and the shop-sub-account rule. Do not commit the downloaded CSV.

Continue with Steps 2–11 as written. Targeted tests at each checkpoint; the full gate only at Step 11. Report at the end (or at a real blocker) with exact totals.