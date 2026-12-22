import { PrismaClient, type SyncWorkerState, type Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { workerState } from './worker-settings';
import { decryptWorkerSecret } from './worker-secret';
import { onWorkerRequest } from './worker-control';
import { CycleExpired, RelayFailure, WorkerRelay } from './relay-client';
import { businessClock, isOpening, pushRecords, refreshCustomerDates } from './worker-push';
import { applyClaimedActions } from './worker-actions';
import { snapshotCursor, sourcePage, systemScope } from './worker-source';
import { readChanges } from '../sync-feed.service';
import { pushFigures, pushMoneyFigures } from './worker-figures';
import { syncAccounts } from './worker-phones';
import { InstallationIdError, NOT_MAIN_PC_MESSAGE } from './installation-id';
import { expireVouchers } from './voucher-expiry';
import { expireServiceJobs } from './service-job-expiry';
import { expireStockTransfers } from './stock-transfer-expiry';
import { expireSalesReturns } from './sales-return-expiry';
import { expirePrintJobs } from './print-job-expiry';
import { expireNotifications } from './notification-expiry';

/** The daily expiry sweeps: vouchers past 30 days, service jobs closed more than 90 days ago, notifications past 14 days. */
async function expireRecords(state: SyncWorkerState, relay: Pick<WorkerRelay, 'request'>, deadline: number) {
  await expireVouchers(state, relay, deadline);
  await expireServiceJobs(state, relay, deadline);
  await expireStockTransfers(state, relay, deadline);
  await expireSalesReturns(state, relay, deadline);
  await expirePrintJobs(state, relay, deadline);
  await expireNotifications(state, relay, deadline);
}

let lockClient: PrismaClient | undefined;
async function withWorkerLock(work: () => Promise<void>) {
  if (!lockClient) {
    // A separate one-connection pool keeps the network lease out of the counter's pool.
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('connection_limit', '1');
    lockClient = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  }
  await lockClient.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(74103, 2) AS locked`;
    if (rows[0]?.locked) await work();
  }, { timeout: 125000, maxWait: 1000 });
}

const defaults = {
  state: workerState, withLock: withWorkerLock,
  save: (data: Prisma.SyncWorkerStateUpdateInput, state?: SyncWorkerState) => prisma.syncWorkerState.updateMany({
    where: { id: 1, ...(state ? { enabled: true, relayUrl: state.relayUrl, workerSecretEncrypted: state.workerSecretEncrypted } : {}) }, data,
  }),
  users: syncAccounts, push: pushRecords, refresh: refreshCustomerDates, figures: pushFigures, moneyFigures: pushMoneyFigures, expire: expireRecords, apply: applyClaimedActions,
  relay: (state: SyncWorkerState, deadline: number) => new WorkerRelay(state.relayUrl!, decryptWorkerSecret(state.workerSecretEncrypted!), deadline),
};
export type SchedulerDependencies = typeof defaults;
export function syncInterval(state: SyncWorkerState, clock = businessClock()) {
  const start = state.openingStart.toISOString().slice(11, 16), end = state.openingEnd.toISOString().slice(11, 16);
  // Every relay call wakes the Neon free-plan database: 15 minutes by default.
  if (isOpening(start, end, clock)) return ([10, 15, 30].includes(state.syncMinutes) ? state.syncMinutes : 15) * 60000;
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const untilOpen = (minutes(start) - minutes(clock) + 1440) % 1440;
  return Math.min(60, untilOpen || 60) * 60000;
}

/** Another PC is the main one: ask the relay again no sooner than this. */
const REFUSED_RETRY_MS = 60 * 60000;
const refusedFor = (state: SyncWorkerState) => state.lastError === NOT_MAIN_PC_MESSAGE && state.lastCycleAt
  ? Math.max(0, state.lastCycleAt.getTime() + REFUSED_RETRY_MS - Date.now()) : 0;
const notMainPc = (error: unknown) => error instanceof RelayFailure && error.code === 'NOT_MAIN_PC';

export class SyncWorkerScheduler {
  private running = false;
  private stopped = true;
  private queued = false;
  private timer?: ReturnType<typeof setTimeout>;
  private failures = 0;
  constructor(private readonly deps = defaults) {}
  start() {
    if (process.env.HOSTED_MODE === 'true' || !this.stopped) return;
    this.stopped = false;
    onWorkerRequest(() => this.request());
    this.request();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    onWorkerRequest(() => {});
  }
  request() {
    if (this.stopped || process.env.HOSTED_MODE === 'true') return;
    clearTimeout(this.timer);
    if (this.running) { this.queued = true; return; }
    // The handler returns before any database/network work begins.
    setImmediate(() => void this.cycle());
  }
  /**
   * A phone sent something: apply it now, then send the changed records back,
   * without moving the regular cycle. Woken by the relay's wait signal.
   */
  quick() {
    if (this.stopped || process.env.HOSTED_MODE === 'true') return;
    // A running full cycle may have claimed before the action arrived: run again after it.
    if (this.running) { this.queuedQuick = true; return; }
    setImmediate(() => void this.quickCycle());
  }
  private queuedQuick = false;
  async quickCycle() {
    if (this.running || this.stopped || process.env.HOSTED_MODE === 'true') return;
    this.running = true;
    try {
      let state = await this.deps.state();
      if (!state.enabled || !state.relayUrl || !state.workerSecretEncrypted || refusedFor(state)) return;
      await this.deps.withLock(async () => {
        state = await this.deps.state();
        if (!state.enabled || !state.relayUrl || !state.workerSecretEncrypted) return;
        const config = state;
        const deadline = Date.now() + 60000;
        const save = async (data: Prisma.SyncWorkerStateUpdateInput) => {
          if ((await this.deps.save(data, config)).count === 0) throw new CycleExpired();
          return this.deps.state();
        };
        const relay = this.deps.relay(state, deadline);
        const moved = await this.deps.apply(relay, deadline - 15000);
        // The applied payment changed balances: send them while the phone waits.
        if (state.snapshotDone && Date.now() < deadline - 15000) {
          const sources = { cursor: snapshotCursor, page: sourcePage, scope: systemScope, save, feed: readChanges };
          await this.deps.push(state, relay, deadline - 10000, sources);
        }
        if (state.snapshotDone && moved?.length && Date.now() < deadline - 5000) await this.deps.moneyFigures(state, relay, moved, deadline - 5000);
      });
    } catch {
      // The regular cycle retries and reports errors; a quick pass stays silent.
    } finally {
      this.running = false;
      if (!this.stopped) {
        if (this.queued) { this.queued = false; this.request(); }
        else if (this.queuedQuick) { this.queuedQuick = false; this.quick(); }
      }
    }
  }
  async cycle() {
    if (this.running || this.stopped || process.env.HOSTED_MODE === 'true') return;
    this.running = true;
    let state: SyncWorkerState | undefined;
    let delay = 60000;
    try {
      state = await this.deps.state();
      if (!state.enabled || !state.relayUrl || !state.workerSecretEncrypted) { delay = 0; return; }
      // Edits and "Sync now" must not turn a refused PC's hourly retry into a stream.
      if (refusedFor(state)) { delay = refusedFor(state); return; }
      delay = syncInterval(state);
      await this.deps.withLock(async () => {
        // Re-read after the cross-process lock: another instance may have advanced.
        state = await this.deps.state();
        if (!state.enabled || !state.relayUrl || !state.workerSecretEncrypted) return;
        const config = state;
        const deadline = Date.now() + 120000;
        const save = async (data: Prisma.SyncWorkerStateUpdateInput) => {
          if ((await this.deps.save(data, config)).count === 0) throw new CycleExpired();
          return this.deps.state();
        };
        await save({ lastCycleAt: new Date() });
        const relay = this.deps.relay(state, deadline);
        const sources = { cursor: snapshotCursor, page: sourcePage, scope: systemScope, save, feed: readChanges };
        // Accounts first, so the phones' access is current before records and actions.
        // A failure here still lets the rest run, but the cycle is not a success.
        let usersFailure: { error: unknown } | undefined;
        try { await this.deps.users(state, relay, save); } catch (error) {
          if (notMainPc(error)) throw error;
          usersFailure = { error };
        }
        const caughtUp = await this.deps.push(state, relay, deadline - 25000, sources);
        state = await this.deps.state();
        if (!state.enabled || state.relayUrl !== config.relayUrl || state.workerSecretEncrypted !== config.workerSecretEncrypted) return;
        if (caughtUp && state.snapshotDone) await this.deps.refresh(state, relay, deadline - 15000, sources);
        if (caughtUp && state.snapshotDone && Date.now()<deadline-15000) await this.deps.figures(state,relay,deadline-15000);
        if (caughtUp && state.snapshotDone && Date.now()<deadline-15000) await this.deps.expire(state,relay,deadline-15000);
        const moved = Date.now() < deadline ? await this.deps.apply(relay, deadline) : [];
        // The funds box figures a phone payment changed go out now, not at the next 15-minute pass.
        if (caughtUp && state.snapshotDone && moved?.length && Date.now() < deadline - 5000) await this.deps.moneyFigures(state, relay, moved, deadline - 5000);
        if (usersFailure) throw usersFailure.error;
        await save({ ...(caughtUp ? { lastSuccessAt: new Date() } : {}), lastError: null });
        this.failures = 0;
      });
    } catch (error) {
      if (!(error instanceof CycleExpired)) {
        this.failures++;
        delay = notMainPc(error) ? REFUSED_RETRY_MS : Math.min(30 * 60000, 60000 * 2 ** Math.min(this.failures, 5));
        const message = notMainPc(error) ? NOT_MAIN_PC_MESSAGE
          : error instanceof InstallationIdError ? error.message
          : error instanceof RelayFailure && error.status === 401
          ? 'The relay rejected the worker secret. Check the saved secret in Settings.'
          : 'Cloud sync could not finish. It will retry automatically. Check the relay address and internet connection.';
        // Never persist raw exceptions: fetch/SQL errors may contain credentials or data.
        await this.deps.save({ lastError: message }, state).catch(() => {});
      }
    } finally {
      this.running = false;
      if (!this.stopped) {
        if (this.queued) { this.queued = false; this.request(); }
        else {
          if (delay > 0) {
            this.timer = setTimeout(() => this.request(), delay);
            this.timer.unref();
          }
          if (this.queuedQuick) { this.queuedQuick = false; this.quick(); }
        }
      }
    }
  }
}
export const syncWorker = new SyncWorkerScheduler();
