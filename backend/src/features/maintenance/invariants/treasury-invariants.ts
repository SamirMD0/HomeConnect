import { Prisma, type PrismaClient } from '@prisma/client';
import type { InvariantCheck } from './ledger-invariants';

export type TreasuryCheckKey = 'TREASURY_BOX_EQUALS_ENTRIES' | 'TREASURY_VOUCHER_ENTRIES' | 'TREASURY_CUSTOMER_PAYMENT_LIFECYCLE'
  | 'TREASURY_CASH_REFUND_VOUCHERS' | 'TREASURY_SUPPLIER_PAYMENT_LIFECYCLE' | 'TREASURY_OPENED_NEGATIVE_BOXES'
  | 'TREASURY_PENDING_HANDOVERS' | 'TREASURY_OPEN_SHORTAGES' | 'TREASURY_CUSTODY_BELOW_ZERO';
type Client = PrismaClient | Prisma.TransactionClient;
type Row = Record<string, unknown>;

/** Independent read-only checks; no cache repair or source backfill. */
export async function treasuryChecks(client: Client, scope?: { branchIds: string[] }): Promise<InvariantCheck[]> {
  const branch = (alias: string) => scope ? scope.branchIds.length
    ? Prisma.sql`AND ${Prisma.raw(`${alias}."branchId"`)} IN (${Prisma.join(scope.branchIds.map(id => Prisma.sql`${id}::uuid`))})`
    : Prisma.sql`AND FALSE` : Prisma.empty;
  const [balances, shapes, payments, refunds, suppliers, negatives, pending, shortages, custodyBelowZero] = await Promise.all([
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT b.id AS "boxId", b.name, b."branchId", b.currency, b.balance,
        COALESCE(SUM(e.amount), 0) AS "entryBalance", b.balance - COALESCE(SUM(e.amount), 0) AS difference
      FROM cash_boxes b LEFT JOIN treasury_entries e ON e."boxId" = b.id
      WHERE true ${branch('b')} GROUP BY b.id HAVING b.balance <> COALESCE(SUM(e.amount), 0)`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT v.id AS "voucherId", v.number, v.type, v.status, v.currency, v.amount, COUNT(e.id)::int AS "entryCount"
      FROM treasury_vouchers v LEFT JOIN treasury_entries e ON e."voucherId" = v.id
      LEFT JOIN treasury_vouchers original ON original.id = v."reversesVoucherId"
      WHERE true ${branch('v')} GROUP BY v.id, original.id
      HAVING (v.status IN ('PENDING', 'REJECTED') AND COUNT(e.id) <> 0)
        OR (v.status IN ('POSTED', 'REVERSED') AND (
          COUNT(e.id) <> ((v."fromBoxId" IS NOT NULL)::int + (v."toBoxId" IS NOT NULL)::int)
          OR COUNT(*) FILTER (WHERE e.id IS NOT NULL AND (
            e.amount IS DISTINCT FROM CASE WHEN e."boxId" = v."fromBoxId" THEN -v.amount WHEN e."boxId" = v."toBoxId" THEN v.amount END
            OR e.currency <> v.currency OR e."branchId" <> v."branchId" OR e."businessDate" <> v."businessDate")) > 0
          OR (v.type = 'REVERSAL' AND (original.id IS NULL OR original.status <> 'REVERSED'
            OR original.amount <> v.amount OR original.currency <> v.currency OR original."exchangeRate" <> v."exchangeRate"
            OR original."baseUsd" <> v."baseUsd" OR original."branchId" <> v."branchId"))
          OR (v."sourceType" = 'CUSTOMER_PAYMENT' AND v.type NOT IN ('RECEIPT', 'REVERSAL'))
          OR (v."sourceType" = 'CUSTOMER_REFUND' AND v.type <> 'PAYMENT')
          OR (v."sourceType" = 'SUPPLIER_PAYMENT' AND v.type NOT IN ('PAYMENT', 'REVERSAL'))
          OR (v."sourceType" = 'CUSTOMER_PAYMENT' AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.id::text = v."sourceId" AND p."branchId" = v."branchId"))
          OR (v."sourceType" = 'CUSTOMER_REFUND' AND NOT EXISTS (SELECT 1 FROM cash_refunds f WHERE f.id::text = v."sourceId" AND f."branchId" = v."branchId"))
          OR (v."sourceType" = 'SUPPLIER_PAYMENT' AND NOT EXISTS (SELECT 1 FROM supplier_transactions s WHERE s.id::text = v."sourceId" AND s."branchId" = v."branchId"))
          OR (v."sourceType" = 'RETURN_REVERSAL' AND NOT EXISTS (SELECT 1 FROM sales_returns r WHERE r.id::text = v."sourceId" AND r."branchId" = v."branchId" AND r."reversesReturnId" IS NOT NULL AND r."cashRefundRecovered" = true))
          OR (v."sourceType" = 'SHORTAGE_SETTLEMENT' AND NOT EXISTS (SELECT 1 FROM staff_shortages s WHERE s.id::text = v."sourceId" AND s."branchId" = v."branchId" AND s."settledVoucherId" = v.id))))`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT p.id AS "paymentId", p."branchId", p.currency, p."totalAmount", p."voidedAt", v."liveCount", v."originalCount", v."reversedCount", v."matchingCount"
      FROM payments p LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS "originalCount", COUNT(*) FILTER (WHERE r.status = 'POSTED')::int AS "liveCount",
          COUNT(*) FILTER (WHERE r.status = 'POSTED' AND r."sourceRevision" = p."treasuryRevision"
            AND r.amount = p."totalAmount" AND r.currency = p.currency AND r."exchangeRate" = p."exchangeRate" AND r."baseUsd" = p."baseAmount" AND r."branchId" = p."branchId")::int AS "matchingCount",
          COUNT(*) FILTER (WHERE r.status = 'REVERSED' AND EXISTS (SELECT 1 FROM treasury_vouchers x WHERE x."reversesVoucherId" = r.id
            AND x.type = 'REVERSAL' AND x.status = 'POSTED' AND x.amount = r.amount AND x.currency = r.currency AND x."baseUsd" = r."baseUsd" AND x."exchangeRate" = r."exchangeRate" AND x."branchId" = r."branchId"))::int AS "reversedCount"
        FROM treasury_vouchers r WHERE r."sourceType" = 'CUSTOMER_PAYMENT' AND r."sourceId" = p.id::text AND r.type = 'RECEIPT'
      ) v ON true WHERE p."treasuryExcludedReason" IS NULL ${branch('p')} AND (
        (p."voidedAt" IS NULL AND (v."liveCount" <> 1 OR v."matchingCount" <> 1 OR v."reversedCount" <> v."originalCount" - 1))
        OR (p."voidedAt" IS NOT NULL AND (v."originalCount" < 1 OR v."liveCount" <> 0 OR v."reversedCount" <> v."originalCount")))`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT f.id AS "refundId", f."salesReturnId" AS "returnId", f."branchId", f.currency, f.amount, v."voucherCount", v."matchingCount"
      FROM cash_refunds f LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS "voucherCount", COUNT(*) FILTER (WHERE r.status = 'POSTED' AND r.type = 'PAYMENT'
          AND r.amount = f.amount AND r.currency = f.currency AND r."exchangeRate" = f."exchangeRate" AND r."baseUsd" = f."baseAmount" AND r."branchId" = f."branchId")::int AS "matchingCount"
        FROM treasury_vouchers r WHERE r."sourceType" = 'CUSTOMER_REFUND' AND r."sourceId" = f.id::text
      ) v ON true WHERE f."treasuryExcludedReason" IS NULL ${branch('f')} AND (v."voucherCount" <> 1 OR v."matchingCount" <> 1)`),
    client.$queryRaw<Row[]>(Prisma.sql`
      SELECT s.id AS "transactionId", s."supplierId", s."branchId", s.type, s.status, s.currency, s.amount, v."liveCount", v."originalCount", v."reversedCount", v."matchingCount"
      FROM supplier_transactions s LEFT JOIN cheques c ON c."supplierTransactionId" = s.id LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS "originalCount", COUNT(*) FILTER (WHERE r.status = 'POSTED')::int AS "liveCount",
          COUNT(*) FILTER (WHERE r.status = 'POSTED' AND r."sourceRevision" = s."treasuryRevision" AND r.amount = s.amount
            AND r.currency = s.currency AND r."exchangeRate" = s."exchangeRate" AND r."baseUsd" = s."baseAmount" AND r."branchId" = s."branchId")::int AS "matchingCount",
          COUNT(*) FILTER (WHERE r.status = 'REVERSED' AND EXISTS (SELECT 1 FROM treasury_vouchers x WHERE x."reversesVoucherId" = r.id AND x.type = 'REVERSAL'
            AND x.status = 'POSTED' AND x.amount = r.amount AND x.currency = r.currency AND x."baseUsd" = r."baseUsd" AND x."exchangeRate" = r."exchangeRate" AND x."branchId" = r."branchId"))::int AS "reversedCount"
        FROM treasury_vouchers r WHERE r."sourceType" = 'SUPPLIER_PAYMENT' AND r."sourceId" = s.id::text AND r.type = 'PAYMENT'
      ) v ON true LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE r.type = 'PAYMENT' AND r.status = 'POSTED' AND r."sourceDirection" = 'OUT'
          AND r.id = c."clearingVoucherId" AND r."fromBoxId" = c."bankBoxId" AND r.currency = c.currency AND r.amount = c.amount
          AND r."branchId" = c."branchId" AND r."sourceRevision" = 0)::int AS matching
        FROM treasury_vouchers r WHERE r."sourceType" = 'CHEQUE_OUT' AND r."sourceId" = c.id::text
      ) q ON true WHERE s."treasuryExcludedReason" IS NULL ${branch('s')} AND CASE WHEN c.id IS NULL THEN (
          (s.type = 'SUPPLIER_PAYMENT' AND s.status = 'ACTIVE' AND (v."liveCount" <> 1 OR v."matchingCount" <> 1 OR v."reversedCount" <> v."originalCount" - 1))
          OR (s.type = 'SUPPLIER_PAYMENT' AND s.status = 'REMOVED' AND (v."originalCount" < 1 OR v."liveCount" <> 0 OR v."reversedCount" <> v."originalCount"))
          OR (s.type <> 'SUPPLIER_PAYMENT' AND (v."liveCount" <> 0 OR v."reversedCount" <> v."originalCount")))
        ELSE (s.type <> 'SUPPLIER_PAYMENT' OR s."paymentMethod" IS DISTINCT FROM 'CHEQUE' OR c.direction <> 'OUT'
          OR c."branchId" <> s."branchId" OR c."supplierId" <> s."supplierId" OR c.currency <> s.currency OR c.amount <> s.amount OR v."originalCount" <> 0
          OR NOT ((c.status = 'ISSUED' AND s.status = 'ACTIVE' AND q.total = 0 AND c."clearingVoucherId" IS NULL)
            OR (c.status = 'CLEARED' AND s.status = 'ACTIVE' AND q.total = 1 AND q.matching = 1)
            OR (c.status IN ('BOUNCED','CANCELLED') AND s.status = 'REMOVED' AND s."removedReason" IS NOT NULL
              AND length(trim(s."removedReason")) > 0 AND q.total = 0 AND c."clearingVoucherId" IS NULL))) END`),
    client.$queryRaw<Row[]>(Prisma.sql`SELECT b.id AS "boxId", b.name, b.currency, b.balance, b.kind FROM cash_boxes b
      WHERE b."openedAt" IS NOT NULL AND b.balance < 0 AND (b.kind <> 'BANK' OR NOT b."allowNegative") ${branch('b')}`),
    client.$queryRaw<Row[]>(Prisma.sql`SELECT v.id AS "voucherId", v.number, v."fromBoxId", v."toBoxId", v.amount, v.currency,
      v."createdById" AS "userId", v."createdAt", ROUND((EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - v."createdAt")) / 3600)::numeric, 2) AS "ageHours"
      FROM treasury_vouchers v WHERE v.status = 'PENDING' ${branch('v')} ORDER BY v."createdAt"`),
    client.$queryRaw<Row[]>(Prisma.sql`SELECT s.id AS "shortageId", s."userId", s."branchId", s.currency, s.amount, s.source, s.reason, s."createdAt"
      FROM staff_shortages s WHERE s."settledAt" IS NULL AND NOT EXISTS (SELECT 1 FROM staff_shortage_write_offs w WHERE w."shortageId" = s.id) ${branch('s')} ORDER BY s."createdAt"`),
    // Custody boxes are counted from creation; one left unopened below zero predates that rule and needs a person.
    client.$queryRaw<Row[]>(Prisma.sql`SELECT b.id AS "boxId", b.name, b."branchId", b."ownerUserId" AS "userId", b.currency, b.balance
      FROM cash_boxes b WHERE b.kind = 'CUSTODY' AND b."openedAt" IS NULL AND b.balance < 0 ${branch('b')} ORDER BY b."createdAt"`),
  ]);
  const items: Array<[TreasuryCheckKey, string, Row[], boolean?]> = [
    ['TREASURY_BOX_EQUALS_ENTRIES', 'Cash box balances equal the sum of their signed entries', balances],
    ['TREASURY_VOUCHER_ENTRIES', 'Posted voucher entries match their amounts, boxes and reversal snapshots', shapes],
    ['TREASURY_CUSTOMER_PAYMENT_LIFECYCLE', 'Customer payments have one current receipt or their complete reversal history; marked history/imports excluded', payments],
    ['TREASURY_CASH_REFUND_VOUCHERS', 'New cash refunds have one matching payment voucher', refunds],
    ['TREASURY_SUPPLIER_PAYMENT_LIFECYCLE', 'Supplier payments have a current payout or their cheque lifecycle: issued without voucher, cleared with one payout, cancelled/bounced removed without money movement', suppliers],
    ['TREASURY_OPENED_NEGATIVE_BOXES', 'Counted boxes are nonnegative unless bank overdraft is enabled', negatives],
    ['TREASURY_PENDING_HANDOVERS', 'Pending handovers awaiting a receiver, with their age', pending, true],
    ['TREASURY_OPEN_SHORTAGES', 'Staff shortages still awaiting settlement', shortages, true],
    ['TREASURY_CUSTODY_BELOW_ZERO', 'Custody below zero — review', custodyBelowZero, true],
  ];
  return items.map(([key, description, rows, exception]) => ({ key, description, kind: exception ? 'EXCEPTION_LIST' : 'INVARIANT',
    status: !rows.length ? 'OK' : exception ? 'HAS_EXCEPTIONS' : 'FAILED', count: rows.length,
    rows: rows.slice(0, 50).map(row => Object.fromEntries(Object.entries(row).map(([field, value]) => [field,
      value instanceof Prisma.Decimal ? value.toFixed(2) : value instanceof Date ? value.toISOString() : typeof value === 'bigint' ? Number(value) : value]))) }));
}
