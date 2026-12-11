import type { Prisma } from '@prisma/client';
import { accountingError, AccountingDecimal as D } from './money';
import type { ResolvedJournalLine, StoredAccountingSnapshot } from './types';

type Tx = Prisma.TransactionClient;
type Dec = InstanceType<typeof D>;

/**
 * Control accounts that have an operational counterpart. Opening balances and the
 * reconciliation report compare these by a normalized key; every other account
 * (P&L, equity, FX) has no operational balance and is never part of the opening
 * except as the owner-capital plug.
 */
export type ControlFamily = 'BOX' | 'CUSTOMER' | 'SUPPLIER' | 'STAFF' | 'INVENTORY' | 'GRNI';
export const controlFamilies: Readonly<Record<string, ControlFamily>> = {
  '530010': 'BOX', '530011': 'BOX', '512110': 'BOX', '512111': 'BOX', '540010': 'BOX', '540011': 'BOX', '540003': 'BOX',
  '411111': 'CUSTOMER', '419101': 'CUSTOMER', '419110': 'CUSTOMER',
  '401101': 'SUPPLIER', '428001': 'STAFF', '370001': 'INVENTORY', '370002': 'GRNI',
};
const keyAccount: Readonly<Record<string, string>> = {
  CASH_ON_HAND_USD: '530010', CASH_ON_HAND_LBP: '530011', BANK_USD: '512110', BANK_LBP: '512111',
  CHEQUES_TO_COLLECT_USD: '540010', CHEQUES_TO_COLLECT_LBP: '540011', CHEQUES_IN_CLEARING: '540003',
  CUSTOMER_RECEIVABLE: '411111', CUSTOMER_ADVANCES: '419101', STORE_CREDIT_LIABILITY: '419110',
  SUPPLIER_PAYABLE: '401101', STAFF_RECEIVABLE: '428001', INVENTORY: '370001', GOODS_RECEIVED_UNBILLED: '370002',
};

/** A signed (debit-positive) balance on one normalized control key. */
export interface BalanceRow {
  code: string; branchId: string; currency: 'USD' | 'LBP';
  customerId?: string | null; supplierId?: string | null; staffUserId?: string | null; cashBoxId?: string | null;
  productId?: string | null; location?: 'SHELF' | 'UNASSIGNED' | 'IN_TRANSIT' | null;
  native: Dec; usd: Dec;
}
export type BalanceKey = Omit<BalanceRow, 'native' | 'usd'>;

/** Keeps only the dimensions that identify a control balance for its family. */
export function normalizeKey(input: BalanceKey, homeBranchId: string): BalanceKey | null {
  const family = controlFamilies[input.code];
  if (!family) return null;
  const base = { code: input.code, branchId: input.branchId, currency: input.currency };
  switch (family) {
    case 'BOX': return { ...base, cashBoxId: input.cashBoxId ?? null };
    case 'CUSTOMER': return { ...base, customerId: input.customerId ?? null };
    case 'SUPPLIER': return { ...base, supplierId: input.supplierId ?? null };
    case 'STAFF': return { ...base, staffUserId: input.staffUserId ?? null };
    // Global cent-allocation lines carry no product; they are one home-branch pool.
    case 'INVENTORY': return input.productId
      ? { ...base, currency: 'USD', productId: input.productId, location: input.location ?? 'SHELF' }
      : { code: input.code, branchId: homeBranchId, currency: 'USD', productId: null, location: 'SHELF' };
    // GRNI is a USD-valued control: invoice lines may carry LBP natively.
    case 'GRNI': return { ...base, currency: 'USD' };
  }
}
export function keyString(key: BalanceKey): string {
  return [key.code, key.branchId, key.currency, key.customerId ?? '', key.supplierId ?? '', key.staffUserId ?? '', key.cashBoxId ?? '', key.productId ?? '', key.location ?? ''].join('|');
}
export class BalanceMap {
  readonly rows = new Map<string, BalanceRow>();
  constructor(readonly homeBranchId: string) {}
  add(key: BalanceKey, native: Dec | string, usd: Dec | string, sign = 1) {
    const normalized = normalizeKey(key, this.homeBranchId);
    if (!normalized) return;
    const id = keyString(normalized);
    const row = this.rows.get(id) ?? { ...normalized, native: new D(0), usd: new D(0) };
    // USD-valued families keep native equal to USD.
    const usdOnly = ['INVENTORY', 'GRNI'].includes(controlFamilies[normalized.code]);
    row.native = row.native.plus(new D((usdOnly ? usd : native).toString()).mul(sign));
    row.usd = row.usd.plus(new D(usd.toString()).mul(sign));
    this.rows.set(id, row);
  }
  get(id: string) { return this.rows.get(id); }
  values() { return [...this.rows.values()]; }
}

