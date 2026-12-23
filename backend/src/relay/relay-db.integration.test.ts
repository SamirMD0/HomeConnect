import { randomUUID, createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRelayClient, type RelayClient } from './client';
import { RelayStore } from './store';
import { createRelayApp } from './app';
import type { ActionInput, DeviceInput } from './inputs';

function testDatabase(url: string | undefined) {
  try {
    return Boolean(url && /_(test|ci)$/i.test(new URL(url).pathname.slice(1)));
  } catch {
    return false;
  }
}
const enabled =
  process.env.RUN_RELAY_DB_TESTS === '1' && testDatabase(process.env.RELAY_DATABASE_URL);
const branchId = randomUUID(),
  otherBranch = randomUUID(),
  deviceId = randomUUID(),
  otherDeviceId = randomUUID();
const userId = randomUUID();
const device: DeviceInput = {
  id: deviceId,
  userId,
  userName: 'Relay fixture',
  branchIds: [branchId],
  name: 'Fixture phone',
  tokenSha256: createHash('sha256').update(deviceId).digest('hex'),
};
const recordIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const pcSeq = BigInt(Date.now());
const input = (id = randomUUID()): ActionInput => ({
  id,
  branchId,
  type: 'opaque_action',
  payload: { amount: 'arbitrary opaque string' },
  createdAt: new Date().toISOString(),
});

