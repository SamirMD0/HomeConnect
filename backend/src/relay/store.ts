import { deviceStockProjection, projectCostVisibility, withoutAccountingFields } from '../../../shared/branch-stock-projection';
import { Prisma, type RelayClient, type RelayDevice, type RelayOutbox, type RelayUser } from './client';
import { RelayError } from './errors';
import { credentialChange } from './credentials';
import type { UserCipher } from './user-crypto';
import { estimateUsage } from './usage-estimate';
import { ADMIN_ONLY_ENTITIES, isAdminOnlyEntity } from '../../../shared/admin-only-records';
import type { AccountInput, ActionInput, DeviceInput, RecordsInput, ResultInput } from './inputs';

/** One records page stays under ~1.75 MB (relay body limit 2 MB). */
const PAGE_BYTES = 1792 * 1024;
export const CODE_MAX_TRIES = 5;
/** JSON keys, ids and revision around each record's data. */
const RECORD_OVERHEAD_BYTES = 256;
const json = (value: Prisma.JsonValue) => value === null ? Prisma.JsonNull : value;
export const devicePublic = {
  pinSet: true, lastUnlockAt: true,
  id: true, userId: true, userName: true, role: true, branchIds: true, name: true,
  createdAt: true, lastSeenAt: true, revokedAt: true,
} satisfies Prisma.RelayDeviceSelect;

export interface RequestUsage {
  bytesIn: number;
  bytesOut: number;
  recordsWritten: number;
  actionsReceived: number;
}

/** A paired phone with the access it has now, not only what it had when paired. */
export type LiveDevice = RelayDevice & { accountRole: string; accountInactive: boolean };

interface NewDevice { id: string; name: string; tokenSha256: string }
/** The phone's row for a sign-in, and the answer it gets (today's QR fields without the address). */
async function createDevice(tx: Prisma.TransactionClient, account: RelayUser, device: NewDevice) {
  const role = account.role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE';
  await tx.relayDevice.create({ data: { ...device, userId: account.id, userName: account.fullName,
    role, branchIds: account.branchIds, via: 'LOGIN' } });
  return { deviceId: device.id, userId: account.id, userName: account.fullName, role,
    branchIds: account.branchIds, username: account.username, accountRole: account.role };
}

interface LiveAccount { role: string; fullName: string; branchIds: string[] }
/** The relay and installed phones know two roles; an accountant sees what an employee sees. */
const overlay = <T extends { userName: string; role: string; branchIds: string[] }>(device: T, account: LiveAccount) => ({
  ...device, userName: account.fullName, role: account.role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE', branchIds: account.branchIds,
});

export class RelayStore {
  constructor(private readonly db: RelayClient) {}
  deviceStatus(id: string, input: { pinSet: boolean; lastUnlockAt: string | null }) {
    return this.db.relayDevice.updateMany({
      where: { id, revokedAt: null },
      data: { pinSet: input.pinSet, lastUnlockAt: input.lastUnlockAt ? new Date(input.lastUnlockAt) : null },
    });
  }

  /**
   * The phone and its live account in one query. Until the PC has sent an account
   * list, the copy made at pairing answers.
   */
  async findDevice(tokenSha256: string): Promise<LiveDevice | null> {
    const [row] = await this.db.$queryRaw<Array<RelayDevice & { synced: boolean; accountActive: boolean | null;
      liveRole: string | null; liveName: string | null; liveBranches: string[] | null }>>`
      SELECT d.id, d.user_id AS "userId", d.user_name AS "userName", d.role, d.branch_ids AS "branchIds", d.name,
        d.token_sha256 AS "tokenSha256", d.created_at AS "createdAt", d.last_seen_at AS "lastSeenAt",
        d.revoked_at AS "revokedAt", d.pin_set AS "pinSet", d.last_unlock_at AS "lastUnlockAt", d.via, d.announced_at AS "announcedAt",
        w.users_synced_at IS NOT NULL AS synced, u.active AS "accountActive", u.role AS "liveRole",
        u.full_name AS "liveName", u.branch_ids AS "liveBranches"
      FROM relay_devices d
      LEFT JOIN relay_users u ON u.id = d.user_id
      LEFT JOIN relay_worker w ON w.id = 1
      WHERE d.token_sha256 = ${tokenSha256}`;
    if (!row) return null;
    const { synced, accountActive, liveRole, liveName, liveBranches, ...device } = row;
    if (!synced) return { ...device, accountRole: device.role, accountInactive: false };
    if (!accountActive) return { ...device, accountRole: device.role, accountInactive: true };
    const account = { role: liveRole!, fullName: liveName!, branchIds: liveBranches! };
    return { ...overlay(device, account), accountRole: account.role, accountInactive: false };
  }

