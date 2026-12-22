import { parseDeviceProfile, type CloudPairing } from './cloud-pairing';
import type { LocalDb } from './local-db';
import {
  applyRecords,
  pruneOrders,
  saveState,
  stateValue,
  wipeLocalDb,
  type CloudRecord,
} from './record-store';
import { OutboxSender, RelayRequestError } from './outbox-sender';
import { ownerKey, type PhotoFiles } from './outbox';
export interface SyncStatus {
  syncing: boolean;
  lastSyncAt: string | null;
  error: string | null;
}
interface Page {
  records: CloudRecord[];
  nextRev: string;
  hasMore: boolean;
  snapshotHorizon?: string;
}
const RelayError = RelayRequestError;
class Cancelled extends Error {}
const cursor = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+$/.test(value) && value.length <= 20;
export class SyncEngine {
  private flight: Promise<void> | null = null;
  private cancelled = false;
  private controller: AbortController | null = null;
  private first = true;
  private again = false;
  private networkFailures = 0;
  private retryAt = 0;
  getRetryAt = () => this.retryAt;
  private listeners = new Set<() => void>();
  private status: SyncStatus = { syncing: false, lastSyncAt: null, error: null };
  constructor(
    private readonly db: LocalDb,
    private pairing: CloudPairing,
    private readonly options: {
      fetch?: typeof fetch;
      now?: () => Date;
      onChanged?: () => void;
      onRevoked?: (message: string) => void;
      onBeforeUserChanged?: () => Promise<void>;
      onPairingChanged?: (pairing: CloudPairing) => Promise<void>;
      securityStatus?: (pairing: CloudPairing) => Promise<{ pinSet: boolean; lastUnlockAt: string | null }>;
      files?: PhotoFiles;
    } = {}
  ) {}
  getStatus = () => this.status;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(value: Partial<SyncStatus>) {
    this.status = { ...this.status, ...value };
    for (const listener of this.listeners) listener();
  }
  async restore() {
    this.publish({ lastSyncAt: await stateValue(this.db, 'lastSyncAt') });
  }
  sync = (fullCopy = false): Promise<void> => {
    if (this.cancelled) return Promise.resolve();
    if (this.flight) return this.flight;
    this.flight = (async () => {
      do {
        this.again = false;
        await this.run(fullCopy);
        fullCopy = false;
      } while (this.again && !this.cancelled);
    })().finally(() => {
      this.flight = null;
    });
    return this.flight;
  };
  request = (): Promise<void> => {
    if (this.flight) this.again = true;
    return this.sync();
  };
  /**
   * Ask the shop PC, through the relay, to send fresh data now instead of at
   * its next 15-minute cycle. Fire and forget: the next sync collects it.
   */
  askPcForFreshData = async (): Promise<boolean> => {
    if (this.cancelled) return false;
    try {
      const response = await (this.options.fetch ?? fetch)(`${this.pairing.relay}/relay/v1/device/refresh`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.pairing.token}`, 'Content-Type': 'application/json' },
        body: '{}',
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      return response.ok;
    } catch {
      return false;
    }
  };
  async stopAndWipe() {
    await this.stop();
    await wipeLocalDb(this.db);
    this.publish({ syncing: false, lastSyncAt: null, error: null });
  }
  async stop() {
    this.cancelled = true;
    this.controller?.abort();
    await this.flight?.catch(() => {});
  }
  private active() {
    if (this.cancelled) throw new Cancelled();
  }
  private async get(path: string, init?: RequestInit): Promise<any> {
    this.active();
    const controller = new AbortController();
    this.controller = controller;
    const timer = setTimeout(() => controller.abort(), this.first ? 75000 : 20000);
    this.first = false;
    try {
      const response = await (this.options.fetch ?? fetch)(
        `${this.pairing.relay}/relay/v1/device${path}`,
        {
          ...init,
          headers: { ...init?.headers, Authorization: `Bearer ${this.pairing.token}` },
          signal: controller.signal,
          redirect: 'error',
        }
      );
      const body = await response.json();
      this.active();
      if (!response.ok) throw new RelayError(response.status, body.code ?? body.error?.code);
      return body;
    } finally {
      clearTimeout(timer);
      if (this.controller === controller) this.controller = null;
    }
  }
  private async refreshProfile() {
    const profile = parseDeviceProfile(await this.get('/me'));
    if (!profile || profile.deviceId !== this.pairing.deviceId)
      throw new Error('Invalid device profile');
    const old = this.pairing;
    const branchesChanged =
      JSON.stringify([...old.branchIds].sort()) !== JSON.stringify([...profile.branchIds].sort());
    const userChanged = old.userId !== profile.userId;
    if (old.role === 'ADMIN' && profile.role !== 'ADMIN')
      await this.db.transaction(async (tx) => {
        await tx.exec(
          "DELETE FROM records WHERE min_role='ADMIN'; DELETE FROM staging_records WHERE min_role='ADMIN';"
        );
        await tx.exec(
          "UPDATE outbox SET result=NULL,local_status='refused',last_error='Only administrators can view reports.' WHERE type='report.request' AND archived=0 AND dismissed=0"
        );
      });
    if (userChanged) {
      await this.options.onBeforeUserChanged?.();
      this.active();
      await wipeLocalDb(this.db);
      await saveState(this.db, 'deviceId', profile.deviceId);
      this.publish({ lastSyncAt: null });
    }
    if (branchesChanged || userChanged || old.role !== profile.role) {
      await saveState(this.db, 'fullCopyInProgress', 'true');
      await saveState(
        this.db,
        'fullCopyReason',
        userChanged ? 'user' : branchesChanged ? 'branches' : 'role'
      );
    }
    if (
      branchesChanged ||
      userChanged ||
      old.role !== profile.role ||
      old.userName !== profile.userName ||
      old.accountRole !== profile.accountRole ||
      old.branchIds.some((id, index) => id !== profile.branchIds[index])
    ) {
      const next = { ...old, ...profile, accountRole: profile.accountRole };
      await this.options.onPairingChanged?.(next);
      this.active();
      this.pairing = next;
    }
  }
  private async page(after: string, fullCopy = false, horizon?: string, why?: string): Promise<Page> {
    const query = new URLSearchParams({ after, limit: '500' });
    if (fullCopy) query.set('fullCopy', 'true');
    // Diagnostics only: the relay ignores it; its request log shows it.
    if (why) query.set('why', why);
    if (horizon !== undefined) query.set('snapshotHorizon', horizon);
    const body = await this.get(`/records?${query}`);
    if (
      !Array.isArray(body.records) ||
      body.records.length > 500 ||
      !cursor(body.nextRev) ||
      typeof body.hasMore !== 'boolean' ||
      BigInt(body.nextRev) < BigInt(after) ||
      (body.hasMore && BigInt(body.nextRev) === BigInt(after)) ||
      (fullCopy && !cursor(body.snapshotHorizon))
    )
      throw new Error('Invalid relay page');
    for (const record of body.records) {
      if (
        !record ||
        typeof record.entity !== 'string' ||
        typeof record.id !== 'string' ||
        !cursor(record.rev) ||
        !['upsert', 'delete'].includes(record.op) ||
        (record.branchId !== null && typeof record.branchId !== 'string') ||
        (record.op === 'upsert' &&
          (!record.data || typeof record.data !== 'object' || Array.isArray(record.data)))
      )
        throw new Error('Invalid relay record');
    }
    return body;
  }
  private async fullCopy(why: string) {
    for (let restart = 0; restart < 3; restart++) {
      this.active();
      await this.db.transaction(async (tx) => {
        await tx.exec('DELETE FROM staging_records');
        await saveState(tx, 'fullCopyInProgress', 'true');
        await tx.exec("DELETE FROM sync_state WHERE key='snapshotHorizon'");
      });
      let after = '0',
        horizon: string | undefined;
      try {
        while (true) {
          const page = await this.page(
            after,
            true,
            horizon,
            after === '0' ? `${why}-${restart}` : undefined
          );
          this.active();
          if (horizon !== undefined && horizon !== page.snapshotHorizon)
            throw new RelayError(410, 'RESYNC_REQUIRED');
          horizon = page.snapshotHorizon!;
          await this.db.transaction(async (tx) => {
            await applyRecords(tx, 'staging_records', page.records);
            await saveState(tx, 'snapshotHorizon', horizon!);
          });
          after = page.nextRev;
          if (!page.hasMore) break;
        }
        this.active();
        await this.db.transaction(async (tx) => {
          await tx.exec(
            'DELETE FROM records; INSERT INTO records SELECT * FROM staging_records; DELETE FROM staging_records;'
          );
          await saveState(tx, 'cursor', after);
          await saveState(tx, 'fullCopyInProgress', 'false');
          await tx.exec("DELETE FROM sync_state WHERE key='fullCopyReason'");
        });
        this.options.onChanged?.();
        return;
      } catch (error) {
        if (!(error instanceof RelayError && error.status === 410)) throw error;
      }
    }
    throw new Error('Full copy keeps changing');
  }
  private async run(force: boolean) {
    this.first = true;
    this.publish({ syncing: true, error: null });
    try {
      await this.refreshProfile();
      if (this.options.securityStatus) await this.get('/status', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(await this.options.securityStatus(this.pairing)),
      });
      await new OutboxSender(
        this.db,
        ownerKey(this.pairing),
        (path, init) => this.get(path, init),
        { now: this.options.now, files: this.options.files }
      ).sync();
      this.active();
      const noCursor = !(await stateValue(this.db, 'cursor'));
      const unfinished = (await stateValue(this.db, 'fullCopyInProgress')) === 'true';
      if (force || noCursor || unfinished) {
        const tagged = await stateValue(this.db, 'fullCopyReason');
        await this.fullCopy(force ? 'forced' : (tagged ?? (noCursor ? 'no-cursor' : 'unfinished')));
      }
      let recoveries = 0;
      while (true) {
        const after = (await stateValue(this.db, 'cursor')) ?? '0';
        let page: Page;
        try {
          page = await this.page(after);
        } catch (error) {
          if (error instanceof RelayError && error.status === 410 && recoveries++ < 3) {
            await this.fullCopy('resync');
            continue;
          }
          throw error;
        }
        this.active();
        await this.db.transaction(async (tx) => {
          await applyRecords(tx, 'records', page.records);
          await saveState(tx, 'cursor', page.nextRev);
        });
        this.options.onChanged?.();
        if (!page.hasMore) break;
      }
      this.active();
      const now = (this.options.now ?? (() => new Date()))();
      await this.db.transaction(async (tx) => {
        await pruneOrders(tx, now);
        await saveState(tx, 'lastSyncAt', now.toISOString());
      });
      this.publish({ lastSyncAt: now.toISOString() });
      this.options.onChanged?.();
      this.networkFailures = 0;
      this.retryAt = 0;
    } catch (error) {
      if (error instanceof RelayError && error.status === 401) {
        this.cancelled = true;
        try {
          await wipeLocalDb(this.db);
        } finally {
          this.publish({
            lastSyncAt: null,
            error:
              error.code === 'DEVICE_REVOKED'
                ? 'This phone was removed by the shop.'
                : 'This phone was signed out. Sign in again.',
          });
          // Do not await a callback that may join this flight while clearing the session.
          this.options.onRevoked?.(this.status.error!);
        }
      } else if (!(error instanceof Cancelled) && !this.cancelled) {
        this.retryAt =
          (this.options.now ?? (() => new Date()))().getTime() +
          Math.min(1800000, 2000 * 2 ** Math.min(this.networkFailures++, 10));
        this.publish({
          error:
            'Could not sync. Your saved data is available. Check your internet connection and try again.',
        });
      }
    } finally {
      this.publish({ syncing: false });
    }
  }
}
