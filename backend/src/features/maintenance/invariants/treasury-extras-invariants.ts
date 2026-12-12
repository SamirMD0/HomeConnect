import { Prisma, type PrismaClient } from '@prisma/client';
import type { InvariantCheck } from './ledger-invariants';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { managementProfit } from '../../reports/rows/management-profit';
import { getPeriodProfit } from '../../reports/shared/period-profit';
import { resolveReportsPeriod } from '../../reports/shared/reports-period';

export type TreasuryExtrasCheckKey = 'TREASURY_EXPENSE_LIFECYCLE' | 'TREASURY_CHEQUE_LIFECYCLE' | 'TREASURY_CHEQUE_WALLETS'
  | 'TREASURY_EXCHANGE_PAIR_AND_GAIN' | 'TREASURY_ADVANCE_BALANCES' | 'TREASURY_MANAGEMENT_PROFIT_PARITY' | 'TREASURY_OVERDUE_UNDEPOSITED';
type Client = PrismaClient | Prisma.TransactionClient;
type Row = Record<string, unknown>;
const D = Prisma.Decimal;

export function profitParityRows(actual: { netSales: string; costOfGoods: string }, canonical: { netSales: string; costOfGoods: string }): Row[] {
  return (['netSales', 'costOfGoods'] as const).filter(key => !new D(actual[key]).eq(canonical[key]))
    .map(key => ({ line: key, reported: actual[key], canonical: canonical[key], difference: new D(actual[key]).minus(canonical[key]).toFixed(2) }));
}