(enabled ? describe : describe.skip)('relay storage on its isolated database', () => {
  let db: RelayClient;
  let store: RelayStore;
  it('stores device security metadata and includes it in the PC device list',async()=>{
    const lastUnlockAt='2026-11-17T12:00:00.000Z';
    await store.deviceStatus(deviceId,{pinSet:true,lastUnlockAt});
    expect((await store.devices()).find(row=>row.id===deviceId)).toMatchObject({pinSet:true,lastUnlockAt:new Date(lastUnlockAt)});
    await store.deviceStatus(deviceId,{pinSet:false,lastUnlockAt:null});
    expect((await store.devices()).find(row=>row.id===deviceId)).toMatchObject({pinSet:false,lastUnlockAt:null});
  });
  it('filters ADMIN projections in deltas/full copies and returns deletes after downgrade', async () => {
    const seq = (BigInt((await store.workerState()).lastPcSeq) + 1n).toString();
    await store.writeRecords({
      pcSeq: seq,
      records: [
        {
          entity: 'report',
          id: recordIds[3],
          branchId,
          minRole: 'ADMIN',
          op: 'upsert',
          data: { secret: 'report-only' },
        },
      ],
    });
    for (const fullCopy of [false, true]) {
      expect(
        (
          await store.readRecords([branchId], '0', 500, { role: 'EMPLOYEE', fullCopy })
        ).records.find((row) => row.id === recordIds[3])
      ).toMatchObject({ op: 'delete', data: null });
      expect(
        (await store.readRecords([branchId], '0', 500, { role: 'ADMIN', fullCopy })).records.find(
          (row) => row.id === recordIds[3]
        )
      ).toMatchObject({ op: 'upsert', data: { secret: 'report-only' } });
    }
    // A completed role-change full copy replaces the prior administrator cache.
    const downgraded = await store.readRecords([branchId], '0', 500, {
      role: 'EMPLOYEE',
      fullCopy: true,
    });
    expect(JSON.stringify(downgraded)).not.toContain('report-only');
    await db.relayRecord.deleteMany({ where: { entity: 'report', entityId: recordIds[3] } });
  });
  beforeAll(async () => {
    db = createRelayClient();
    store = new RelayStore(db);
    await store.registerDevice(device);
    await store.registerDevice({
      ...device,
      id: otherDeviceId,
      tokenSha256: createHash('sha256').update(otherDeviceId).digest('hex'),
    });
  });
  beforeEach(async () => {
    await db.relayOutbox.deleteMany({ where: { deviceId: { in: [deviceId, otherDeviceId] } } });
    await db.relayWorker.update({ where: { id: 1 }, data: { lastUpkeepAt: null } });
  });
  afterAll(async () => {
    if (!db) return;
    await db.relayOutbox.deleteMany({ where: { deviceId: { in: [deviceId, otherDeviceId] } } });
    await db.relayDevice.deleteMany({ where: { id: { in: [deviceId, otherDeviceId] } } });
    await db.relayRecord.deleteMany({ where: { entityId: { in: recordIds } } });
    await db.$disconnect();
  });

  it('gives paired phones the live account once the PC has sent its list', async () => {
    const app = createRelayApp({ store, workerTokenSha256: createHash('sha256').update('worker-fixture').digest('hex') });
    const me = () => request(app).get('/relay/v1/device/me').set('Authorization', 'Bearer ' + deviceId);
    const admin = { id: randomUUID(), username: 'owner', fullName: 'Owner', role: 'ADMIN' as const, branchIds: [branchId, otherBranch], active: true };
    const user = { id: userId, username: 'sara', fullName: 'Sara Live', role: 'ADMIN' as const, branchIds: [branchId, otherBranch], active: true };
    try {
      // Before any sync the copy made at pairing still answers.
      expect((await me()).body).toMatchObject({ role: 'EMPLOYEE', accountRole: 'EMPLOYEE', userName: device.userName, branchIds: [branchId] });
      await store.replaceUsers([admin, user]);
      expect((await me()).body).toMatchObject({ role: 'ADMIN', accountRole: 'ADMIN', userName: 'Sara Live', branchIds: [branchId, otherBranch] });
      expect((await store.devices()).find(row => row.id === deviceId)).toMatchObject({ userName: 'Sara Live', role: 'ADMIN', branchIds: [branchId, otherBranch] });
      // Role changed and a branch removed.
      await store.replaceUsers([admin, { ...user, role: 'ACCOUNTANT', branchIds: [otherBranch] }]);
      expect((await me()).body).toMatchObject({ role: 'EMPLOYEE', accountRole: 'ACCOUNTANT', branchIds: [otherBranch] });
      // Deactivated.
      await store.replaceUsers([admin, { ...user, active: false }]);
      expect((await me()).body.error.code).toBe('DEVICE_REVOKED');
      // Two accounts swap names in one list.
      await store.replaceUsers([admin, user]);
      await store.replaceUsers([{ ...admin, username: user.username }, { ...user, username: admin.username }]);
      expect((await db.relayUser.findUniqueOrThrow({ where: { id: userId } })).username).toBe('owner');
      // Missing from the list: inactive, and its username is free for a new account.
      await store.replaceUsers([{ ...admin, username: 'owner' }]);
      expect((await me()).status).toBe(401);
      expect((await db.relayUser.findUniqueOrThrow({ where: { id: userId } })).active).toBe(false);
      // An unchanged row is not rewritten.
      const before = await db.relayUser.findMany({ orderBy: { id: 'asc' } });
      await store.replaceUsers([{ ...admin, username: 'owner' }]);
      expect(await db.relayUser.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
      // Never sent at all.
      await db.relayUser.deleteMany({});
      expect((await me()).body.error.code).toBe('DEVICE_REVOKED');
    } finally {
      await db.relayUser.deleteMany({});
      await db.relayWorker.update({ where: { id: 1 }, data: { usersSyncedAt: null } });
    }
  });

  it('binds one of two racing PCs, and a takeover replaces it', async () => {
    const first = randomUUID(), second = randomUUID();
    try {
      const bound = await Promise.all([store.bindInstallation(first), store.bindInstallation(second)]);
      expect(bound[0]).toBe(bound[1]);
      expect([first, second]).toContain(bound[0]);
      const other = bound[0] === first ? second : first;
      expect(await store.bindInstallation(other)).toBe(bound[0]);
      await store.claimInstallation(other);
      expect(await store.installationId()).toBe(other);
    } finally {
      await db.relayWorker.update({ where: { id: 1 }, data: { installationId: null } });
    }
  });

  it('defaults legacy registrations to EMPLOYEE and persists role/branch changes on re-registration', async () => {
    expect((await store.devices()).find((row) => row.id === deviceId)).toMatchObject({
      role: 'EMPLOYEE',
    });
    try {
      const updated = await store.registerDevice({
        ...device,
        role: 'ADMIN',
        branchIds: [otherBranch],
      });
      expect(updated).toMatchObject({ role: 'ADMIN', branchIds: [otherBranch] });
      const app = createRelayApp({
        store,
        workerTokenSha256: createHash('sha256').update('worker-fixture').digest('hex'),
      });
      const me = await request(app)
        .get('/relay/v1/device/me')
        .set('Authorization', 'Bearer ' + deviceId);
      expect(me.status).toBe(200);
      expect(me.body).toEqual({
        deviceId,
        userId,
        userName: device.userName,
        role: 'ADMIN',
        accountRole: 'ADMIN',
        branchIds: [otherBranch],
      });
      expect(me.body).not.toHaveProperty('tokenSha256');
    } finally {
      await store.registerDevice(device);
    }
  });

  it('allocates increasing revisions on inserts/updates and scopes global, branch and delete records', async () => {
    await store.writeRecords({
      pcSeq: pcSeq.toString(),
      records: [
        {
          entity: 'product',
          id: recordIds[0],
          branchId: null,
          op: 'upsert',
          data: { price: 'opaque' },
        },
        {
          entity: 'customer',
          id: recordIds[1],
          branchId,
          op: 'upsert',
          data: { balance: 'PC value' },
        },
        { entity: 'customer', id: recordIds[2], branchId: otherBranch, op: 'upsert', data: {} },
      ],
    });
    const before = await db.relayRecord.findMany({
      where: { entityId: { in: recordIds } },
      orderBy: { rev: 'asc' },
    });
    expect(before[1].rev).toBeGreaterThan(before[0].rev);
    expect(before[2].rev).toBeGreaterThan(before[1].rev);
    await store.writeRecords({
      pcSeq: (pcSeq + 1n).toString(),
      records: [
        { entity: 'customer', id: recordIds[1], branchId, op: 'delete', data: { discarded: true } },
      ],
    });
    const deleted = await db.relayRecord.findUniqueOrThrow({
      where: { entity_entityId: { entity: 'customer', entityId: recordIds[1] } },
    });
    expect(deleted.rev).toBeGreaterThan(before[2].rev);
    expect(deleted.data).toBeNull();
    const page = await store.readRecords([branchId], '0', 1);
    expect(page.hasMore).toBe(true);
    const rest = await store.readRecords([branchId], page.nextRev, 500);
    expect(rest.records.some((record) => record.id === recordIds[2])).toBe(false);
    expect([...page.records, ...rest.records]).toContainEqual(
      expect.objectContaining({ id: recordIds[1], op: 'delete', data: null })
    );
    expect(await store.workerState()).toMatchObject({ lastPcSeq: (pcSeq + 1n).toString() });
  });

  it('rolls back the entire batch and PC cursor if a later record fails', async () => {
    const state = await store.workerState();
    const before = await db.relayRecord.findUniqueOrThrow({
      where: { entity_entityId: { entity: 'product', entityId: recordIds[0] } },
    });
    await expect(
      store.writeRecords({
        pcSeq: (pcSeq + 2n).toString(),
        records: [
          {
            entity: 'product',
            id: recordIds[0],
            branchId: null,
            op: 'upsert',
            data: { changed: true },
          },
          { entity: 'product', id: 'invalid-uuid', branchId: null, op: 'upsert', data: {} },
        ],
      })
    ).rejects.toThrow();
    expect(await store.workerState()).toEqual(state);
    expect(
      await db.relayRecord.findUniqueOrThrow({
        where: { entity_entityId: { entity: 'product', entityId: recordIds[0] } },
      })
    ).toEqual(before);
    await expect(
      store.writeRecords({ pcSeq: (pcSeq - 1n).toString(), records: [] })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('keeps replayed action IDs with the owning device and stored user', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const action = input();
    const attempts = await Promise.all([
      store.enqueue(paired, action),
      store.enqueue(paired, action),
    ]);
    expect(attempts.map((row) => row.created).sort()).toEqual([false, true]);
    expect(await db.relayOutbox.findUniqueOrThrow({ where: { id: action.id } })).toMatchObject({
      deviceId,
      userId,
    });
    const other = await db.relayDevice.findUniqueOrThrow({ where: { id: otherDeviceId } });
    await expect(store.enqueue(other, action)).rejects.toMatchObject({ status: 409 });
    expect(await store.actionResults(otherDeviceId, [action.id])).toEqual([]);
  });

  it('claims distinct actions under concurrent SKIP LOCKED claimers', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const actions = Array.from({ length: 12 }, () => input());
    for (const action of actions) await store.enqueue(paired, action);
    await store.putBlob(deviceId, actions[0].id, 'image/png', Buffer.from([1, 2, 3]));
    const [first, second] = await Promise.all([store.claim(6), store.claim(6)]);
    const claimed = [...first, ...second];
    expect(first).toHaveLength(6);
    expect(second).toHaveLength(6);
    expect(new Set(claimed.map((row) => row.id)).size).toBe(12);
    expect(claimed.map((row) => row.id).sort()).toEqual(actions.map((row) => row.id).sort());
    expect(claimed.every((row) => row.attempts === 1 && row.status === 'claimed')).toBe(true);
    expect(claimed.find((row) => row.id === actions[0].id)?.hasBlob).toBe(true);
    await expect(
      store.putBlob(deviceId, actions[0].id, 'image/png', Buffer.from([4]))
    ).rejects.toMatchObject({ status: 409 });
  });

  it('reclaims five-minute-old claims and leaves fresh claims alone', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const action = input();
    await store.enqueue(paired, action);
    expect((await store.claim(1))[0].attempts).toBe(1);
    expect(await store.claim(1)).toEqual([]);
    await db.relayOutbox.update({
      where: { id: action.id },
      data: { claimedAt: new Date(Date.now() - 6 * 60000) },
    });
    expect((await store.claim(1))[0]).toMatchObject({ id: action.id, attempts: 2 });
  });

  it('preserves the first final result, rejects a conflicting status and removes applied photos', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const action = input();
    await store.enqueue(paired, action);
    await store.putBlob(deviceId, action.id, 'image/jpeg', Buffer.from([1, 2, 3]));
    await expect(
      store.putBlob(otherDeviceId, action.id, 'image/png', Buffer.from([1]))
    ).rejects.toMatchObject({ status: 404 });
    await store.saveResult(action.id, { status: 'applied', result: { receiptId: 'PC receipt' } });
    expect(await db.relayBlob.count({ where: { outboxId: action.id } })).toBe(0);
    expect(
      await store.saveResult(action.id, { status: 'applied', result: { different: true } })
    ).toMatchObject({ result: { receiptId: 'PC receipt' } });
    await expect(
      store.saveResult(action.id, { status: 'refused', result: {} })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('deletes only a revoked phone with nothing waiting, together with its finished actions and photos', async () => {
    const id = randomUUID();
    await store.registerDevice({ ...device, id, tokenSha256: createHash('sha256').update(id).digest('hex') });
    try {
      await expect(store.deleteDevice(id)).rejects.toMatchObject({ status: 409, code: 'DEVICE_NOT_REVOKED' });
      const phone = await db.relayDevice.findUniqueOrThrow({ where: { id } });
      const done = input();
      const waiting = input();
      await store.enqueue(phone, done);
      await store.putBlob(id, done.id, 'image/jpeg', Buffer.from([1, 2, 3]));
      await store.saveResult(done.id, { status: 'refused', result: { code: 'X', message: 'No' } });
      await store.enqueue(phone, waiting);
      await store.revokeDevice(id);
      await expect(store.deleteDevice(id)).rejects.toMatchObject({ status: 409, code: 'DEVICE_HAS_WAITING_ACTIONS' });
      expect(await db.relayDevice.count({ where: { id } })).toBe(1);
      await store.saveResult(waiting.id, { status: 'applied', result: {} });
      expect(await store.deleteDevice(id)).toEqual({ id, deleted: true, actionsRemoved: 2 });
      expect(await db.relayDevice.count({ where: { id } })).toBe(0);
      expect(await db.relayOutbox.count({ where: { deviceId: id } })).toBe(0);
      expect(await db.relayBlob.count({ where: { outboxId: done.id } })).toBe(0);
      await expect(store.deleteDevice(id)).rejects.toMatchObject({ status: 404, code: 'DEVICE_NOT_FOUND' });
    } finally {
      await db.relayOutbox.deleteMany({ where: { deviceId: id } });
      await db.relayDevice.deleteMany({ where: { id } });
    }
  });

  it('enforces the blob limit in PostgreSQL as well as HTTP', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const action = input();
    await store.enqueue(paired, action);
    await expect(
      store.putBlob(deviceId, action.id, 'image/png', Buffer.alloc(2097153))
    ).rejects.toThrow();
    expect(await db.relayBlob.count({ where: { outboxId: action.id } })).toBe(0);
  });

  it('prunes expired results/blobs and durably limits upkeep to once an hour', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const old = input(),
      recent = input(),
      pending = input(),
      fresh = input();
    for (const action of [old, recent, pending, fresh]) await store.enqueue(paired, action);
    for (const action of [old, recent, pending, fresh])
      await store.putBlob(deviceId, action.id, 'image/png', Buffer.from([1]));
    const now = new Date();
    await db.relayOutbox.update({
      where: { id: old.id },
      data: { status: 'applied', resolvedAt: new Date(now.getTime() - 31 * 86400000) },
    });
    await db.relayOutbox.update({
      where: { id: recent.id },
      data: { status: 'failed', resolvedAt: now },
    });
    await db.relayBlob.update({
      where: { outboxId: pending.id },
      data: { createdAt: new Date(now.getTime() - 8 * 86400000) },
    });
    expect(await store.upkeep(now)).toBe(true);
    expect(await db.relayOutbox.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await db.relayOutbox.findUnique({ where: { id: recent.id } })).not.toBeNull();
    expect(await db.relayOutbox.findUnique({ where: { id: pending.id } })).not.toBeNull();
    expect(
      (
        await db.relayBlob.findMany({
          where: { outboxId: { in: [old.id, recent.id, pending.id, fresh.id] } },
        })
      ).map((row) => row.outboxId)
    ).toEqual([fresh.id]);
    expect(await store.upkeep(new Date(now.getTime() + 3599000))).toBe(false);
    expect(await store.upkeep(new Date(now.getTime() + 3600001))).toBe(true);
  });

  it('retains fresh tombstones and upserts, then removes tombstones after thirty days', async () => {
    await store.writeRecords({
      pcSeq: (pcSeq + 3n).toString(),
      records: [{ entity: 'product', id: recordIds[3], branchId: null, op: 'delete' }],
    });
    const now = Date.now();
    await store.upkeep(new Date(now + 29 * 86400000));
    expect(await db.relayRecord.count({ where: { entityId: recordIds[3] } })).toBe(1);
    await store.upkeep(new Date(now + 31 * 86400000));
    expect(await db.relayRecord.count({ where: { entityId: recordIds[3] } })).toBe(0);
    expect(await db.relayRecord.count({ where: { entityId: recordIds[0] } })).toBe(1);
  });

  it('increments UTC usage counters and returns the last thirty-one days with totals', async () => {
    const day = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    const before = await db.relayUsage.findUnique({ where: { day } });
    await store.countUsage({ bytesIn: 123, bytesOut: 456, recordsWritten: 2, actionsReceived: 1 });
    const after = await db.relayUsage.findUniqueOrThrow({ where: { day } });
    expect(after).toMatchObject({
      requests: (before?.requests ?? 0) + 1,
      bytesIn: (before?.bytesIn ?? 0n) + 123n,
      bytesOut: (before?.bytesOut ?? 0n) + 456n,
      recordsWritten: (before?.recordsWritten ?? 0) + 2,
      actionsReceived: (before?.actionsReceived ?? 0) + 1,
    });
    const usage = await store.usage();
    expect(usage.days.some((row) => row.day.getTime() === day.getTime())).toBe(true);
    expect(usage.totals.bytesIn).toBeGreaterThanOrEqual(after.bytesIn);
    // The request's UTC minute is recorded once, however many requests share it.
    expect(after.activeMinutes.length).toBeGreaterThan(0);
    await store.countUsage({ bytesIn: 0, bytesOut: 0, recordsWritten: 0, actionsReceived: 0 });
    const again = await db.relayUsage.findUniqueOrThrow({ where: { day } });
    expect(new Set(again.activeMinutes).size).toBe(again.activeMinutes.length);
    expect(usage.estimate).toMatchObject({ freeCuHours: 100 });
    // One active minute is 0.025 CU-hours, which rounds to 0.0; the estimator has its own tests.
    expect(usage.estimate.monthToDateCuHours).toBeGreaterThanOrEqual(0);
    expect(usage.days[0]).not.toHaveProperty('activeMinutes');
  });

  it('holds declared photos out of claims until a matching upload commits', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const action: ActionInput = { ...input(), photo: { mime: 'image/png', size: 100 } };
    expect(await store.enqueue(paired, action)).toMatchObject({ status: 'awaiting_photo' });
    expect(await store.enqueue(paired, action)).toMatchObject({
      created: false,
      status: 'awaiting_photo',
    });
    expect(await store.claim(50)).toEqual([]);
    expect(await store.actionResults(deviceId, [action.id])).toEqual([
      expect.objectContaining({ id: action.id, status: 'awaiting_photo' }),
    ]);
    await expect(
      store.putBlob(deviceId, action.id, 'image/png', Buffer.alloc(106))
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      store.putBlob(deviceId, action.id, 'image/jpeg', Buffer.alloc(100))
    ).rejects.toMatchObject({ status: 400 });
    expect(await db.relayBlob.count({ where: { outboxId: action.id } })).toBe(0);
    expect((await db.relayOutbox.findUniqueOrThrow({ where: { id: action.id } })).status).toBe(
      'awaiting_photo'
    );
    await store.putBlob(deviceId, action.id, 'image/png', Buffer.alloc(105));
    expect((await db.relayOutbox.findUniqueOrThrow({ where: { id: action.id } })).status).toBe(
      'pending'
    );
    // Ready actions retain the existing replacement behavior before a claim.
    await store.putBlob(deviceId, action.id, 'image/jpeg', Buffer.alloc(20));

    const lower: ActionInput = { ...input(), photo: { mime: 'image/png', size: 100 } };
    await store.enqueue(paired, lower);
    await expect(
      store.putBlob(deviceId, lower.id, 'image/png', Buffer.alloc(94))
    ).rejects.toMatchObject({ status: 400 });
    await store.putBlob(deviceId, lower.id, 'image/png', Buffer.alloc(95));
    const ready = await store.claim(50);
    expect(ready.map((row) => row.id).sort()).toEqual([action.id, lower.id].sort());
    expect(ready.every((row) => row.hasBlob)).toBe(true);

    const racing: ActionInput = { ...input(), photo: { mime: 'image/png', size: 100 } };
    await store.enqueue(paired, racing);
    const [, claimed] = await Promise.all([
      store.putBlob(deviceId, racing.id, 'image/png', Buffer.alloc(100)),
      store.claim(50),
    ]);
    expect(claimed.every((row) => row.hasBlob)).toBe(true);
    if (!claimed.length)
      expect((await store.claim(50))[0]).toMatchObject({ id: racing.id, hasBlob: true });
  });

  it('fails abandoned photo declarations after seven server-received days', async () => {
    const paired = await db.relayDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const old: ActionInput = { ...input(), photo: { mime: 'image/png', size: 100 } };
    const recent: ActionInput = { ...input(), photo: { mime: 'image/png', size: 100 } };
    await store.enqueue(paired, old);
    await store.enqueue(paired, recent);
    const now = new Date();
    await db.relayOutbox.update({
      where: { id: old.id },
      data: { receivedAt: new Date(now.getTime() - 8 * 86400000) },
    });
    await store.upkeep(now);
    expect(await store.actionResults(deviceId, [old.id])).toEqual([
      expect.objectContaining({
        status: 'failed',
        result: { reason: 'PHOTO_NEVER_ARRIVED' },
        resolvedAt: now,
      }),
    ]);
    expect(await store.actionResults(deviceId, [recent.id])).toEqual([
      expect.objectContaining({ status: 'awaiting_photo' }),
    ]);
    await expect(
      store.putBlob(deviceId, old.id, 'image/png', Buffer.alloc(100))
    ).rejects.toMatchObject({ status: 409 });
    expect(await store.claim(50)).toEqual([]);
  });

  it('sends branch-move deletes to A and current upserts to B and A+B without duplicate history', async () => {
    const id = randomUUID();
    recordIds.push(id);
    let sequence = BigInt((await store.workerState()).lastPcSeq);
    const write = async (branch: string) =>
      store.writeRecords({
        pcSeq: (++sequence).toString(),
        records: [
          {
            entity: 'customer',
            id,
            branchId: branch,
            op: 'upsert',
            data: { name: 'Moved record', balance: 'PC data' },
          },
        ],
      });
    await write(branchId);
    const initial = await db.relayRecord.findUniqueOrThrow({
      where: { entity_entityId: { entity: 'customer', entityId: id } },
    });
    await write(otherBranch);
    const moved = await db.relayRecord.findUniqueOrThrow({
      where: { entity_entityId: { entity: 'customer', entityId: id } },
    });
    const fromA = await store.readRecords([branchId], initial.rev.toString(), 500);
    const fromB = await store.readRecords([otherBranch], initial.rev.toString(), 500);
    const fromBoth = await store.readRecords([branchId, otherBranch], initial.rev.toString(), 500);
    expect(fromA.records).toEqual([
      expect.objectContaining({ id, op: 'delete', data: null, rev: moved.rev.toString() }),
    ]);
    for (const result of [fromB, fromBoth]) {
      expect(result.records).toEqual([
        expect.objectContaining({
          id,
          op: 'upsert',
          data: { name: 'Moved record', balance: 'PC data' },
          rev: moved.rev.toString(),
        }),
      ]);
      expect(result.records[0]).not.toHaveProperty('previousBranchIds');
    }
    await write(branchId);
    await write(otherBranch);
    const repeated = await db.relayRecord.findUniqueOrThrow({
      where: { entity_entityId: { entity: 'customer', entityId: id } },
    });
    expect([...repeated.previousBranchIds].sort()).toEqual([branchId, otherBranch].sort());
  });

  it('requires a full resync below the pruned horizon and preserves the horizon on later upkeep', async () => {
    const id = randomUUID();
    recordIds.push(id);
    await store.writeRecords({
      pcSeq: (BigInt((await store.workerState()).lastPcSeq) + 1n).toString(),
      records: [{ entity: 'customer', id, branchId, op: 'delete' }],
    });
    const deleted = await db.relayRecord.findUniqueOrThrow({
      where: { entity_entityId: { entity: 'customer', entityId: id } },
    });
    const now = Date.now();
    await store.upkeep(new Date(now + 31 * 86400000));
    const horizon = (await db.relayWorker.findUniqueOrThrow({ where: { id: 1 } })).prunedThroughRev;
    expect(horizon).toBe(deleted.rev);
    const app = createRelayApp({
      store,
      workerTokenSha256: createHash('sha256').update('review-worker-secret').digest('hex'),
      log: () => {},
    });
    const secret = 'review-device-secret';
    await db.relayDevice.update({
      where: { id: deviceId },
      data: { tokenSha256: createHash('sha256').update(secret).digest('hex') },
    });
    const response = await request(app)
      .get('/relay/v1/device/records?after=' + (horizon - 1n).toString())
      .set('Authorization', 'Bearer ' + secret);
    expect(response.status).toBe(410);
    expect(response.body).toEqual({ code: 'RESYNC_REQUIRED' });
    for (const after of ['0', horizon.toString(), (horizon + 1n).toString()]) {
      expect(
        (
          await request(app)
            .get('/relay/v1/device/records?after=' + after)
            .set('Authorization', 'Bearer ' + secret)
        ).status
      ).toBe(200);
    }
    const fullCopy = await store.readRecords([branchId], '0', 500);
    expect(fullCopy.hasMore).toBe(false);
    expect(BigInt(fullCopy.nextRev)).toBeGreaterThanOrEqual(horizon);
    await expect(store.readRecords([branchId], fullCopy.nextRev, 500)).resolves.toMatchObject({
      hasMore: false,
    });
    await store.upkeep(new Date(now + 32 * 86400000));
    expect((await db.relayWorker.findUniqueOrThrow({ where: { id: 1 } })).prunedThroughRev).toBe(
      horizon
    );
  });

  it('paginates a full copy across retained records older than the pruning horizon', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    recordIds.push(...ids);
    await store.writeRecords({
      pcSeq: (BigInt((await store.workerState()).lastPcSeq) + 1n).toString(),
      records: [
        ...ids
          .slice(0, 3)
          .map((id) => ({
            entity: 'full_copy',
            id,
            branchId,
            op: 'upsert' as const,
            data: { id },
          })),
        { entity: 'full_copy', id: ids[3], branchId, op: 'delete' },
      ],
    });
    await store.upkeep(new Date(Date.now() + 31 * 86400000));
    const horizon = (
      await db.relayWorker.findUniqueOrThrow({ where: { id: 1 } })
    ).prunedThroughRev.toString();
    let page = await store.readRecords([branchId], '0', 1, { fullCopy: true });
    expect(page.hasMore).toBe(true);
    expect(page.snapshotHorizon).toBe(horizon);
    expect(BigInt(page.nextRev)).toBeLessThan(BigInt(horizon));
    await expect(store.readRecords([branchId], page.nextRev, 1)).rejects.toMatchObject({
      status: 410,
    });
    const seen = page.records.map((row) => row.id);
    for (let count = 0; page.hasMore && count < 50; count++) {
      page = await store.readRecords([branchId], page.nextRev, 1, {
        fullCopy: true,
        snapshotHorizon: horizon,
      });
      seen.push(...page.records.map((row) => row.id));
      expect(page.snapshotHorizon).toBe(horizon);
    }
    expect(page.hasMore).toBe(false);
    expect(seen).toEqual(expect.arrayContaining(ids.slice(0, 3)));
    expect(seen).not.toContain(ids[3]);
    expect(BigInt(page.nextRev)).toBeGreaterThanOrEqual(BigInt(horizon));
    await expect(store.readRecords([branchId], page.nextRev, 500)).resolves.toMatchObject({
      hasMore: false,
    });
  });

  it('restarts a full copy when pruning advances between pages', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    recordIds.push(...ids);
    let sequence = BigInt((await store.workerState()).lastPcSeq);
    await store.writeRecords({
      pcSeq: (++sequence).toString(),
      records: [
        { entity: 'snapshot', id: ids[0], branchId, op: 'upsert', data: {} },
        { entity: 'snapshot', id: ids[1], branchId, op: 'upsert', data: {} },
        { entity: 'snapshot', id: ids[2], branchId, op: 'delete' },
      ],
    });
    const now = Date.now();
    await store.upkeep(new Date(now + 31 * 86400000));
    const first = await store.readRecords([branchId], '0', 1, { fullCopy: true });
    expect(first.hasMore).toBe(true);
    await store.writeRecords({
      pcSeq: (++sequence).toString(),
      records: [{ entity: 'snapshot', id: ids[3], branchId, op: 'delete' }],
    });
    await store.upkeep(new Date(now + 32 * 86400000));
    await expect(
      store.readRecords([branchId], first.nextRev, 1, {
        fullCopy: true,
        snapshotHorizon: first.snapshotHorizon,
      })
    ).rejects.toMatchObject({ status: 410, code: 'RESYNC_REQUIRED' });
    const restarted = await store.readRecords([branchId], '0', 500, {
      fullCopy: true,
      snapshotHorizon: first.snapshotHorizon,
    });
    expect(BigInt(restarted.snapshotHorizon!)).toBeGreaterThan(BigInt(first.snapshotHorizon!));
    expect(restarted.hasMore).toBe(false);
  });

  it('stages an idempotent full replacement and atomically removes records absent after a PC restore', async () => {
    const oldId = randomUUID(),
      newId = randomUUID(),
      snapshotId = randomUUID();
    recordIds.push(oldId, newId);
    const before = (BigInt((await store.workerState()).lastPcSeq) + 1n).toString();
    await store.writeRecords({
      pcSeq: before,
      records: [{ entity: 'customer', id: oldId, branchId, op: 'upsert', data: { name: 'Old' } }],
    });
    expect(await store.beginSnapshot({ snapshotId, pcSeq: '2', expectedPcSeq: before })).toEqual({
      completed: false,
    });
    const page = {
      snapshotId,
      records: [
        {
          entity: 'customer',
          id: newId,
          branchId: otherBranch,
          op: 'upsert' as const,
          data: { name: 'Restored' },
        },
      ],
    };
    await store.snapshotPage(page);
    await store.snapshotPage(page);
    expect(
      await db.relayRecord.findUnique({
        where: { entity_entityId: { entity: 'customer', entityId: newId } },
      })
    ).toBeNull();
    const oldRev = (
      await db.relayRecord.findUniqueOrThrow({
        where: { entity_entityId: { entity: 'customer', entityId: oldId } },
      })
    ).rev;
    await store.finishSnapshot(snapshotId);
    await store.finishSnapshot(snapshotId);
    expect((await store.workerState()).lastPcSeq).toBe('2');
    const recordsA = await store.readRecords([branchId], oldRev.toString(), 500);
    expect(recordsA.records).toContainEqual(
      expect.objectContaining({ id: oldId, op: 'delete', data: null })
    );
    const recordsB = await store.readRecords([otherBranch], '0', 500);
    expect(recordsB.records).toContainEqual(
      expect.objectContaining({ id: newId, op: 'upsert', data: { name: 'Restored' } })
    );
    expect(await store.beginSnapshot({ snapshotId, pcSeq: '2', expectedPcSeq: before })).toEqual({
      completed: true,
    });
  });
});
