import { createHash } from 'node:crypto';
import type { Prisma, SyncWorkerState } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { todayInBusinessTimezone } from '../../financial';
import { REPORT_CATALOG } from '../../../../../shared/report-catalog';
import { type ReportFilters } from '../../../../../shared/report-request';
import { pcRead } from './pc-read';
import { readReport, REPORT_LIMIT } from './report-read';
import { businessClock, isOpening } from './worker-push';
import { saveProgress } from './worker-source';
import type { WorkerRelay } from './relay-client';
import { loadApprovals, loadMyCash, loadOwnerToday, loadTreasurySummary } from './treasury-figures';
import { isAdminOnlyEntity } from '../../../../../shared/admin-only-records';
interface Task {
  entity: 'dashboard' | 'receivables_summary' | 'report' | 'treasury_summary' | 'my_cash' | 'owner_today' | 'approvals';
  branchId: string;
  period?: string;
  reportId?: string;
  /** my_cash: the user it belongs to, read with their own role. */
  userId?: string;
}
/** A paired phone's user and branch (from the relay's device list). */
export interface CashOwner { userId: string; branchId: string }
interface Progress {
  seq: string;
  date: string;
  startedAt: string;
  index: number;
  tasks: Task[];
}
export interface FigureState {
  hashes: Record<string, string>;
  lastAt?: string;
  lastSeq?: string;
  lastDate?: string;
  run?: Progress;
}
const defaults = {
  now: () => new Date(),
  date: todayInBusinessTimezone,
  scope: async () => ({
    mode: 'all' as const,
    branchIds: (
      await prisma.branch.findMany({ where: { isActive: true }, select: { id: true } })
    ).map((row) => row.id),
  }),
  save: saveProgress,
  /** The saved figure state as it is now (the full pass may have moved on). */
  figureState: async () => (await prisma.syncWorkerState.findUnique({ where: { id: 1 }, select: { figureSnapshots: true } }))?.figureSnapshots,
  admin: () =>
    prisma.user.findFirst({
      where: { role: 'ADMIN', isActive: true, deletedAt: null },
      select: { id: true, role: true },
    }),
  read: pcRead,
  user: (id: string) =>
    prisma.user.findFirst({ where: { id, isActive: true, deletedAt: null }, select: { id: true, role: true } }),
  /** Users with an active paired phone, per branch of that phone. */
  owners: async (relay: Pick<WorkerRelay, 'request'>): Promise<CashOwner[]> => {
    const devices: { userId: string; branchIds: string[]; revokedAt: string | null }[] = await relay.request('/devices');
    return devices.filter((device) => !device.revokedAt).flatMap((device) =>
      device.branchIds.map((branchId) => ({ userId: device.userId, branchId })));
  },
};
export type FigureDependencies = typeof defaults;
export function snapshotId(name: string) {
  // RFC 4122 UUIDv5, using the URL namespace and a shop-local deterministic name.
  const bytes = createHash('sha1')
    .update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex'))
    .update(name)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function stableJson(value: unknown): string {
  const visit = (item: any, inMeta = false): any =>
    Array.isArray(item)
      ? item.map((value) => visit(value))
      : item && typeof item === 'object'
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .filter((key) => !inMeta || !['generatedAt', 'timestamp', 'cacheAgeMs'].includes(key))
              .map((key) => [key, visit(item[key], key === 'meta')])
          )
        : item;
  return JSON.stringify(visit(value, true));
}
/** `owners` is null when the relay cannot keep user records apart: then no funds box figures. */
export function figureTasks(branchIds: string[], reports = true, owners: CashOwner[] | null = null): Task[] {
  const seen = new Set<string>();
  const home: Task[] = [
    ...branchIds.flatMap((branchId) => [
      ...['today', 'week', 'month'].map((period) => ({
        entity: 'dashboard' as const,
        branchId,
        period,
      })),
      { entity: 'receivables_summary' as const, branchId },
      // The owner's money view needs the relay that M1's funds box needs.
      ...(owners ? [{ entity: 'treasury_summary' as const, branchId }, { entity: 'owner_today' as const, branchId }, { entity: 'approvals' as const, branchId }] : []),
    ]),
    ...(owners ?? [])
      .filter((owner) => branchIds.includes(owner.branchId))
      .filter((owner) => !seen.has(`${owner.userId}|${owner.branchId}`) && Boolean(seen.add(`${owner.userId}|${owner.branchId}`)))
      .map((owner) => ({ entity: 'my_cash' as const, branchId: owner.branchId, userId: owner.userId })),
  ];
  return reports
    ? [
        ...home,
        ...branchIds.flatMap<Task>((branchId) =>
          REPORT_CATALOG.flatMap<Task>((report) =>
            report.kind === 'rows'
              ? ['today', 'thisMonth'].map((period) => ({
                  entity: 'report' as const,
                  branchId,
                  reportId: report.id,
                  period,
                }))
              : report.kind.startsWith('legacy')
                ? [
                    {
                      entity: 'report' as const,
                      branchId,
                      reportId: report.id,
                      period: 'currentMonth',
                    },
                  ]
                : []
          )
        ),
      ]
    : home;
}
export async function loadFigure(task: Task, date: string, read: (path: string) => Promise<any>) {
  if (task.entity === 'my_cash') return loadMyCash(task.userId!, read);
  if (task.entity === 'treasury_summary') return loadTreasurySummary(read);
  if (task.entity === 'owner_today') return loadOwnerToday(read);
  if (task.entity === 'approvals') return loadApprovals(read);
  if (task.entity === 'dashboard')
    return read(`/dashboard/overview?range=${task.period}&includeArchived=false`);
  if (task.entity === 'receivables_summary') {
    const data = await read(
      '/receivables?onlyWithBalance=true&sortBy=outstanding&sortOrder=desc&page=1&limit=1'
    );
    return { summary: data.summary, tierCounts: data.tierCounts };
  }
  return readReport(
    task.reportId!,
    {
      period: task.period === 'currentMonth' ? 'thisMonth' : task.period,
      month: date.slice(0, 7),
    } as ReportFilters,
    read
  );
}
/** Figures per relay request. The relay allows the worker 120 requests a minute, and a
 * shop has about 58 figures per branch, so one request per figure hit that limit. */