async function accountCodes(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx.ledgerAccount.findMany({ where: { code: { in: Object.keys(controlFamilies) } }, select: { id: true, code: true } });
  return new Map(rows.map(row => [row.id, row.code]));
}
export async function homeBranch(tx: Tx): Promise<string> {
  const settings = await tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (!settings.homeBranchId) throw accountingError('Choose the home branch in accounting settings', 'اختر الفرع الرئيسي في إعدادات المحاسبة');
  return settings.homeBranchId;
}
function lineKey(line: ResolvedJournalLine | { [key: string]: unknown }, code: string): BalanceKey {
  const value = line as Record<string, string | null | undefined>;
  return { code, branchId: value.branchId!, currency: (value.currency as 'USD' | 'LBP') ?? 'USD', customerId: value.customerId, supplierId: value.supplierId,
    staffUserId: value.staffUserId, cashBoxId: value.cashBoxId, productId: value.productId, location: value.location as BalanceKey['location'] };
}

/** Σ(position after − position before) of captured events on control accounts. */
export async function capturedEffects(tx: Tx, where: Prisma.AccountingEventWhereInput, home: string): Promise<BalanceMap> {
  const codes = await accountCodes(tx);
  const result = new BalanceMap(home);
  const events = await tx.accountingEvent.findMany({ where, select: { snapshot: true } });
  for (const event of events) {
    const snapshot = event.snapshot as unknown as StoredAccountingSnapshot;
    for (const [lines, sign] of [[snapshot.lines ?? [], 1], [snapshot.beforeLines ?? [], -1]] as const) {
      for (const line of lines) {
        const code = codes.get(line.accountId) ?? (line.accountKey ? keyAccount[line.accountKey] : undefined);
        if (!code) continue;
        const direction = line.side === 'DEBIT' ? sign : -sign;
        result.add(lineKey(line, code), line.nativeAmount, line.amountUsd, direction);
      }
    }
  }
  return result;
}

/** Posted ledger balances on control accounts, optionally up to an entry date. */
export async function ledgerBalances(tx: Tx, home: string, through?: Date): Promise<BalanceMap> {
  const codes = await accountCodes(tx);
  const result = new BalanceMap(home);
  const lines = await tx.journalLine.findMany({
    where: { accountId: { in: [...codes.keys()] }, ...(through ? { entry: { entryDate: { lte: through } } } : {}) },
    select: { accountId: true, branchId: true, currency: true, side: true, nativeAmount: true, amountUsd: true, customerId: true, supplierId: true, staffUserId: true, cashBoxId: true, productId: true, location: true },
  });
  for (const line of lines) result.add(lineKey(line, codes.get(line.accountId)!), line.nativeAmount.toString(), line.amountUsd.toString(), line.side === 'DEBIT' ? 1 : -1);
  return result;
}

type Row = Record<string, string | null>;
const dec = (value: string | null | undefined) => new D(value ?? '0');

/**
 * Current operational balances expressed the way the ledger books them (R2/R3
 * bridges applied): debit-positive native amounts. USD is filled by the caller
 * for native-currency families; inventory and GRNI are USD values already.
 */
