import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { WorkerRelay } from './relay-client';
import { VOUCHER_DAYS, voucherCutoff } from '../treasury-records';

const DAY = 86400000;
const BATCH = 500;
const defaults = {
  now: () => new Date(),
  page: (from: Date, to: Date, after: string, take: number) => prisma.treasuryVoucher.findMany({
    where: { createdAt: { gte: from, lt: to }, ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, branchId: true, createdById: true }, orderBy: { id: 'asc' }, take,
  }),
  save: (data: Prisma.SyncWorkerStateUpdateInput) => prisma.syncWorkerState.update({ where: { id: 1 }, data }),
};
export type VoucherExpiryDependencies = typeof defaults;

/**
 * Phones hold a user's vouchers for 30 days. A voucher that crosses that line without
 * changing would stay on the relay and phones for ever, so once a day the worker sends a
 * delete for each voucher created since the last sweep and now past the cutoff. Each
 * delete carries its owner, so the relay hands it to that user's phones only.
 */
export async function expireVouchers(state: SyncWorkerState, relay: Pick<WorkerRelay, 'request'>, deadline: number, deps = defaults) {
  if (!state.userRecordsSupported) return;
  const cutoff = voucherCutoff(deps.now());
  const through = state.voucherExpiryThrough;
  if (through && cutoff.getTime() - through.getTime() < DAY) return;
  // First sweep: a voucher reaches phones only while it is recent, so nothing
  // created more than one window before today's cutoff can be on the relay.
  const from = through ?? new Date(cutoff.getTime() - VOUCHER_DAYS * DAY);
  let after = '';
  for (;;) {
    // Out of time: nothing is saved, so the next cycle repeats the whole sweep.
    if (Date.now() >= deadline) return;
    const rows = await deps.page(from, cutoff, after, BATCH);
    if (rows.length)
      await relay.request('/records', { pcSeq: state.lastPushedSeq, records: rows.map((row) => ({
        entity: 'treasury_voucher', id: row.id, branchId: row.branchId, minRole: null, userId: row.createdById, op: 'delete',
      })) });
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1]!.id;
  }
  await deps.save({ voucherExpiryThrough: cutoff });
}
