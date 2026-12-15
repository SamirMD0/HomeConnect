import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { WorkerRelay } from './relay-client';
import { requestsExpiredBetween, returnsExpiredBetween, salesReturnCutoff } from '../sales-return-records';

const DAY = 86400000;
const BATCH = 250;
const defaults = {
  now: () => new Date(),
  returns: (from: Date, to: Date, after: string, take: number) => prisma.salesReturn.findMany({
    where: { ...returnsExpiredBetween(from, to), ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, branchId: true }, orderBy: { id: 'asc' }, take,
  }),
  requests: async (from: Date, to: Date, after: string, take: number) => (await prisma.salesReturnRequest.findMany({
    where: { ...requestsExpiredBetween(from, to), ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, salesOrder: { select: { branchId: true } } }, orderBy: { id: 'asc' }, take,
  })).map((row) => ({ id: row.id, branchId: row.salesOrder.branchId })),
  save: (data: Prisma.SyncWorkerStateUpdateInput) => prisma.syncWorkerState.update({ where: { id: 1 }, data }),
};
export type SalesReturnExpiryDependencies = typeof defaults;

/**
 * Phones keep posted returns and decided return requests for 90 days. Ones that
 * cross that line without changing would stay on the relay for ever, so once a
 * day the worker sends a delete for each that crossed since the last sweep. A
 * return still waiting for review, or a request still pending, is never matched.
 * The first sweep only records its cutoff: the snapshot sends nothing past the line.
 */
export async function expireSalesReturns(state: SyncWorkerState, relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  const cutoff = salesReturnCutoff(deps.now());
  const through = state.salesReturnExpiryThrough;
  if (!through) {
    await deps.save({ salesReturnExpiryThrough: cutoff });
    return;
  }
  if (cutoff.getTime() - through.getTime() < DAY) return;
  const sweep = async (read: (from: Date, to: Date, after: string, take: number) => Promise<{ id: string; branchId: string }[]>, records: (row: { id: string; branchId: string }) => Record<string, unknown>[]) => {
    let after = '';
    for (;;) {
      // Out of time: nothing is saved, so the next cycle repeats the whole sweep.
      if (Date.now() >= deadline) return false;
      const rows = await read(through, cutoff, after, BATCH);
      if (rows.length) await relay.request('/records', { pcSeq: state.lastPushedSeq, records: rows.flatMap((row) => records(row)) });
      if (rows.length < BATCH) return true;
      after = rows[rows.length - 1]!.id;
    }
  };
  const tombstone = (entity: string, row: { id: string; branchId: string }) => ({ entity, id: row.id, branchId: row.branchId, minRole: entity.endsWith('_all') ? 'ADMIN' : null, op: 'delete' });
  const done = await sweep(deps.returns, (row) => [tombstone('sales_return', row)])
    && await sweep(deps.requests, (row) => [tombstone('sales_return_request', row), tombstone('sales_return_request_all', row)]);
  if (done) await deps.save({ salesReturnExpiryThrough: cutoff });
}
