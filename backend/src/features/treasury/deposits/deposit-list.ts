import { Currency, Prisma, type PrepaidPurchaseStatus } from '@prisma/client';
import type { CustomerDeposits, DepositInvoice, DepositPage, DepositRow } from '../../../../../shared/deposits';
import { NotFoundError } from '../../../lib/errors';
import type { BranchScope } from '../../branches/branch-scope';
import { prismaDateToBusinessDate } from '../../financial/domain/business-date';
import { moneyToApiString } from '../../financial/domain/money';
import { OPEN_SALES_ORDER_STATUSES } from '../../sales/domain/sales-order-status';
import type { TreasuryTx } from '../treasury-policy';
import { treasuryReadContext } from '../treasury-reads';
import { orderBalance } from './deposit-links';
import { depositStatus, oldPrepaidStatus } from './deposit-status';

export type { DepositInvoice, DepositPage, DepositRow };
export interface DepositQuery { status: 'HELD' | 'USED' | 'REFUNDED' | 'ALL'; search?: string; customerId?: string; page: number; pageSize: number }

const openStatus = (column: Prisma.Sql) => Prisma.sql`${column}::text IN (${Prisma.join([...OPEN_SALES_ORDER_STATUSES])})`;

const ofCustomer = (column: Prisma.Sql, customerId?: string) => customerId ? Prisma.sql`AND ${column} = ${customerId}::uuid` : Prisma.empty;

/**
 * Every deposit of the permitted branches: customer advances, then the old prepaid purchases
 * that no advance has replaced yet. `bucket` is the page's filter; it follows depositStatus.
 * One customer's are looked up directly: the phones ask for every customer in turn.
 */
