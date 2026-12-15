import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { WorkerRelay } from './relay-client';
import { printJobCutoff, printJobsClosedBetween } from '../print-job-records';

const DAY = 86400000;
const BATCH = 250;
const defaults = {
  now: () => new Date(),
  page: (from: Date, to: Date, after: string, take: number) => prisma.printJob.findMany({
    where: { ...printJobsClosedBetween(from, to), ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, branchId: true }, orderBy: { id: 'asc' }, take,
  }),
  save: (data: Prisma.SyncWorkerStateUpdateInput) => prisma.syncWorkerState.update({ where: { id: 1 }, data }),
};
export type PrintJobExpiryDependencies = typeof defaults;

/**
 * Phones keep a print request for 30 days after it was printed or dismissed. One that crosses that
 * line never changes again, so once a day the worker sends a delete for each that closed since the
 * last sweep and is now too old. A request still waiting is never matched. The first sweep only
 * records its cutoff: the snapshot sends nothing already past the line.
 */
export async function expirePrintJobs(state: SyncWorkerState, relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  const cutoff = printJobCutoff(deps.now());
  const through = state.printJobExpiryThrough;
  if (!through) {
    await deps.save({ printJobExpiryThrough: cutoff });
    return;
  }
  if (cutoff.getTime() - through.getTime() < DAY) return;
  let after = '';
  for (;;) {
    // Out of time: nothing is saved, so the next cycle repeats the whole sweep.
    if (Date.now() >= deadline) return;
    const rows = await deps.page(through, cutoff, after, BATCH);
    if (rows.length)
      await relay.request('/records', { pcSeq: state.lastPushedSeq, records: rows.map((row) => (
        { entity: 'print_job', id: row.id, branchId: row.branchId, minRole: null, op: 'delete' })) });
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1]!.id;
  }
  await deps.save({ printJobExpiryThrough: cutoff });
}