export async function operationalBalances(tx: Tx, home: string): Promise<BalanceMap> {
  const result = new BalanceMap(home);
  // Cash, bank and cheque wallets. A wallet's balance holds both cheques still
  // to collect and deposited cheques waiting to clear (R2).
  const boxes = await tx.$queryRaw<Row[]>`
    SELECT b.id, b."branchId", b.kind::text AS kind, b.currency::text AS currency, b.balance::text AS balance,
      COALESCE((SELECT sum(c.amount) FROM cheques c WHERE c."walletBoxId"=b.id AND c.direction::text='IN' AND c.status::text='DEPOSITED'),0)::text AS clearing
    FROM cash_boxes b`;
  for (const box of boxes) {
    const cur = box.currency as 'USD' | 'LBP', key = { branchId: box.branchId!, currency: cur, cashBoxId: box.id };
    if (box.kind === 'CHEQUE_WALLET') {
      result.add({ ...key, code: '540003' }, dec(box.clearing), '0');
      result.add({ ...key, code: cur === 'USD' ? '540010' : '540011' }, dec(box.balance).minus(dec(box.clearing)), '0');
    } else {
      result.add({ ...key, code: box.kind === 'BANK' ? (cur === 'USD' ? '512110' : '512111') : (cur === 'USD' ? '530010' : '530011') }, dec(box.balance), '0');
    }
  }
  // Receivables: what remains on active obligations. Pending prepaid prices are
  // not receivables until delivery; sale-linked debts hold a sale's remainder.
  const receivables = await tx.$queryRaw<Row[]>`
    WITH settled AS (
      SELECT a."debtId", a."installmentId", a.amount FROM payment_allocations a JOIN payments p ON p.id=a."paymentId" WHERE a."voidedAt" IS NULL AND p."voidedAt" IS NULL
      UNION ALL SELECT r."debtId", r."installmentId", r.amount FROM sales_return_receivable_allocations r
      UNION ALL SELECT x."debtId", x."installmentId", x.amount FROM customer_advance_applications x WHERE x."voidedAt" IS NULL
      UNION ALL SELECT k."debtId", k."installmentId", k.amount FROM customer_credit_applications k JOIN customer_credits c ON c.id=k."customerCreditId" WHERE c."cancelledAt" IS NULL)
    SELECT d."customerId", d."branchId", d.currency::text AS currency,
      (d."originalAmount"-COALESCE((SELECT sum(s.amount) FROM settled s WHERE s."debtId"=d.id),0))::text AS amount
    FROM debts d
    WHERE d."cancelledAt" IS NULL AND d.status::text<>'CANCELLED'
      AND (d.kind::text<>'PREPAID_PURCHASE' OR EXISTS(SELECT 1 FROM prepaid_purchases pp WHERE pp."debtId"=d.id AND pp.status::text='DELIVERED'))
    UNION ALL
    SELECT p."customerId", p."branchId", p.currency::text,
      (p."totalAmount"-COALESCE((SELECT sum(s.amount) FROM settled s JOIN installments i ON i.id=s."installmentId" WHERE i."installmentPlanId"=p.id),0))::text
    FROM installment_plans p WHERE p."cancelledAt" IS NULL AND p.status::text<>'CANCELLED'`;
  for (const row of receivables) result.add({ code: '411111', branchId: row.branchId!, currency: row.currency as 'USD' | 'LBP', customerId: row.customerId }, dec(row.amount), '0');
  // Customer money held before it is earned: advances, draft-sale receipts and
  // deposits on prepaid goods not yet delivered (all liabilities, credit sign).
  const held = await tx.$queryRaw<Row[]>`
    SELECT a."customerId", a."branchId", a.currency::text AS currency,
      (a."amountReceived"-COALESCE((SELECT sum(x."advanceAmount") FROM customer_advance_applications x WHERE x."advanceId"=a.id AND x."voidedAt" IS NULL),0)
        -COALESCE((SELECT sum(r.amount) FROM customer_advance_refunds r WHERE r."advanceId"=a.id),0))::text AS amount
    FROM customer_advances a LEFT JOIN payments p ON p.id=a."paymentId" WHERE p."voidedAt" IS NULL
    UNION ALL
    SELECT p."customerId", p."branchId", p.currency::text, p."totalAmount"::text
    FROM payments p JOIN sales_orders s ON s.id=p."salesOrderId" WHERE p."voidedAt" IS NULL AND s."fulfillmentStatus"::text='DRAFT'
    UNION ALL
    SELECT p."customerId", p."branchId", p.currency::text, a."paymentAmount"::text
    FROM payment_allocations a JOIN payments p ON p.id=a."paymentId" JOIN debts d ON d.id=a."debtId"
    WHERE a."voidedAt" IS NULL AND p."voidedAt" IS NULL AND d.kind::text='PREPAID_PURCHASE'
      AND NOT EXISTS(SELECT 1 FROM prepaid_purchases pp WHERE pp."debtId"=d.id AND pp.status::text='DELIVERED')`;
  for (const row of held) result.add({ code: '419101', branchId: row.branchId!, currency: row.currency as 'USD' | 'LBP', customerId: row.customerId }, dec(row.amount), '0', -1);
  const credits = await tx.$queryRaw<Row[]>`
    SELECT c."customerId", c."branchId", c.currency::text AS currency,
      (c."issuedAmount"-COALESCE((SELECT sum(k.amount) FROM customer_credit_applications k WHERE k."customerCreditId"=c.id),0))::text AS amount
    FROM customer_credits c WHERE c."cancelledAt" IS NULL`;
  for (const row of credits) result.add({ code: '419110', branchId: row.branchId!, currency: row.currency as 'USD' | 'LBP', customerId: row.customerId }, dec(row.amount), '0', -1);
  // Payables: the operational supplier balance plus payments made by issued
  // cheques that have not cleared; the ledger relieves those only at clearing (R3).
  const payables = await tx.$queryRaw<Row[]>`
    SELECT s."supplierId", s."branchId", s.currency::text AS currency,
      sum(CASE WHEN s.direction::text='INCREASE_OWED' THEN s.amount ELSE -s.amount END)::text AS amount
    FROM supplier_transactions s WHERE s.status::text='ACTIVE' GROUP BY 1,2,3
    UNION ALL
    SELECT s."supplierId", s."branchId", s.currency::text, sum(s.amount)::text
    FROM cheques c JOIN supplier_transactions s ON s.id=c."supplierTransactionId"
    WHERE c.direction::text='OUT' AND c.status::text='ISSUED' AND s.status::text='ACTIVE' GROUP BY 1,2,3`;
  for (const row of payables) result.add({ code: '401101', branchId: row.branchId!, currency: row.currency as 'USD' | 'LBP', supplierId: row.supplierId }, dec(row.amount), '0', -1);
  const staff = await tx.$queryRaw<Row[]>`
    SELECT s."userId", s."branchId", s.currency::text AS currency, sum(s.amount)::text AS amount FROM staff_shortages s
    WHERE s."settledAt" IS NULL AND NOT EXISTS(SELECT 1 FROM staff_shortage_write_offs w WHERE w."shortageId"=s.id) GROUP BY 1,2,3`;
  for (const row of staff) result.add({ code: '428001', branchId: row.branchId!, currency: row.currency as 'USD' | 'LBP', staffUserId: row.userId }, dec(row.amount), '0');
  await inventoryBalances(tx, home, result);
  await grniBalances(tx, home, result);
  return result;
}