const depositRows = (branchIds: string[], customerId?: string) => Prisma.sql`
  WITH advance_rows AS (
    SELECT 'DEPOSIT' AS kind, a.id, a."branchId", a."customerId", a.currency::text AS currency, a."businessDate" AS date, a."createdAt",
      a."amountReceived" AS amount, COALESCE(u.total, 0) - COALESCE(u.open, 0) AS "usedDelivered", COALESCE(u.open, 0) AS "usedOpen", COALESCE(r.total, 0) AS refunded,
      p."voidedAt" IS NOT NULL AS voided, COALESCE(q.status::text <> 'CLEARED', false) AS "chequeWaiting",
      COALESCE(p."treasuryExcludedReason" = 'CUSTOMER_IMPORT', false) AS imported,
      reserved."fulfillmentStatus"::text AS "reservedStatus", (reserved.id IS NOT NULL AND ${openStatus(Prisma.sql`reserved."fulfillmentStatus"`)}) AS "reservedOpen",
      CASE WHEN ${openStatus(Prisma.sql`reserved."fulfillmentStatus"`)} THEN reserved.id ELSE COALESCE(newest."orderId", CASE WHEN newest.label IS NULL THEN reserved.id END) END AS "orderId",
      COALESCE(newest.label, old.description) AS "otherLabel", NULL::text AS "prepaidStatus", false AS cancelled,
      CASE WHEN a.currency::text = 'USD' THEN a."amountReceived" - COALESCE(u.total, 0) + COALESCE(u.open, 0) - COALESCE(r.total, 0) ELSE 0 END AS "refundUsd",
      CASE WHEN a.currency::text = 'LBP' THEN a."amountReceived" - COALESCE(u.total, 0) + COALESCE(u.open, 0) - COALESCE(r.total, 0) ELSE 0 END AS "refundLbp"
    FROM customer_advances a
    LEFT JOIN payments p ON p.id = a."paymentId"
    LEFT JOIN cheques q ON q."paymentId" = p.id
    LEFT JOIN sales_orders reserved ON reserved.id = a."salesOrderId"
    LEFT JOIN prepaid_purchases pp ON pp.id = a."prepaidPurchaseId"
    LEFT JOIN debts old ON old.id = pp."debtId"
    LEFT JOIN LATERAL (SELECT SUM(x.amount) AS total FROM customer_advance_refunds x WHERE x."advanceId" = a.id) r ON true
    LEFT JOIN LATERAL (
      SELECT SUM(x."advanceAmount") AS total, SUM(x."advanceAmount") FILTER (WHERE ${openStatus(Prisma.sql`o."fulfillmentStatus"`)}) AS open
      FROM customer_advance_applications x
      LEFT JOIN installments i ON i.id = x."installmentId"
      LEFT JOIN sales_orders o ON o."debtId" = x."debtId" OR o."installmentPlanId" = i."installmentPlanId"
      WHERE x."advanceId" = a.id AND x."voidedAt" IS NULL
    ) u ON true
    LEFT JOIN LATERAL (
      SELECT o.id AS "orderId", COALESCE(d.description, plan.description) AS label
      FROM customer_advance_applications x
      LEFT JOIN debts d ON d.id = x."debtId"
      LEFT JOIN installments i ON i.id = x."installmentId"
      LEFT JOIN installment_plans plan ON plan.id = i."installmentPlanId"
      LEFT JOIN sales_orders o ON o."debtId" = x."debtId" OR o."installmentPlanId" = i."installmentPlanId"
      WHERE x."advanceId" = a.id AND x."voidedAt" IS NULL
      ORDER BY x."appliedAt" DESC, x.id DESC LIMIT 1
    ) newest ON true
    WHERE a."branchId"::text IN (${Prisma.join(branchIds)}) ${ofCustomer(Prisma.sql`a."customerId"`, customerId)}
  ), prepaid_rows AS (
    SELECT 'OLD_PREPAID' AS kind, pp.id, d."branchId", d."customerId", d.currency::text AS currency, d."recognitionDate" AS date, d."createdAt",
      COALESCE(paid.total, 0) AS amount, CASE WHEN pp.status::text = 'DELIVERED' THEN COALESCE(paid.total, 0) ELSE 0 END AS "usedDelivered", 0::numeric AS "usedOpen", 0::numeric AS refunded,
      false AS voided, COALESCE(paid."chequeWaiting", false) AS "chequeWaiting", COALESCE(paid.imported, false) OR d."sourceCustomerImportId" IS NOT NULL AS imported,
      NULL::text AS "reservedStatus", false AS "reservedOpen", NULL::uuid AS "orderId", d.description AS "otherLabel", pp.status::text AS "prepaidStatus",
      d."cancelledAt" IS NOT NULL OR d.status::text = 'CANCELLED' AS cancelled,
      CASE WHEN pp.status::text = 'DELIVERED' THEN 0 ELSE COALESCE(paid.usd, 0) END AS "refundUsd", CASE WHEN pp.status::text = 'DELIVERED' THEN 0 ELSE COALESCE(paid.lbp, 0) END AS "refundLbp"
    FROM prepaid_purchases pp
    JOIN debts d ON d.id = pp."debtId"
    LEFT JOIN LATERAL (
      SELECT SUM(x.amount) AS total, SUM(x."paymentAmount") FILTER (WHERE p.currency::text = 'USD') AS usd, SUM(x."paymentAmount") FILTER (WHERE p.currency::text = 'LBP') AS lbp,
        BOOL_OR(q.id IS NOT NULL AND q.status::text <> 'CLEARED') AS "chequeWaiting", BOOL_OR(p."treasuryExcludedReason" = 'CUSTOMER_IMPORT') AS imported
      FROM payment_allocations x
      JOIN payments p ON p.id = x."paymentId"
      LEFT JOIN cheques q ON q."paymentId" = p.id
      -- Once handed over, the deposit's own receipts live on the invoice made for the rest.
      WHERE x."voidedAt" IS NULL AND p."voidedAt" IS NULL AND (x."debtId" = d.id OR (x."debtId" = pp."remainderDebtId" AND x."createdAt" <= pp."receiptsMovedAt"))
    ) paid ON true
    WHERE d."branchId"::text IN (${Prisma.join(branchIds)}) ${ofCustomer(Prisma.sql`d."customerId"`, customerId)} AND NOT EXISTS (SELECT 1 FROM customer_advances a WHERE a."prepaidPurchaseId" = pp.id)
  ), all_rows AS (
    SELECT x.*, c.name AS "customerName", c.phone AS "customerPhone", o."orderNumber", o."fulfillmentStatus"::text AS "orderStatus",
      item.name AS "itemName", COALESCE(item.count, 0)::int AS "itemCount",
      CASE WHEN x.voided THEN 'REFUNDED'
        WHEN x.kind = 'OLD_PREPAID' AND x.cancelled THEN CASE WHEN x.amount > 0 THEN 'HELD' ELSE 'REFUNDED' END
        WHEN x.kind = 'OLD_PREPAID' THEN CASE WHEN x."prepaidStatus" = 'DELIVERED' THEN 'USED' ELSE 'HELD' END
        WHEN x.amount - x."usedDelivered" - x.refunded > 0 THEN 'HELD'
        WHEN x.refunded > 0 THEN 'REFUNDED' ELSE 'USED' END AS bucket
    FROM (SELECT * FROM advance_rows UNION ALL SELECT * FROM prepaid_rows) x
    JOIN customers c ON c.id = x."customerId"
    LEFT JOIN sales_orders o ON o.id = x."orderId"
    LEFT JOIN LATERAL (
      SELECT (ARRAY_AGG(s."productNameSnapshot" ORDER BY s."createdAt", s.id))[1] AS name, COUNT(*) AS count FROM sales_order_items s WHERE s."salesOrderId" = o.id
    ) item ON true
  )`;