export const FIGURE_BATCH = 20;
export async function pushFigures(
  state: SyncWorkerState,
  relay: Pick<WorkerRelay, 'request'>,
  deadline: number,
  deps = defaults,
  reports = true
) {
  const now = deps.now(),
    date = deps.date();
  let saved = { hashes: {}, ...(state.figureSnapshots as unknown as FigureState | undefined) };
  let run = saved.run?.date === date ? saved.run : undefined;
  if (!run) {
    const midnight = saved.lastDate !== date;
    const opening = isOpening(
      state.openingStart.toISOString().slice(11, 16),
      state.openingEnd.toISOString().slice(11, 16),
      businessClock(now)
    );
    if (
      !midnight &&
      (!opening ||
        saved.lastSeq === state.lastPushedSeq ||
        (saved.lastAt && now.getTime() - Date.parse(saved.lastAt) < 900000))
    )
      return;
    run = {
      date,
      seq: state.lastPushedSeq,
      startedAt: now.toISOString(),
      index: 0,
      tasks: figureTasks((await deps.scope()).branchIds, reports,
        state.userRecordsSupported ? await deps.owners(relay) : null),
    };
    saved = { ...saved, run };
    await deps.save({ figureSnapshots: saved as unknown as Prisma.InputJsonValue });
  }
  const admin = await deps.admin();
  if (!admin) return;
  // Progress and hashes are saved only after the relay acknowledges a batch, so work
  // cut off by the time budget is simply recomputed next cycle.
  let pending: { key: string; hash: string; record: Record<string, unknown> }[] = [];
  let index = run.index;
  const flush = async () => {
    if (pending.length) {
      await relay.request('/records', { pcSeq: state.lastPushedSeq, records: pending.map((item) => item.record) });
      for (const item of pending) saved.hashes[item.key] = item.hash;
      pending = [];
    }
    run = { ...run!, index };
    saved = { ...saved, run };
    await deps.save({ figureSnapshots: saved as unknown as Prisma.InputJsonValue });
  };
  while (index < run.tasks.length) {
    if (deps.now().getTime() >= deadline || deps.date() !== date) return;
    const task: Task = run.tasks[index];
    const key = [task.entity, task.branchId, task.reportId, task.period, task.userId].filter(Boolean).join('|');
    // A user's own figure is read as that user, with their real role (accountant included).
    const reader = task.userId ? await deps.user(task.userId) : admin;
    if (!reader) {
      index++;
      if (index % FIGURE_BATCH === 0 || index === run.tasks.length) await flush();
      continue;
    }
    const response = await loadFigure(task, date, (path) =>
      deps.read(path, task.branchId, reader, deadline)
    );
    if (deps.now().getTime() >= deadline) return;
    const value =
      task.entity === 'report' && Buffer.byteLength(JSON.stringify(response), 'utf8') > REPORT_LIMIT
        ? { tooLarge: true }
        : response;
    const hash = createHash('sha256')
      .update(stableJson({ businessDate: date, response: value, ...(task.userId ? { userRole: reader.role } : {}) }))
      .digest('hex');
    if (hash !== saved.hashes[key])
      pending.push({
        key,
        hash,
        record: {
          entity: task.entity,
          id: snapshotId(key),
          branchId: task.branchId,
          minRole: isAdminOnlyEntity(task.entity) ? 'ADMIN' : null,
          ...(task.userId ? { userId: task.userId } : {}),
          op: 'upsert',
          data: {
            ...task,
            // The relay pairs an accountant as EMPLOYEE; the phone reads the real role from its own figure.
            ...(task.userId ? { userRole: reader.role } : {}),
            businessDate: date,
            updatedAt: deps.now().toISOString(),
            response: value,
          },
        },
      });
    index++;
    if (pending.length >= FIGURE_BATCH || index % FIGURE_BATCH === 0 || index === run.tasks.length) await flush();
  }
  const { run: done, ...rest } = saved;
  await deps.save({
    figureSnapshots: {
      ...rest,
      lastDate: date,
      lastSeq: run.seq,
      lastAt: run.startedAt,
    } as unknown as Prisma.InputJsonValue,
  });
}

