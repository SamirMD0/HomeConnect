import type { Prisma } from '@prisma/client';
import { prismaDateToBusinessDate } from '../financial/domain/business-date';

type Tx = Prisma.TransactionClient;

/** Captures that failed before the opening and are not re-captured yet, newest first. */
export async function openCaptureFailures(tx: Tx, limit = 20) {
  const where = { resolvedAt: null };
  const [count, rows] = await Promise.all([
    tx.accountingCaptureFailure.count({ where }),
    tx.accountingCaptureFailure.findMany({ where, orderBy: { failedAt: 'desc' }, take: limit }),
  ]);
  return { count, rows: rows.map(row => ({ id: row.id, transactionId: row.transactionId, sourceType: row.sourceType, sourceId: row.sourceId,
    changeCount: row.changeCount, message: row.message, failedAt: row.failedAt.toISOString() })) };
}

/** Events the sweep rebuilt from the rows as they are now, not at the moment of the sale (R15 exception). */
export async function recapturedLateEvents(tx: Tx, from: Date, limit = 50) {
  const rows = await tx.$queryRaw<Array<{ id: string; sourceType: string; sourceId: string; businessDate: Date; failureId: string | null; review: boolean }>>`
    SELECT id, "sourceType", "sourceId", "businessDate", snapshot->'recapturedLate'->>'failureId' AS "failureId",
      jsonb_array_length(COALESCE(snapshot->'diagnostics','[]'::jsonb))>0
        AND NOT EXISTS(SELECT 1 FROM accounting_event_resolutions r WHERE r."eventId"=accounting_events.id) AS review
    FROM accounting_events WHERE snapshot ? 'recapturedLate' AND "businessDate">=${from}
    ORDER BY "capturedAt" DESC LIMIT ${limit}`;
  return rows.map(row => ({ eventId: row.id, sourceType: row.sourceType, sourceId: row.sourceId, businessDate: prismaDateToBusinessDate(row.businessDate),
    failureId: row.failureId, needsReview: row.review }));
}
