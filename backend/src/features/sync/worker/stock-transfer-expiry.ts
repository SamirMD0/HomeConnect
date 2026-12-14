import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { WorkerRelay } from './relay-client';
import { stockTransferCutoff, transfersClosedBetween } from '../stock-transfer-records';

const DAY = 86400000;
const BATCH = 250;
const defaults = {
  now: () => new Date(),
  page: (from: Date, to: Date, after: string, take: number) => prisma.stockTransfer.findMany({
    where: { ...transfersClosedBetween(from, to), ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, fromBranchId: true, toBranchId: true }, orderBy: { id: 'asc' }, take,
  }),
  save: (data: Prisma.SyncWorkerStateUpdateInput) => prisma.syncWorkerState.update({ where: { id: 1 }, data }),
};
export type StockTransferExpiryDependencies = typeof defaults;

/**
 * Phones keep received and cancelled transfers for 90 days. One that crosses that
 * line never changes again, so once a day the worker sends a delete, to both
 * branches, for each transfer that closed since the last sweep and is now too old.
 */
export async function expireStockTransfers(state: SyncWorkerState, relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  const cutoff = stockTransferCutoff(deps.now());
  const through = state.stockTransferExpiryThrough;
  // The first sweep has nothing to delete: the snapshot sends no transfer already past the line.
  if (!through) {
    await deps.save({ stockTransferExpiryThrough: cutoff });
    return;
  }
  if (cutoff.getTime() - through.getTime() < DAY) return;
  let after = '';
  for (;;) {
    // Out of time: nothing is saved, so the next cycle repeats the whole sweep.
    if (Date.now() >= deadline) return;
    const rows = await deps.page(through, cutoff, after, BATCH);
    if (rows.length)
      await relay.request('/records', { pcSeq: state.lastPushedSeq, records: rows.flatMap((row) => [
        { entity: 'stock_transfer_out', id: row.id, branchId: row.fromBranchId, minRole: null, op: 'delete' },
        { entity: 'stock_transfer_in', id: row.id, branchId: row.toBranchId, minRole: null, op: 'delete' },
      ]) });
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1]!.id;
  }
  await deps.save({ stockTransferExpiryThrough: cutoff });
}