/** Phone actions that move money in or out of a funds box. */
export const MONEY_ACTIONS = new Set(['customer_payment.create', 'deposit.create', 'deposit.cancel', 'deposit.cancel_old', 'cheque.receive', 'sales_order.new_sale', 'sales_order.create',
  'supplier_payment.create', 'expense.create', 'treasury_handover.create', 'treasury_handover.confirm', 'treasury_handover.reject',
  'sales_return.create', 'sales_return.review', 'sales_return.reverse']);

/**
 * Right after the PC applies a phone's money action, the funds box figures it
 * changed are rebuilt and sent at once: the user's own cash (my_cash) and the
 * owner's branch view (treasury_summary). The regular figure pass runs at most
 * every 15 minutes, so without this a payment taken on a phone left the phone's
 * funds box unchanged for a quarter of an hour or more. Only figures whose
 * content changed are sent; the saved hashes stay in step with the full pass.
 */
export async function pushMoneyFigures(
  state: SyncWorkerState,
  relay: Pick<WorkerRelay, 'request'>,
  touched: CashOwner[],
  deadline: number,
  deps = defaults
) {
  // Funds box figures need a relay that keeps user records apart (M1).
  if (!state.userRecordsSupported || !touched.length) return;
  const admin = await deps.admin();
  if (!admin) return;
  const date = deps.date();
  const seen = new Set<string>();
  const tasks: Task[] = [];
  for (const owner of touched) {
    const mine = `my_cash|${owner.branchId}|${owner.userId}`;
    if (!seen.has(mine)) { seen.add(mine); tasks.push({ entity: 'my_cash', branchId: owner.branchId, userId: owner.userId }); }
    const branch = `treasury_summary|${owner.branchId}`;
    if (!seen.has(branch)) { seen.add(branch); tasks.push({ entity: 'treasury_summary', branchId: owner.branchId }); }
  }
  const hashes: Record<string, string> = {};
  const records: Record<string, unknown>[] = [];
  for (const task of tasks) {
    if (deps.now().getTime() >= deadline) break;
    const reader = task.userId ? await deps.user(task.userId) : admin;
    if (!reader) continue;
    const key = [task.entity, task.branchId, task.reportId, task.period, task.userId].filter(Boolean).join('|');
    const response = await loadFigure(task, date, (path) => deps.read(path, task.branchId, reader, deadline));
    const hash = createHash('sha256')
      .update(stableJson({ businessDate: date, response, ...(task.userId ? { userRole: reader.role } : {}) }))
      .digest('hex');
    const saved = (state.figureSnapshots as unknown as FigureState | undefined)?.hashes?.[key];
    if (hash === saved) continue;
    hashes[key] = hash;
    records.push({
      entity: task.entity, id: snapshotId(key), branchId: task.branchId,
      minRole: isAdminOnlyEntity(task.entity) ? 'ADMIN' : null,
      ...(task.userId ? { userId: task.userId } : {}),
      op: 'upsert',
      data: { ...task, ...(task.userId ? { userRole: reader.role } : {}), businessDate: date, updatedAt: deps.now().toISOString(), response },
    });
  }
  if (!records.length) return;
  await relay.request('/records', { pcSeq: state.lastPushedSeq, records });
  // Re-read before saving: the full pass may have saved its own progress meanwhile.
  const latest = ((await deps.figureState()) ?? state.figureSnapshots) as unknown as FigureState | undefined;
  await deps.save({ figureSnapshots: { ...latest, hashes: { ...(latest?.hashes ?? {}), ...hashes } } as unknown as Prisma.InputJsonValue });
}