interface SqlRow {
  kind: DepositRow['kind']; id: string; branchId: string; customerId: string; customerName: string; customerPhone: string; currency: Currency; date: Date;
  amount: Prisma.Decimal; usedDelivered: Prisma.Decimal; usedOpen: Prisma.Decimal; refunded: Prisma.Decimal; refundUsd: Prisma.Decimal; refundLbp: Prisma.Decimal;
  voided: boolean; chequeWaiting: boolean; imported: boolean; cancelled: boolean; prepaidStatus: PrepaidPurchaseStatus | null; reservedStatus: string | null; reservedOpen: boolean;
  orderId: string | null; orderNumber: string | null; orderStatus: string | null; itemName: string | null; itemCount: number; otherLabel: string | null;
}

const itemLabel = (name: string | null | undefined, count: number) => `${name ?? ''}${count > 1 ? ` +${count - 1}` : ''}`;

function toRow(row: SqlRow, admin: boolean): DepositRow {
  const old = row.kind === 'OLD_PREPAID';
  const { status, refundable } = old
    ? { status: oldPrepaidStatus({ status: row.prepaidStatus!, cancelled: row.cancelled, paid: row.amount }), refundable: row.amount.minus(row.usedDelivered) }
    : depositStatus({ received: row.amount, usedDelivered: row.usedDelivered, refunded: row.refunded, voided: row.voided });
  const refund: DepositRow['refund'] = {};
  if (!row.voided && row.refundUsd.gt(0)) refund.USD = moneyToApiString(row.refundUsd, 'USD');
  if (!row.voided && row.refundLbp.gt(0)) refund.LBP = moneyToApiString(row.refundLbp, 'LBP');
  const invoice = row.orderId
    ? { orderId: row.orderId, number: row.orderNumber, label: itemLabel(row.itemName, row.itemCount), delivered: row.orderStatus === 'DELIVERED' }
    // Money used on a debt with no sale is as final as a delivery.
    : row.otherLabel !== null ? { orderId: null, number: null, label: row.otherLabel, delivered: status === 'USED' || row.usedDelivered.gt(0) } : null;
  const pendingOld = old && status === 'HELD';
  const free = !old && !row.voided && row.reservedStatus !== 'DRAFT' ? Prisma.Decimal.max(0, refundable.minus(row.usedOpen)) : new Prisma.Decimal(0);
  return {
    kind: row.kind, id: row.id, branchId: row.branchId, customer: { id: row.customerId, name: row.customerName, phone: row.customerPhone }, invoice,
    amount: moneyToApiString(row.amount, row.currency), left: moneyToApiString(refundable, row.currency), free: moneyToApiString(free, row.currency), currency: row.currency,
    date: prismaDateToBusinessDate(row.date), status, imported: row.imported, refund,
    can: {
      useOnInvoice: free.gt(0),
      removeFromInvoice: admin && !old && !row.voided && (row.reservedOpen || row.usedOpen.gt(0)),
      cancel: admin && !row.chequeWaiting && (old ? pendingOld || status === 'REFUND_NOT_RECORDED' : refundable.gt(0)),
      deliver: admin && pendingOld, convert: admin && pendingOld,
    },
  };
}