/**
 * Product value (six decimals) split into cents by location. Value in transit is
 * its saved send-time value (R8); the rest is spread over shelves and unassigned
 * stock by quantity. Each product's cents sum to its rounded value (R14) and one
 * home-branch line carries the global rounding difference.
 */
async function inventoryBalances(tx: Tx, home: string, result: BalanceMap) {
  const products = await tx.$queryRaw<Row[]>`
    SELECT id, "inventoryValueUsd"::text AS value, "unassignedQuantity"::text AS unassigned, COALESCE("averageCostUsd",0)::text AS average
    FROM products WHERE "inventoryValueUsd"<>0 OR "unassignedQuantity"<>0`;
  const shelves = await tx.$queryRaw<Row[]>`SELECT "productId","branchId",quantity::text AS quantity FROM product_branch_stock WHERE quantity>0 ORDER BY "productId","branchId"`;
  const transit = await tx.$queryRaw<Row[]>`
    SELECT l."productId", t."fromBranchId" AS "branchId", l.quantity::text AS quantity, m."accountingLocationCostUsd"::text AS value
    FROM stock_transfer_lines l JOIN stock_transfers t ON t.id=l."transferId" LEFT JOIN stock_movements m ON m.id=l."outMovementId"
    WHERE t.status::text='SENT' ORDER BY l."productId",t.id,l.id`;
  let global = new D(0), cents = new D(0);
  for (const product of products) {
    const value = dec(product.value);
    global = global.plus(value);
    const parts: Array<{ branchId: string; location: 'SHELF' | 'UNASSIGNED' | 'IN_TRANSIT'; exact: Dec }> = [];
    let moving = new D(0);
    for (const row of transit.filter(item => item.productId === product.id)) {
      const exact = row.value == null ? dec(product.average).mul(row.quantity!) : dec(row.value);
      moving = moving.plus(exact);
      parts.push({ branchId: row.branchId!, location: 'IN_TRANSIT', exact });
    }
    const rest = value.minus(moving), places = shelves.filter(item => item.productId === product.id);
    const quantities = [...places.map(item => ({ branchId: item.branchId!, location: 'SHELF' as const, quantity: dec(item.quantity) })),
      ...(dec(product.unassigned).gt(0) ? [{ branchId: home, location: 'UNASSIGNED' as const, quantity: dec(product.unassigned) }] : [])];
    const total = quantities.reduce((sum, item) => sum.plus(item.quantity), new D(0));
    if (total.eq(0)) { if (!rest.eq(0)) parts.push({ branchId: home, location: 'UNASSIGNED', exact: rest }); }
    else {
      let assigned = new D(0);
      quantities.forEach((item, index) => {
        const exact = index === quantities.length - 1 ? rest.minus(assigned) : rest.mul(item.quantity).div(total).toDecimalPlaces(6);
        assigned = assigned.plus(exact);
        parts.push({ branchId: item.branchId, location: item.location, exact });
      });
    }
    let cumulative = new D(0), posted = new D(0);
    for (const part of parts) {
      cumulative = cumulative.plus(part.exact);
      const next = cumulative.toDecimalPlaces(2), amount = next.minus(posted);
      posted = next;
      result.add({ code: '370001', branchId: part.branchId, currency: 'USD', productId: product.id, location: part.location }, amount, amount);
    }
    cents = cents.plus(posted);
  }
  const allocation = global.toDecimalPlaces(2).minus(cents);
  result.add({ code: '370001', branchId: home, currency: 'USD', productId: null, location: 'SHELF' }, allocation, allocation);
}

