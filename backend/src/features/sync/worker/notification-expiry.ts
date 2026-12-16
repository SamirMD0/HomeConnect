import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { WorkerRelay } from './relay-client';
import { notificationCutoff } from '../../notifications/notifications.service';

const DAY = 86400000;
const BATCH = 250;
const defaults = {
  now: () => new Date(),
  page: (from: Date, to: Date, after: string, take: number) => prisma.userNotification.findMany({
    where: { createdAt: { gte: from, lt: to }, ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, userId: true }, orderBy: { id: 'asc' }, take,
  }),
  save: (data: Prisma.SyncWorkerStateUpdateInput) => prisma.syncWorkerState.update({ where: { id: 1 }, data }),
};
export type NotificationExpiryDependencies = typeof defaults;

/**
 * Phones keep a notification for 14 days (M8). Once a day the worker sends a delete for each
 * that crossed the line since the last sweep, so the relay and the phones do not keep them.
 * The first sweep only records its cutoff: the snapshot sends nothing already past the line.
 * Only a relay that keeps user records apart ever received them.
 */
export async function expireNotifications(state: SyncWorkerState, relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  if (!state.userRecordsSupported) return;
  const cutoff = notificationCutoff(deps.now());
  const through = state.notificationExpiryThrough;
  if (!through) {
    await deps.save({ notificationExpiryThrough: cutoff });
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
        { entity: 'notification', id: row.id, branchId: null, minRole: null, userId: row.userId, op: 'delete' })) });
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1]!.id;
  }
  await deps.save({ notificationExpiryThrough: cutoff });
}
