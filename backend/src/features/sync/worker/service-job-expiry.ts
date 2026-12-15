import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { WorkerRelay } from './relay-client';
import { closedBetween, SERVICE_JOB_DAYS, serviceJobCutoff } from '../service-job-records';

const DAY = 86400000;
const BATCH = 500;
const defaults = {
  now: () => new Date(),
  page: (from: Date, to: Date, after: string, take: number) => prisma.serviceJob.findMany({
    where: { ...closedBetween(from, to), ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, branchId: true }, orderBy: { id: 'asc' }, take,
  }),
  save: (data: Prisma.SyncWorkerStateUpdateInput) => prisma.syncWorkerState.update({ where: { id: 1 }, data }),
};
export type ServiceJobExpiryDependencies = typeof defaults;

/**
 * Phones keep closed service jobs for 90 days after they closed. A closed job that
 * crosses that line without changing would stay on the relay and phones for ever,
 * so once a day the worker sends a delete for each job that closed since the last
 * sweep and is now past the cutoff. A job reopened since is open again and is not
 * matched (the sweep reads its current status).
 */
export async function expireServiceJobs(state: SyncWorkerState, relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  const cutoff = serviceJobCutoff(deps.now());
  const through = state.serviceJobExpiryThrough;
  if (through && cutoff.getTime() - through.getTime() < DAY) return;
  // First sweep: a closed job reaches phones only while it is recent, so nothing
  // closed more than one window before today's cutoff can be on the relay.
  const from = through ?? new Date(cutoff.getTime() - SERVICE_JOB_DAYS * DAY);
  let after = '';
  for (;;) {
    // Out of time: nothing is saved, so the next cycle repeats the whole sweep.
    if (Date.now() >= deadline) return;
    const rows = await deps.page(from, cutoff, after, BATCH);
    if (rows.length)
      await relay.request('/records', { pcSeq: state.lastPushedSeq, records: rows.map((row) => ({
        entity: 'service_job', id: row.id, branchId: row.branchId, minRole: null, op: 'delete',
      })) });
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1]!.id;
  }
  await deps.save({ serviceJobExpiryThrough: cutoff });
}