  /** Replaces the account list with the PC's complete one; unchanged rows are not rewritten. */
  replaceUsers(users: AccountInput[], cipher?: UserCipher) {
    // Plain hashes never become a query parameter: a database error could echo it.
    const profiles = users.map(({ id, username, fullName, role, branchIds, active }) =>
      ({ id, username, fullName, role, branchIds, active }));
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74104, 1)`;
      const ids = users.map(user => user.id);
      // A missing account also gives up its username, so a new account can take it.
      await tx.$executeRaw`UPDATE relay_users SET active = false, username = 'removed:' || id::text, updated_at = now(),
          password_enc = NULL, code_enc = NULL, code_expires_at = NULL, credential_pending = false
        WHERE NOT (id = ANY(${ids}::uuid[])) AND (active OR username <> 'removed:' || id::text)`;
      await tx.$executeRaw`INSERT INTO relay_users AS r (id, username, full_name, role, branch_ids, active)
        SELECT x.id::uuid, x.username, x."fullName", x.role,
          ARRAY(SELECT jsonb_array_elements_text(x."branchIds")::uuid), x.active
        FROM jsonb_to_recordset(${JSON.stringify(profiles)}::jsonb)
          AS x(id text, username text, "fullName" text, role text, "branchIds" jsonb, active boolean)
        ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, full_name = EXCLUDED.full_name,
          role = EXCLUDED.role, branch_ids = EXCLUDED.branch_ids, active = EXCLUDED.active, updated_at = now()
        WHERE (r.username, r.full_name, r.role, r.branch_ids, r.active) IS DISTINCT FROM
          (EXCLUDED.username, EXCLUDED.full_name, EXCLUDED.role, EXCLUDED.branch_ids, EXCLUDED.active)`;
      const sent = cipher ? users.filter(user => user.credentialVersion !== undefined) : [];
      if (sent.length) {
        // Locked, so a phone using a code at the same moment waits for this list.
        await tx.$executeRaw`SELECT 1 FROM relay_users WHERE id = ANY(${sent.map(user => user.id)}::uuid[]) FOR UPDATE`;
        const rows = new Map((await tx.relayUser.findMany({ where: { id: { in: sent.map(user => user.id) } } }))
          .map(row => [row.id, row]));
        for (const account of sent) {
          const change = credentialChange(rows.get(account.id)!, account, cipher!);
          if (change) await tx.relayUser.update({ where: { id: account.id }, data: change });
        }
      }
      await tx.relayWorker.update({ where: { id: 1 }, data: { usersSyncedAt: new Date() } });
      return { stored: users.length };
    }, { timeout: 30000 });
  }

  /** What waits for the PC: phone passwords, cancelled codes and new phones. */
  async pendingForPc(cipher?: UserCipher) {
    const users = await this.db.relayUser.findMany({
      where: { active: true, OR: [{ credentialPending: true }, { codeEnc: { not: null }, codeAttempts: { gte: CODE_MAX_TRIES } }] },
    });
    const passwords = users.flatMap(user => {
      const hash = user.credentialPending ? cipher?.decrypt(user.passwordEnc, user.id, 'password') : null;
      return hash ? [{ id: user.id, version: user.credentialVersion, hash }] : [];
    });
    const cancelledCodes = users.filter(user => user.codeEnc && user.codeAttempts >= CODE_MAX_TRIES)
      .map(user => ({ id: user.id, version: user.credentialVersion }));
    const newDevices = await this.db.relayDevice.findMany({
      where: { via: 'LOGIN', announcedAt: null }, orderBy: { createdAt: 'asc' }, take: 200,
      select: { id: true, userId: true, name: true, createdAt: true },
    });
    return { keyId: cipher?.keyId ?? null, passwords, cancelledCodes, newDevices };
  }

  async announced(ids: string[]) {
    await this.db.relayDevice.updateMany({ where: { id: { in: ids }, announcedAt: null }, data: { announcedAt: new Date() } });
    return { ok: true };
  }

  async accountsSynced() {
    const state = await this.db.relayWorker.findUnique({ where: { id: 1 }, select: { usersSyncedAt: true } });
    return Boolean(state?.usersSyncedAt);
  }

  accountByUsername(username: string) {
    return this.db.relayUser.findUnique({ where: { username } });
  }

  /** One statement, so tries arriving together are all counted. */
  loginFailed(id: string, now: Date) {
    return this.db.$executeRaw`UPDATE relay_users SET failed_logins = failed_logins + 1,
      locked_until = CASE WHEN failed_logins >= 4
        THEN ${now}::timestamptz + LEAST(power(2, LEAST(failed_logins - 4, 4)), 15) * interval '1 minute'
        ELSE locked_until END
      WHERE id = ${id}::uuid`;
  }

  loginSucceeded(id: string) {
    return this.db.relayUser.updateMany({
      where: { id, OR: [{ failedLogins: { gt: 0 } }, { lockedUntil: { not: null } }] },
      data: { failedLogins: 0, lockedUntil: null },
    });
  }

  /** Null if the account changed since the password was checked. */
  createLoginDevice(account: RelayUser, device: NewDevice) {
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT 1 FROM relay_users WHERE id = ${account.id}::uuid FOR UPDATE`;
      const live = await tx.relayUser.findFirst({ where: { id: account.id, active: true,
        credentialVersion: account.credentialVersion, passwordEnc: account.passwordEnc } });
      return live ? createDevice(tx, live, device) : null;
    });
  }

  /** Counts one code try; null when there is no usable code to compare. */
  async countCodeTry(username: string, now: Date) {
    const rows = await this.db.$queryRaw<Array<{ id: string }>>`UPDATE relay_users SET code_attempts = code_attempts + 1
      WHERE username = ${username} AND active AND code_enc IS NOT NULL AND code_attempts < ${CODE_MAX_TRIES}
        AND code_expires_at > ${now}::timestamptz
      RETURNING id`;
    return rows[0] ? this.db.relayUser.findUnique({ where: { id: rows[0].id } }) : null;
  }

  /** Saves the password, uses up the code and signs the phone in; null if it was used or replaced meanwhile. */
  activateDevice(account: RelayUser, passwordEnc: string, device: NewDevice) {
    return this.db.$transaction(async tx => {
      const saved = await tx.relayUser.updateMany({
        where: { id: account.id, active: true, credentialVersion: account.credentialVersion, codeEnc: account.codeEnc },
        data: { passwordEnc, codeEnc: null, codeExpiresAt: null, codeAttempts: 0, credentialPending: true,
          failedLogins: 0, lockedUntil: null, updatedAt: new Date() },
      });
      if (!saved.count) return null;
      return createDevice(tx, await tx.relayUser.findUniqueOrThrow({ where: { id: account.id } }), device);
    });
  }

  touchDevice(id: string, now: Date) {
    return this.db.relayDevice.updateMany({
      where: { id, revokedAt: null, OR: [{ lastSeenAt: null }, { lastSeenAt: { lte: new Date(now.getTime() - 60000) } }] },
      data: { lastSeenAt: now },
    });
  }

  touchWorker(now: Date) {
    return this.db.relayWorker.update({ where: { id: 1 }, data: { lastSeenAt: now } });
  }

  async installationId() {
    const state = await this.db.relayWorker.findUniqueOrThrow({ where: { id: 1 }, select: { installationId: true } });
    return state.installationId;
  }

  /** Binds only if no PC is bound yet; returns whichever id is bound afterwards. */
  async bindInstallation(id: string) {
    await this.db.relayWorker.updateMany({ where: { id: 1, installationId: null }, data: { installationId: id } });
    return this.installationId();
  }

  async claimInstallation(id: string) {
    await this.db.relayWorker.update({ where: { id: 1 }, data: { installationId: id } });
  }

  async workerState() {
    const state = await this.db.relayWorker.findUniqueOrThrow({ where: { id: 1 } });
    return { lastPcSeq: state.lastPcSeq, lastSeenAt: state.lastSeenAt };
  }

  writeRecords(input: RecordsInput) {
    return this.db.$transaction(async tx => {
      // Serializes worker batches before any revision is allocated.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74104, 1)`;
      const state = await tx.relayWorker.findUniqueOrThrow({ where: { id: 1 } });
      if (state.snapshotId) throw new RelayError(409, 'SNAPSHOT_IN_PROGRESS', 'Finish the snapshot first.');
      if (BigInt(input.pcSeq) < BigInt(state.lastPcSeq)) {
        throw new RelayError(409, 'STALE_PC_CURSOR', 'The relay already holds a newer PC cursor.');
      }
      for (const record of input.records) {
        const data = {
          minRole: isAdminOnlyEntity(record.entity)?'ADMIN':record.minRole ?? null,
          branchId: record.branchId, op: record.op, pcSeq: input.pcSeq,
          data: record.op === 'delete' ? Prisma.DbNull : json(record.data!),
        };
        // A tombstone without its owner keeps the owner it had.
        const owner = record.userId ? { userId: record.userId } : {};
        await tx.relayRecord.upsert({
          where: { entity_entityId: { entity: record.entity, entityId: record.id } },
          create: { entity: record.entity, entityId: record.id, ...data, userId: record.userId ?? null }, update: { ...data, ...owner },
        });
      }
      await tx.relayWorker.update({ where: { id: 1 }, data: { lastPcSeq: input.pcSeq, lastSeenAt: new Date() } });
      return { stored: input.records.length, lastPcSeq: input.pcSeq };
    }, { timeout: 30000 });
  }

  beginSnapshot(input: { snapshotId: string; pcSeq: string; expectedPcSeq: string }) {
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74104, 1)`;
      const state = await tx.relayWorker.findUniqueOrThrow({ where: { id: 1 } });
      if (state.completedSnapshotId === input.snapshotId) return { completed: true };
      if (state.snapshotId === input.snapshotId) return { completed: false };
      if (state.lastPcSeq !== input.expectedPcSeq) throw new RelayError(409, 'SNAPSHOT_CONFLICT', 'Restart the snapshot.');
      await tx.relaySnapshotRecord.deleteMany({});
      await tx.relayWorker.update({ where: { id: 1 }, data: { snapshotId: input.snapshotId, snapshotPcSeq: input.pcSeq } });
      return { completed: false };
    });
  }

  snapshotPage(input: { snapshotId: string; records: RecordsInput['records'] }) {
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74104, 1)`;
      const state = await tx.relayWorker.findUniqueOrThrow({ where: { id: 1 } });
      if (state.snapshotId !== input.snapshotId) throw new RelayError(409, 'SNAPSHOT_CONFLICT', 'Restart the snapshot.');
      const records = JSON.stringify(input.records);
      await tx.$executeRaw`INSERT INTO relay_snapshot_records (snapshot_id, entity, entity_id, branch_id, min_role, user_id, op, data)
        SELECT ${input.snapshotId}::uuid, x.entity, x.id::uuid, x."branchId"::uuid, CASE WHEN x.entity = ANY(${[...ADMIN_ONLY_ENTITIES]}::text[]) THEN 'ADMIN' ELSE x."minRole" END, x."userId"::uuid, x.op,
          CASE WHEN x.op = 'delete' THEN NULL ELSE x.data END
        FROM jsonb_to_recordset(${records}::jsonb) AS x(entity text, id text, "branchId" text, "minRole" text, "userId" text, op text, data jsonb)
        ON CONFLICT (snapshot_id, entity, entity_id) DO UPDATE SET branch_id = EXCLUDED.branch_id, min_role = EXCLUDED.min_role, user_id = EXCLUDED.user_id, op = EXCLUDED.op, data = EXCLUDED.data`;
      return { stored: input.records.length };
    });
  }

  finishSnapshot(snapshotId: string) {
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74104, 1)`;
      const state = await tx.relayWorker.findUniqueOrThrow({ where: { id: 1 } });
      if (state.completedSnapshotId === snapshotId) return { completed: true };
      if (state.snapshotId !== snapshotId || state.snapshotPcSeq === null) throw new RelayError(409, 'SNAPSHOT_CONFLICT', 'Restart the snapshot.');
      // Old records remain readable until this transaction publishes every page.
      await tx.$executeRaw`UPDATE relay_records r SET op = 'delete', data = NULL, pc_seq = ${state.snapshotPcSeq}
        WHERE r.op <> 'delete' AND NOT EXISTS (SELECT 1 FROM relay_snapshot_records s
          WHERE s.snapshot_id = ${snapshotId}::uuid AND s.entity = r.entity AND s.entity_id = r.entity_id)`;
      await tx.$executeRaw`INSERT INTO relay_records (entity, entity_id, branch_id, min_role, user_id, op, data, pc_seq)
        SELECT entity, entity_id, branch_id, min_role, user_id, op, data, ${state.snapshotPcSeq} FROM relay_snapshot_records
        WHERE snapshot_id = ${snapshotId}::uuid ORDER BY entity, entity_id
        ON CONFLICT (entity, entity_id) DO UPDATE SET branch_id = EXCLUDED.branch_id, op = EXCLUDED.op,
          min_role = EXCLUDED.min_role, user_id = COALESCE(EXCLUDED.user_id, relay_records.user_id), data = EXCLUDED.data, pc_seq = EXCLUDED.pc_seq`;
      await tx.relayWorker.update({ where: { id: 1 }, data: { lastPcSeq: state.snapshotPcSeq,
        snapshotId: null, snapshotPcSeq: null, completedSnapshotId: snapshotId, lastSeenAt: new Date() } });
      await tx.relaySnapshotRecord.deleteMany({ where: { snapshotId } });
      return { completed: true };
    }, { timeout: 30000 });
  }

  /**
   * `userId` is the paired phone's user. A user-scoped record reaches only that
   * user's phones; a reader without a user never receives one.
   */
  async readRecords(branchIds: string[], after: string, limit: number, options: { fullCopy?: boolean; snapshotHorizon?: string; role?: string; userId?: string } = {}) {
    const reader = options.userId ?? null;
    const page = await this.db.$transaction(async tx => {
      const state = await tx.relayWorker.findUniqueOrThrow({ where: { id: 1 }, select: { prunedThroughRev: true } });
      const revision = BigInt(after);
      const invalidSnapshot = options.fullCopy && revision > 0n &&
        (options.snapshotHorizon === undefined || BigInt(options.snapshotHorizon) !== state.prunedThroughRev);
      if (invalidSnapshot || (!options.fullCopy && revision > 0n && revision < state.prunedThroughRev)) {
        throw new RelayError(410, 'RESYNC_REQUIRED', 'Start a full copy from revision zero.');
      }
      const scope = { OR: [
        { branchId: null }, { branchId: { in: branchIds } }, { previousBranchIds: { hasSome: branchIds } },
      ], AND: [{ OR: [{ userId: null }, ...(reader ? [{ userId: reader }] : [])] }] };
      // Sizes first, so a page can hold up to `limit` small records while a
      // few large reports still never load more than one page's worth into
      // memory. (A fixed 25-record cap made a full copy take ~100 round trips.)
      const sized = await tx.$queryRaw<{ rev: bigint; size: number | bigint | null }[]>`
        SELECT rev, octet_length(data::text) AS size FROM relay_records
        WHERE rev > ${BigInt(after)} AND (branch_id IS NULL OR branch_id = ANY(${branchIds}::uuid[])
          OR previous_branch_ids && ${branchIds}::uuid[])
          AND (user_id IS NULL OR user_id = ${reader}::uuid)
        ORDER BY rev ASC LIMIT ${limit + 1}`;
      let budget = 0, count = 0;
      for (const row of sized.slice(0, limit)) {
        const size = Number(row.size ?? 0) + RECORD_OVERHEAD_BYTES;
        if (count > 0 && budget + size > PAGE_BYTES) break;
        budget += size;
        count++;
      }
      const rows = count === 0 ? [] : await tx.relayRecord.findMany({
        where: { rev: { gt: BigInt(after), lte: sized[count - 1].rev }, ...scope },
        orderBy: { rev: 'asc' }, take: count,
      });
      return { rows, more: sized.length > count, horizon: state.prunedThroughRev };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const { rows, more, horizon } = page;
    const records=[];let bytes=0;
    for(const {entityId,previousBranchIds,userId,...row} of rows){
      // Never another user's record, not even as a tombstone.
      if(userId!=null&&userId!==reader)continue;
      const visible=(row.branchId===null||branchIds.includes(row.branchId))&&(row.minRole!=='ADMIN'||options.role==='ADMIN');
      const record={...row,id:entityId,rev:row.rev.toString(),op:visible?row.op:'delete',data:visible?withoutAccountingFields(row.entity==='product'?deviceStockProjection(row.data,branchIds,options.role??'EMPLOYEE'):projectCostVisibility(row.data,options.role)):null};
      const size=Buffer.byteLength(JSON.stringify(record),'utf8');
      if(records.length>=limit||records.length>0&&bytes+size>PAGE_BYTES)break;
      records.push(record);bytes+=size;
    }
    const hasMore = more || rows.length > records.length;
    const lastRev = BigInt(records.at(-1)?.rev ?? after);
    // A completed full copy can advance over pruned revisions without skipping
    // any remaining visible records, even if its newest live row is older.
    const nextRev = !hasMore && horizon > lastRev ? horizon : lastRev;
    return {
      records,
      nextRev: nextRev.toString(), hasMore,
      ...(options.fullCopy ? { snapshotHorizon: horizon.toString() } : {}),
    };
  }

  claim(limit: number) {
    return this.db.$queryRaw<Array<RelayOutbox & { hasBlob: boolean }>>`
      WITH candidates AS (
        SELECT id FROM relay_outbox
        WHERE status = 'pending' OR (status = 'claimed' AND claimed_at < now() - interval '5 minutes')
        ORDER BY received_at, id FOR UPDATE SKIP LOCKED LIMIT ${limit}
      )
      UPDATE relay_outbox o SET status = 'claimed', claimed_at = now(), attempts = attempts + 1
      WHERE o.id IN (SELECT id FROM candidates)
      RETURNING o.id, o.device_id AS "deviceId", o.user_id AS "userId", o.branch_id AS "branchId",
        o.type, o.payload, o.created_at AS "createdAt", o.received_at AS "receivedAt", o.status,
        o.claimed_at AS "claimedAt", o.attempts, o.result, o.resolved_at AS "resolvedAt",
        o.photo_mime AS "photoMime", o.photo_size AS "photoSize",
        EXISTS (SELECT 1 FROM relay_blobs b WHERE b.outbox_id = o.id) AS "hasBlob"`;
  }

  async getBlob(id: string) {
    const blob = await this.db.relayBlob.findUnique({ where: { outboxId: id }, select: { mime: true, bytes: true } });
    if (!blob) throw new RelayError(404, 'NOT_FOUND', 'Photo not found.');
    return blob;
  }

  saveResult(id: string, input: ResultInput) {
    return this.db.$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<{ status: string }>>`SELECT status FROM relay_outbox WHERE id = ${id}::uuid FOR UPDATE`;
      if (!rows[0]) throw new RelayError(404, 'NOT_FOUND', 'Action not found.');
      if (['applied', 'refused', 'failed'].includes(rows[0].status)) {
        if (rows[0].status !== input.status) throw new RelayError(409, 'RESULT_CONFLICT', 'Action already has a different final status.');
      } else {
        await tx.relayOutbox.update({ where: { id }, data: { status: input.status, result: json(input.result), resolvedAt: new Date() } });
      }
      if (input.status === 'applied' || input.status === 'refused') await tx.relayBlob.deleteMany({ where: { outboxId: id } });
      return tx.relayOutbox.findUniqueOrThrow({ where: { id }, select: { id: true, status: true, result: true, resolvedAt: true } });
    });
  }

  registerDevice(input: DeviceInput) {
    const data = { ...input, role: input.role ?? 'EMPLOYEE' };
    return this.db.relayDevice.upsert({ where: { id: input.id }, create: data, update: data, select: devicePublic });
  }

  async revokeDevice(id: string) {
    const result = await this.db.relayDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count && !await this.db.relayDevice.findUnique({ where: { id }, select: { id: true } })) {
      throw new RelayError(404, 'NOT_FOUND', 'Device not found.');
    }
    return { id, revoked: true };
  }

  /**
   * Removes a revoked phone and its finished actions. A phone whose actions still wait
   * for the PC keeps them: deleting it would lose work the shop has not received.
   */
  async deleteDevice(id: string) {
    return this.db.$transaction(async (tx) => {
      const device = await tx.relayDevice.findUnique({ where: { id }, select: { revokedAt: true } });
      if (!device) throw new RelayError(404, 'DEVICE_NOT_FOUND', 'Device not found.');
      if (!device.revokedAt) throw new RelayError(409, 'DEVICE_NOT_REVOKED', 'Revoke this phone before deleting it.');
      const waiting = await tx.relayOutbox.count({
        where: { deviceId: id, status: { in: ['awaiting_photo', 'pending', 'claimed'] } },
      });
      if (waiting) {
        throw new RelayError(409, 'DEVICE_HAS_WAITING_ACTIONS', 'This phone still has actions waiting for the PC.');
      }
      // Photos are removed with their actions (cascade).
      const actions = await tx.relayOutbox.deleteMany({ where: { deviceId: id } });
      await tx.relayDevice.delete({ where: { id } });
      return { id, deleted: true, actionsRemoved: actions.count };
    });
  }

  async devices() {
    const devices = await this.db.relayDevice.findMany({ select: devicePublic, orderBy: { createdAt: 'desc' } });
    const state = await this.db.relayWorker.findUniqueOrThrow({ where: { id: 1 }, select: { usersSyncedAt: true } });
    if (!state.usersSyncedAt) return devices;
    const accounts = new Map((await this.db.relayUser.findMany()).map(account => [account.id, account]));
    return devices.map(device => {
      const account = accounts.get(device.userId);
      return account?.active ? overlay(device, account) : device;
    });
  }

  enqueue(device: RelayDevice, input: ActionInput) {
    return this.db.$transaction(async tx => {
      const { photo, ...actionInput } = input;
      const inserted = await tx.relayOutbox.createMany({ data: [{
        ...actionInput, createdAt: new Date(input.createdAt), payload: json(input.payload),
        deviceId: device.id, userId: device.userId,
        status: photo ? 'awaiting_photo' : 'pending', photoMime: photo?.mime, photoSize: photo?.size,
      }], skipDuplicates: true });
      const action = await tx.relayOutbox.findUniqueOrThrow({ where: { id: input.id } });
      if (action.deviceId !== device.id) throw new RelayError(409, 'ACTION_ID_CONFLICT', 'Action ID belongs to another device.');
      return { created: inserted.count === 1, id: action.id, status: action.status };
    });
  }

  putBlob(deviceId: string, id: string, mime: string, bytes: Buffer) {
    return this.db.$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<{ deviceId: string; status: string; photoMime: string | null; photoSize: number | null }>>`
        SELECT device_id AS "deviceId", status, photo_mime AS "photoMime", photo_size AS "photoSize"
        FROM relay_outbox WHERE id = ${id}::uuid FOR UPDATE`;
      if (!rows[0] || rows[0].deviceId !== deviceId) throw new RelayError(404, 'NOT_FOUND', 'Action not found.');
      const action = rows[0];
      if (action.status !== 'pending' && action.status !== 'awaiting_photo') {
        throw new RelayError(409, 'ACTION_NOT_PENDING', 'Photos can be uploaded while an action is awaiting a photo or pending.');
      }
      if (action.status === 'awaiting_photo' && (mime !== action.photoMime || action.photoSize === null ||
        Math.abs(bytes.length - action.photoSize) * 100 > action.photoSize * 5)) {
        throw new RelayError(400, 'PHOTO_DECLARATION_MISMATCH', 'Photo must match the declared MIME and size within five percent.');
      }
      await tx.relayBlob.upsert({
        where: { outboxId: id }, create: { outboxId: id, mime, bytes, size: bytes.length },
        update: { mime, bytes, size: bytes.length, createdAt: new Date() },
      });
      if (action.status === 'awaiting_photo') await tx.relayOutbox.update({ where: { id }, data: { status: 'pending' } });
      return { id, size: bytes.length };
    });
  }

  async actionResults(deviceId: string, ids: string[], role='EMPLOYEE', branchIds?:string[], userId?:string) {
    const rows=await this.db.relayOutbox.findMany({
      where: { deviceId, ...(userId?{userId}:{}), id: { in: ids } }, select: { id: true, type: true, branchId:true, status: true, result: true, resolvedAt: true },
    });
    const result=[];let bytes=0;
    for(const {type,branchId,...row}of rows){
      let item = row;
      if (branchIds && !branchIds.includes(branchId)) {
        item = { ...row, status: 'refused', result: { code: 'BRANCH_ACCESS_DENIED', message: 'This phone no longer has access to this branch.' } };
      } else if (role !== 'ADMIN' && type === 'report.request') {
        const refusal = row.result && typeof row.result === 'object' && !Array.isArray(row.result) ? row.result : null;
        // Pending is not a PC refusal. Preserve the eventual PC message, never report data.
        if (['awaiting_photo', 'pending', 'claimed'].includes(row.status)) item = { ...row, result: null };
        else if (row.status === 'refused' && typeof refusal?.code === 'string' && typeof refusal.message === 'string') {
          item = { ...row, result: { code: refusal.code, message: refusal.message } };
        } else item = { ...row, status: 'refused', result: { code: 'FORBIDDEN', message: 'Only administrators can view this result.' } };
      }
      item = withoutAccountingFields(projectCostVisibility(item, role));
      const size=Buffer.byteLength(JSON.stringify(item),'utf8');if(result.length&&bytes+size>1792*1024)continue;
      result.push(item);bytes+=size;
    }
    return result;
  }

  countUsage(input: RequestUsage) {
    // The request's minute of the UTC day feeds the Neon compute estimate.
    return this.db.$executeRaw`
      INSERT INTO relay_usage (day, requests, bytes_in, bytes_out, records_written, actions_received, active_minutes)
      VALUES ((now() AT TIME ZONE 'UTC')::date, 1, ${BigInt(input.bytesIn)}, ${BigInt(input.bytesOut)}, ${input.recordsWritten}, ${input.actionsReceived},
        ARRAY[(EXTRACT(HOUR FROM now() AT TIME ZONE 'UTC') * 60 + EXTRACT(MINUTE FROM now() AT TIME ZONE 'UTC'))::int])
      ON CONFLICT (day) DO UPDATE SET requests = relay_usage.requests + 1,
        bytes_in = relay_usage.bytes_in + EXCLUDED.bytes_in, bytes_out = relay_usage.bytes_out + EXCLUDED.bytes_out,
        records_written = relay_usage.records_written + EXCLUDED.records_written,
        actions_received = relay_usage.actions_received + EXCLUDED.actions_received,
        active_minutes = CASE WHEN EXCLUDED.active_minutes[1] = ANY(relay_usage.active_minutes)
          THEN relay_usage.active_minutes ELSE relay_usage.active_minutes || EXCLUDED.active_minutes END`;
  }

  async usage() {
    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);
    since.setUTCDate(since.getUTCDate() - 30);
    const days = await this.db.relayUsage.findMany({
      where: { day: { gte: since } },
      orderBy: { day: 'desc' },
    });
    const totals = days.reduce((sum, day) => ({
      requests: sum.requests + day.requests, bytesIn: sum.bytesIn + day.bytesIn,
      bytesOut: sum.bytesOut + day.bytesOut, recordsWritten: sum.recordsWritten + day.recordsWritten,
      actionsReceived: sum.actionsReceived + day.actionsReceived,
    }), { requests: 0, bytesIn: 0n, bytesOut: 0n, recordsWritten: 0, actionsReceived: 0 });
    const estimate = estimateUsage(days.map((day) => ({ day: day.day, activeSlots: day.activeMinutes })), new Date());
    // The per-minute lists are only an input to the estimate; keep the reply small.
    return { days: days.map(({ activeMinutes: _minutes, ...day }) => day), totals, estimate };
  }

  upkeep(now = new Date()) {
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74104, 1)`;
      const claimed = await tx.relayWorker.updateMany({
        where: { id: 1, OR: [{ lastUpkeepAt: null }, { lastUpkeepAt: { lte: new Date(now.getTime() - 3600000) } }] },
        data: { lastUpkeepAt: now },
      });
      if (!claimed.count) return false;
      const monthAgo = new Date(now.getTime() - 30 * 86400000);
      // A removed phone goes once the PC has everything it sent.
      const gone = { revokedAt: { not: null }, actions: { none: { status: { in: ['awaiting_photo', 'pending', 'claimed'] } } } };
      await tx.relayOutbox.deleteMany({ where: { device: gone } });
      await tx.relayDevice.deleteMany({ where: gone });
      await tx.$executeRaw`
        WITH removed AS (
          DELETE FROM relay_records WHERE op = 'delete' AND updated_at < ${monthAgo} RETURNING rev
        )
        UPDATE relay_worker SET pruned_through_rev = GREATEST(pruned_through_rev,
          COALESCE((SELECT MAX(rev) FROM removed), 0)) WHERE id = 1`;
      await tx.relayOutbox.updateMany({
        where: { status: 'awaiting_photo', receivedAt: { lt: new Date(now.getTime() - 7 * 86400000) } },
        data: { status: 'failed', result: { reason: 'PHOTO_NEVER_ARRIVED' }, resolvedAt: now },
      });
      // Delete action headers first so cascades follow the same action -> blob
      // lock order as result writes and uploads.
      await tx.relayOutbox.deleteMany({ where: { status: { in: ['applied', 'refused', 'failed'] }, resolvedAt: { lt: monthAgo } } });
      await tx.relayBlob.deleteMany({ where: { OR: [
        { outbox: { status: { in: ['applied', 'refused', 'failed'] } } },
        { createdAt: { lt: new Date(now.getTime() - 7 * 86400000) } },
      ] } });
      return true;
    }, { timeout: 30000 });
  }
}