export async function listDeposits(tx: TreasuryTx, userId: string, scope: BranchScope, query: DepositQuery): Promise<DepositPage> {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  const empty = { USD: moneyToApiString('0', 'USD'), LBP: moneyToApiString('0', 'LBP') };
  if (!branchIds.length) return { items: [], summary: { held: empty, count: 0 }, pagination: { page: query.page, pageSize: query.pageSize, total: 0, totalPages: 0 } };
  const filters = [Prisma.sql`true`];
  if (query.customerId) filters.push(Prisma.sql`"customerId"::text = ${query.customerId}`);
  if (query.search) {
    const like = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
    filters.push(Prisma.sql`("customerName" ILIKE ${like} OR "customerPhone" ILIKE ${like} OR "orderNumber" ILIKE ${like} OR "otherLabel" ILIKE ${like}
      OR EXISTS (SELECT 1 FROM sales_order_items s WHERE s."salesOrderId" = all_rows."orderId" AND s."productNameSnapshot" ILIKE ${like}))`);
  }
  const matching = Prisma.join(filters, ' AND '), inStatus = query.status === 'ALL' ? Prisma.sql`true` : Prisma.sql`bucket = ${query.status}`;
  // Money still refundable; an old purchase cancelled without a recorded refund may already be paid back, so it is not counted.
  const held = Prisma.sql`bucket = 'HELD' AND NOT cancelled`;
  const rows = await tx.$queryRaw<SqlRow[]>`${depositRows(branchIds)} SELECT * FROM all_rows WHERE ${matching} AND ${inStatus}
    ORDER BY date DESC, "createdAt" DESC, id DESC LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
  const [totals] = await tx.$queryRaw<Array<{ total: number; count: number; usd: Prisma.Decimal | null; lbp: Prisma.Decimal | null }>>`${depositRows(branchIds)}
    SELECT COUNT(*) FILTER (WHERE ${inStatus})::int AS total, COUNT(*) FILTER (WHERE ${held})::int AS count,
      SUM("refundUsd") FILTER (WHERE ${held}) AS usd, SUM("refundLbp") FILTER (WHERE ${held}) AS lbp FROM all_rows WHERE ${matching}`;
  return {
    items: rows.map(row => toRow(row, actor.role === 'ADMIN')),
    summary: { held: { USD: moneyToApiString(totals!.usd ?? '0', 'USD'), LBP: moneyToApiString(totals!.lbp ?? '0', 'LBP') }, count: totals!.count },
    pagination: { page: query.page, pageSize: query.pageSize, total: totals!.total, totalPages: Math.ceil(totals!.total / query.pageSize) },
  };
}

/** Undelivered invoices of one customer that still have a balance, newest first. */
export async function depositInvoices(tx: TreasuryTx, userId: string, scope: BranchScope, customerId: string): Promise<DepositInvoice[]> {
  const { branchIds } = await treasuryReadContext(tx, userId, scope);
  const customer = await tx.customer.findFirst({ where: { id: customerId, branchId: { in: branchIds }, deletedAt: null } });
  if (!customer) throw new NotFoundError('Customer in these branches not found');
  return openInvoices(tx, { id: customerId, branchId: customer.branchId });
}

async function openInvoices(tx: TreasuryTx, customer: { id: string; branchId: string }): Promise<DepositInvoice[]> {
  const orders = await tx.salesOrder.findMany({ where: { customerId: customer.id, branchId: customer.branchId, fulfillmentStatus: { in: [...OPEN_SALES_ORDER_STATUSES] } },
    include: { items: { select: { productNameSnapshot: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } }, orderBy: [{ orderDate: 'desc' }, { createdAt: 'desc' }] });
  const invoices: DepositInvoice[] = [];
  for (const { items, ...order } of orders) {
    const balance = await orderBalance(tx, order);
    if (balance.gt(0)) invoices.push({ id: order.id, number: order.orderNumber, label: itemLabel(items[0]?.productNameSnapshot, items.length), currency: order.currency,
      balance: moneyToApiString(balance, order.currency), status: order.fulfillmentStatus });
  }
  return invoices;
}

/** Finished deposits kept per customer on a phone; every held one is kept. */
const RECENT_FINISHED = 50;

/** One customer's deposits and undelivered invoices for the phones. No user: `can` is an admin's, and the phone narrows it. */
export async function customerDeposits(tx: TreasuryTx, customer: { id: string; branchId: string }): Promise<CustomerDeposits> {
  const rows = await tx.$queryRaw<SqlRow[]>`${depositRows([customer.branchId], customer.id)} SELECT * FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY bucket = 'HELD' ORDER BY date DESC, "createdAt" DESC, id DESC) AS place FROM all_rows) ranked
    WHERE bucket = 'HELD' OR place <= ${RECENT_FINISHED} ORDER BY date DESC, "createdAt" DESC, id DESC`;
  return { rows: rows.map(row => toRow(row, true)), invoices: await openInvoices(tx, customer) };
}