/** Goods received not billed, by branch, from saved receipt costs and invoice matching. */
async function grniBalances(tx: Tx, home: string, result: BalanceMap) {
  const rule = await tx.postingRule.findUniqueOrThrow({ where: { systemKey: 'GOODS_RECEIVED_UNBILLED' } });
  const rows = await tx.$queryRaw<Row[]>`
    SELECT COALESCE(m."branchId",${home}::uuid) AS "branchId", (-sum(m."costUsd"))::text AS amount
    FROM stock_movements m WHERE m."movementType"::text IN ('PURCHASE_RECEIPT','PURCHASE_RECEIPT_REVERSAL') GROUP BY 1
    UNION ALL
    SELECT a."branchId", (-sum(a."amountUsd"))::text FROM inventory_cost_adjustments a
    WHERE a.kind::text='COST_ADJUSTMENT' AND EXISTS(SELECT 1 FROM supplier_transactions t WHERE t.id=a."referenceId") GROUP BY 1
    UNION ALL
    SELECT s."branchId", sum((CASE WHEN s.direction::text='INCREASE_OWED' THEN 1 ELSE -1 END)*
      CASE WHEN s."counterAccountId" IS NOT NULL AND s."counterAccountId"<>${rule.accountId}::uuid THEN 0
        WHEN s."supplierReceivingId" IS NOT NULL THEN
          COALESCE((SELECT sum(m."costUsd") FROM supplier_receiving_items i JOIN stock_movements m ON m.id=i."stockMovementId" WHERE i."receivingId"=s."supplierReceivingId"),0)
          +COALESCE((SELECT sum(a."amountUsd") FROM inventory_cost_adjustments a WHERE a."referenceId"=s.id AND a.kind::text='COST_ADJUSTMENT'),0)
        WHEN EXISTS(SELECT 1 FROM supplier_purchase_lines p WHERE p."supplierTransactionId"=s.id)
          AND NOT EXISTS(SELECT 1 FROM supplier_purchase_lines p WHERE p."supplierTransactionId"=s.id AND p.kind::text<>'MANUAL') THEN 0
        ELSE round((s.amount-COALESCE((
          SELECT sum(round(s.amount*q.running/nullif(q.total,0),CASE WHEN s.currency::text='LBP' THEN 0 ELSE 2 END)
            -round(s.amount*(q.running-q."lineTotalIncVat")/nullif(q.total,0),CASE WHEN s.currency::text='LBP' THEN 0 ELSE 2 END))
          FROM (SELECT p.kind,p."lineTotalIncVat",sum(p."lineTotalIncVat") OVER(ORDER BY p.position,p.id) AS running,sum(p."lineTotalIncVat") OVER() AS total FROM supplier_purchase_lines p WHERE p."supplierTransactionId"=s.id) q WHERE q.kind::text='MANUAL'
        ),0))/(CASE WHEN s.currency::text='USD' THEN 1 ELSE s."exchangeRate" END),6) END)::text
    FROM supplier_transactions s WHERE s.status::text='ACTIVE' AND s.type::text<>'SUPPLIER_PAYMENT' GROUP BY 1`;
  const byBranch = new Map<string, Dec>();
  for (const row of rows) byBranch.set(row.branchId!, (byBranch.get(row.branchId!) ?? new D(0)).plus(dec(row.amount)));
  let cumulative = new D(0), posted = new D(0);
  for (const [branchId, exact] of [...byBranch.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    cumulative = cumulative.plus(exact);
    const next = cumulative.toDecimalPlaces(2), amount = next.minus(posted);
    posted = next;
    result.add({ code: '370002', branchId, currency: 'USD' }, amount, amount);
  }
}