/** Independent source, voucher and native-balance checks. No writes or repairs. */
export async function treasuryExtrasChecks(client: Client, scope?: { branchIds: string[] }): Promise<InvariantCheck[]> {
  const branch = (alias: string) => scope ? scope.branchIds.length ? Prisma.sql`AND ${Prisma.raw(`${alias}."branchId"`)} IN (${Prisma.join(scope.branchIds.map(id => Prisma.sql`${id}::uuid`))})` : Prisma.sql`AND FALSE` : Prisma.empty;
  const [expenses, cheques, wallets, exchanges, advances, overdue] = await Promise.all([
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT e.id AS "expenseId", e."branchId", e.amount, e.currency, v.originals, v.live, v.matching, v.reversed
      FROM expenses e LEFT JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE type IN ('PAYMENT','RECEIPT'))::int AS originals,
          COUNT(*) FILTER (WHERE type IN ('PAYMENT','RECEIPT') AND status = 'POSTED')::int AS live,
          COUNT(*) FILTER (WHERE type = CASE WHEN e."categoryKind" = 'CAPITAL_IN' THEN 'RECEIPT'::"TreasuryVoucherType" ELSE 'PAYMENT'::"TreasuryVoucherType" END
            AND amount = e.amount AND currency = e.currency AND "baseUsd" = e."baseUsd" AND "exchangeRate" = e."exchangeRate" AND "branchId" = e."branchId" AND "businessDate" = e."businessDate")::int AS matching,
          COUNT(*) FILTER (WHERE type IN ('PAYMENT','RECEIPT') AND status = 'REVERSED' AND EXISTS
            (SELECT 1 FROM treasury_vouchers r WHERE r."reversesVoucherId" = v.id AND r.type = 'REVERSAL' AND r.status = 'POSTED'))::int AS reversed
        FROM treasury_vouchers v WHERE v."sourceType" = 'EXPENSE' AND v."sourceId" = e.id::text
      ) v ON true WHERE true ${branch('e')} AND (v.originals <> 1 OR v.matching <> 1
        OR (e."reversedAt" IS NULL AND (v.live <> 1 OR v.reversed <> 0)) OR (e."reversedAt" IS NOT NULL AND (v.live <> 0 OR v.reversed <> 1)))`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT c.id AS "chequeId", c.direction, c.status, c."branchId", c.number, c.amount, c.currency
      FROM cheques c LEFT JOIN payments p ON p.id = c."paymentId" LEFT JOIN supplier_transactions s ON s.id = c."supplierTransactionId"
      LEFT JOIN cash_boxes w ON w.id = c."walletBoxId" LEFT JOIN cash_boxes b ON b.id = c."bankBoxId"
      LEFT JOIN treasury_vouchers deposit ON deposit.id = c."depositVoucherId"
      LEFT JOIN treasury_vouchers cleared ON cleared.id = c."clearingVoucherId"
      LEFT JOIN LATERAL (SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE r.type = 'RECEIPT' AND r.amount = c.amount AND r.currency = c.currency
        AND r."branchId" = c."branchId" AND r."toBoxId" = c."walletBoxId" AND r.status = CASE WHEN c.status IN ('BOUNCED','RETURNED_TO_CUSTOMER') THEN 'REVERSED'::"TreasuryVoucherStatus" ELSE 'POSTED'::"TreasuryVoucherStatus" END)::int AS matching
        FROM treasury_vouchers r WHERE r."sourceType" = 'CUSTOMER_PAYMENT' AND r."sourceId" = p.id::text AND r.type = 'RECEIPT') receipt ON true
      LEFT JOIN LATERAL (SELECT COUNT(*)::int AS total FROM treasury_vouchers r WHERE r."sourceType" = 'CHEQUE_OUT' AND r."sourceId" = c.id::text) outgoing ON true
      WHERE true ${branch('c')} AND (
        (SELECT h."toStatus" FROM cheque_status_changes h WHERE h."chequeId" = c.id ORDER BY h."changedAt" DESC, h.id DESC LIMIT 1) IS DISTINCT FROM c.status
        OR (c.status = 'CLEARED' AND cleared.id IS NULL)
        OR (c.direction = 'IN' AND c.status IN ('DEPOSITED','CLEARED') AND (deposit.id IS NULL OR b.id IS NULL))
        OR (c.direction = 'IN' AND (p.id IS NULL OR p."paymentMethod" <> 'CHECK' OR p."branchId" <> c."branchId" OR p."customerId" IS DISTINCT FROM c."customerId"
          OR p.currency <> c.currency OR p."totalAmount" <> c.amount OR w.kind IS DISTINCT FROM 'CHEQUE_WALLET' OR receipt.total <> 1 OR receipt.matching <> 1
          OR NOT (
            (c.status = 'ON_HAND' AND p."voidedAt" IS NULL AND c."depositVoucherId" IS NULL AND c."clearingVoucherId" IS NULL)
            OR (c.status IN ('DEPOSITED','CLEARED') AND p."voidedAt" IS NULL AND b.kind = 'BANK' AND b.currency = c.currency AND b."branchId" = c."branchId"
              AND deposit.type = 'TRANSFER' AND deposit."sourceType" = 'CHEQUE_DEPOSIT' AND deposit."sourceId" = c.id::text
              AND deposit.amount = c.amount AND deposit.currency = c.currency AND deposit."branchId" = c."branchId" AND deposit."fromBoxId" = w.id AND deposit."toBoxId" = b.id
              AND ((c.status = 'DEPOSITED' AND deposit.status = 'PENDING' AND c."clearingVoucherId" IS NULL)
                OR (c.status = 'CLEARED' AND deposit.status = 'POSTED' AND cleared.id = deposit.id)))
            OR (c.status IN ('BOUNCED','RETURNED_TO_CUSTOMER') AND p."voidedAt" IS NOT NULL AND c."clearingVoucherId" IS NULL
              AND (deposit.id IS NULL OR deposit.status = 'REJECTED') AND EXISTS (SELECT 1 FROM treasury_vouchers r JOIN treasury_vouchers original ON original.id = r."reversesVoucherId"
                WHERE original."sourceType" = 'CUSTOMER_PAYMENT' AND original."sourceId" = p.id::text AND r.type = 'REVERSAL' AND r.status = 'POSTED')))))
        OR (c.direction = 'OUT' AND (s.id IS NULL OR s.type <> 'SUPPLIER_PAYMENT' OR s."paymentMethod" IS DISTINCT FROM 'CHEQUE' OR s.amount <> c.amount OR s.currency <> c.currency
          OR s."branchId" <> c."branchId" OR s."supplierId" IS DISTINCT FROM c."supplierId" OR NOT (
            (c.status = 'ISSUED' AND s.status = 'ACTIVE' AND outgoing.total = 0 AND cleared.id IS NULL)
            OR (c.status = 'CLEARED' AND s.status = 'ACTIVE' AND outgoing.total = 1 AND cleared.type = 'PAYMENT' AND cleared.status = 'POSTED'
              AND cleared."sourceType" = 'CHEQUE_OUT' AND cleared."sourceId" = c.id::text AND cleared.amount = c.amount AND cleared.currency = c.currency
              AND cleared."fromBoxId" = c."bankBoxId" AND b.kind = 'BANK' AND b."branchId" = c."branchId")
            OR (c.status IN ('BOUNCED','CANCELLED') AND s.status = 'REMOVED' AND length(trim(s."removedReason")) > 0 AND outgoing.total = 0 AND cleared.id IS NULL))))
      )`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT b.id AS "boxId", b."branchId", b.currency, b.balance AS "postedBalance", expected.posted AS "expectedPosted", expected.onhand AS "expectedSpendable",
        b.balance - pending.amount AS "spendableBalance"
      FROM cash_boxes b LEFT JOIN LATERAL (SELECT COALESCE(SUM(c.amount) FILTER (WHERE c.status IN ('ON_HAND','DEPOSITED')),0) AS posted,
        COALESCE(SUM(c.amount) FILTER (WHERE c.status = 'ON_HAND'),0) AS onhand FROM cheques c WHERE c."walletBoxId" = b.id AND c.direction = 'IN') expected ON true
      LEFT JOIN LATERAL (SELECT COALESCE(SUM(v.amount),0) AS amount FROM treasury_vouchers v WHERE v."fromBoxId" = b.id AND v.status = 'PENDING') pending ON true
      WHERE b.kind = 'CHEQUE_WALLET' ${branch('b')} AND (b.balance <> expected.posted OR b.balance - pending.amount <> expected.onhand OR b.balance < 0)`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT x.id AS "exchangeId", x."branchId", x."gainUsd", pair.outgoing, pair.incoming, pair.live, pair.reversed, pair.matching
      FROM currency_exchanges x LEFT JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE type = 'PAYMENT' AND "sourceDirection" = 'OUT')::int AS outgoing,
          COUNT(*) FILTER (WHERE type = 'RECEIPT' AND "sourceDirection" = 'IN')::int AS incoming,
          COUNT(*) FILTER (WHERE type IN ('PAYMENT','RECEIPT') AND status = 'POSTED')::int AS live,
          COUNT(*) FILTER (WHERE type IN ('PAYMENT','RECEIPT') AND status = 'REVERSED' AND EXISTS (SELECT 1 FROM treasury_vouchers r WHERE r."reversesVoucherId" = v.id AND r.status = 'POSTED' AND r.type = 'REVERSAL'))::int AS reversed,
          COUNT(*) FILTER (WHERE "branchId" = x."branchId" AND "businessDate" = x."businessDate" AND (
            (type = 'PAYMENT' AND "sourceDirection" = 'OUT' AND "fromBoxId" = x."fromBoxId" AND amount = x."fromAmount" AND currency = x."fromCurrency")
            OR (type = 'RECEIPT' AND "sourceDirection" = 'IN' AND "toBoxId" = x."toBoxId" AND amount = x."toAmount" AND currency = x."toCurrency"))
            AND "exchangeRate" = CASE WHEN currency = 'USD' THEN 1 ELSE x."officialRate" END)::int AS matching
        FROM treasury_vouchers v WHERE v."sourceType" = 'CURRENCY_EXCHANGE' AND v."sourceId" = x.id::text
      ) pair ON true WHERE true ${branch('x')} AND (pair.outgoing <> 1 OR pair.incoming <> 1 OR pair.matching <> 2
        OR (x."reversedAt" IS NULL AND (pair.live <> 2 OR pair.reversed <> 0)) OR (x."reversedAt" IS NOT NULL AND (pair.live <> 0 OR pair.reversed <> 2))
        OR x."gainUsd" <> ROUND(CASE WHEN x."toCurrency" = 'USD' THEN x."toAmount" ELSE x."toAmount" / x."officialRate" END,2)
          - ROUND(CASE WHEN x."fromCurrency" = 'USD' THEN x."fromAmount" ELSE x."fromAmount" / x."officialRate" END,2))`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT a.id AS "advanceId", a."customerId", a."branchId", a.currency, a."amountReceived", applied.amount AS applied, refunds.amount AS refunded,
        CASE WHEN p."voidedAt" IS NULL THEN a."amountReceived" ELSE 0 END - applied.amount - refunds.amount AS held
      FROM customer_advances a LEFT JOIN payments p ON p.id = a."paymentId" LEFT JOIN treasury_vouchers source ON source.id = a."sourceVoucherId"
      LEFT JOIN LATERAL (SELECT COALESCE(SUM(app."advanceAmount"),0) AS amount FROM customer_advance_applications app WHERE app."advanceId" = a.id AND app."voidedAt" IS NULL) applied ON true
      LEFT JOIN LATERAL (SELECT COALESCE(SUM(r.amount),0) AS amount FROM customer_advance_refunds r WHERE r."advanceId" = a.id) refunds ON true
      WHERE true ${branch('a')} AND (CASE WHEN p."voidedAt" IS NULL THEN a."amountReceived" ELSE 0 END - applied.amount - refunds.amount < 0
        OR (a."paymentId" IS NOT NULL AND (p.id IS NULL OR p.currency <> a.currency OR p."branchId" <> a."branchId" OR p."customerId" <> a."customerId" OR p."totalAmount" < a."amountReceived"))
        OR (a."paymentId" IS NOT NULL AND p."voidedAt" IS NULL AND a."amountReceived" + (SELECT COALESCE(SUM(pa."paymentAmount"),0) FROM payment_allocations pa WHERE pa."paymentId" = p.id AND pa."voidedAt" IS NULL) > p."totalAmount")
        OR (a."sourceVoucherId" IS NOT NULL AND (source.id IS NULL OR source.type <> 'RECEIPT' OR source.status <> 'POSTED' OR source.currency <> a.currency OR source."branchId" <> a."branchId" OR source.amount < a."amountReceived"))
        OR EXISTS (SELECT 1 FROM customer_advance_applications app LEFT JOIN debts d ON d.id = app."debtId" LEFT JOIN installments i ON i.id = app."installmentId"
          LEFT JOIN installment_plans plan ON plan.id = i."installmentPlanId" LEFT JOIN sales_orders sale ON sale.id = app."salesOrderId"
          WHERE app."advanceId" = a.id AND (app."branchId" <> a."branchId" OR app."customerId" <> a."customerId" OR COALESCE(d."customerId",plan."customerId",sale."customerId") IS DISTINCT FROM a."customerId"
            OR COALESCE(d."branchId",plan."branchId",sale."branchId") IS DISTINCT FROM a."branchId"))
        OR EXISTS (SELECT 1 FROM customer_advance_refunds r LEFT JOIN treasury_vouchers v ON v."sourceType" = 'CUSTOMER_ADVANCE_REFUND' AND v."sourceId" = r.id::text AND v.type = 'PAYMENT' AND v.status = 'POSTED'
          WHERE r."advanceId" = a.id AND (r."branchId" <> a."branchId" OR v.id IS NULL OR v.amount <> r.amount OR v.currency <> a.currency OR v."branchId" <> a."branchId")))`),
    client.$queryRaw<Row[]>(Prisma.sql`SELECT c.id AS "chequeId", c."branchId", c.number, c."bankName", c."dueDate", c.amount, c.currency, c."customerId"
      FROM cheques c WHERE c.direction = 'IN' AND c.status = 'ON_HAND' AND c."dueDate" < ${todayInBusinessTimezone()}::date ${branch('c')} ORDER BY c."dueDate", c.id`),
  ]);
  const ids = scope?.branchIds ?? (await client.branch.findMany({ select: { id: true } })).map(row => row.id);
  const reportScope = { mode: 'all' as const, branchIds: ids };
  const period = resolveReportsPeriod({ period: 'thisMonth' });
  const parity = ids.length ? await Promise.all([managementProfit(period, reportScope), getPeriodProfit(period, reportScope)])
    .then(([management, canonical]) => profitParityRows(management.summary, canonical)) : [];
  const items: Array<[TreasuryExtrasCheckKey, string, Row[], boolean?]> = [
    ['TREASURY_EXPENSE_LIFECYCLE', 'Expenses have one matching ordinary voucher or its completed reversal', expenses],
    ['TREASURY_CHEQUE_LIFECYCLE', 'Received and written cheque statuses match their source, custody and bank vouchers', cheques],
    ['TREASURY_CHEQUE_WALLETS', 'Wallet posted balance equals on-hand plus deposited; spendable balance equals on-hand', wallets],
    ['TREASURY_EXCHANGE_PAIR_AND_GAIN', 'Currency exchanges have one matching OUT and IN, or both reversed, and the saved gain matches official-rate valuation', exchanges],
    ['TREASURY_ADVANCE_BALANCES', 'Advance held is received less active applications and refunds, never negative; owners, targets and refund vouchers match', advances],
    ['TREASURY_MANAGEMENT_PROFIT_PARITY', 'Management P&L net sales and COGS match the existing ex-VAT saved-cost profit report for this month', parity],
    ['TREASURY_OVERDUE_UNDEPOSITED', 'Received cheques overdue and still undeposited', overdue, true],
  ];
  return items.map(([key, description, rows, exception]) => ({ key, description, kind: exception ? 'EXCEPTION_LIST' : 'INVARIANT',
    status: !rows.length ? 'OK' : exception ? 'HAS_EXCEPTIONS' : 'FAILED', count: rows.length,
    rows: rows.slice(0, 50).map(row => Object.fromEntries(Object.entries(row).map(([name, value]) => [name,
      value instanceof D ? value.toFixed(2) : value instanceof Date ? value.toISOString() : typeof value === 'bigint' ? Number(value) : value]))) }));
}
