import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthController } from '../../../controllers/auth.controller';
import { AuthService } from '../../../services/auth.service';
import { UsersService } from '../../../services/users.service';
import { branchFixture } from '../../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../../test/database';
import { collectFromPhones, syncAccounts } from './worker-phones';
import { listAccounts } from './worker-users';
import { RelayFailure, WorkerRelay } from './relay-client';
import { requestWorkerCycle } from './worker-control';

vi.mock('./worker-control', async (original) => ({ ...(await original<object>()), requestWorkerCycle: vi.fn() }));

const describeDatabase = process.env.RUN_FINANCIAL_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const prisma = new PrismaClient();
const PASSWORD = 'chosen-by-employee';

interface Phones {
  passwords?: { id: string; version: number; hash: string }[];
  cancelledCodes?: { id: string; version: number }[];
  newDevices?: { id: string; userId: string; name: string }[];
}
/** The real relay client over a fake network, so its body rewrites run. */
function relay(options: { login?: boolean; keyId?: string; pending?: Phones; pendingFails?: boolean } = {}) {
  const sent: { path: string; body: any }[] = [];
  const client = new WorkerRelay('https://relay.example', 'secret', Date.now() + 60000, (async (url: string, init: RequestInit) => {
    const path = String(url).split('/relay/v1/worker')[1];
    sent.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (path === '/capabilities') return Response.json({ relayUsers: true, ...(options.login === false ? {} : { relayLogin: true }) });
    if (path === '/users/pending') return options.pendingFails ? Response.json({ error: { code: 'DOWN' } }, { status: 500 })
      : Response.json({ keyId: options.keyId ?? 'key-one', passwords: [], cancelledCodes: [], newDevices: [], ...options.pending });
    return Response.json({ ok: true });
  }) as typeof fetch);
  return { client, sent, paths: () => sent.map(call => call.path) };
}

describeDatabase('the PC and phone sign-in', () => {
  const created: string[] = [];
  let branchId: string, actor: string;
  const cycles = vi.mocked(requestWorkerCycle);

  async function newEmployee() {
    const username = `phone-${randomUUID()}`;
    const added = await UsersService.createUser({ username, fullName: 'Sara Phone', role: 'EMPLOYEE', branchIds: [branchId] }, actor);
    created.push(added.user.id);
    return { id: added.user.id, username, code: added.code };
  }
  const row = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });
  const version = async (id: string) => (await row(id)).credentialVersion;
  const account = async (id: string, credentials = true) =>
    (await listAccounts(credentials)).find(entry => entry.id === id) as Record<string, unknown>;

  beforeAll(async () => {
    branchId = await branchFixture(prisma);
    actor = randomUUID();
    await prisma.user.create({ data: { id: actor, username: `phone-super-${actor}`, password: 'x', fullName: 'Test Super', role: 'ADMIN', isSuperAdmin: true } });
    created.push(actor);
  });
  beforeEach(() => cycles.mockClear());
  afterAll(async () => {
    await prisma.userNotification.deleteMany({ where: { OR: [{ userId: { in: created } }, { entityId: { in: created } }] } });
    await prisma.activityLog.deleteMany({ where: { userId: { in: created } } });
    await prisma.userBranchAccess.deleteMany({ where: { OR: [{ userId: { in: created } }, { grantedById: { in: created } }] } });
    await prisma.user.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('raises the version and wakes the sync at every change of a password or code', async () => {
    const { id, username, code } = await newEmployee();
    let last = await version(id);
    expect(last).toBe(1);
    const raised = async (step: () => Promise<unknown>) => {
      cycles.mockClear();
      await step();
      expect(await version(id)).toBe(++last);
      expect(cycles).toHaveBeenCalled();
    };
    await raised(() => AuthService.activate(username, code, PASSWORD));
    await raised(async () => {
      const next = vi.fn();
      await AuthController.changePassword({ user: { userId: id }, body: { currentPassword: PASSWORD, newPassword: 'another-password' } } as never,
        { status: () => ({ json: () => {} }) } as never, next);
      expect(next).not.toHaveBeenCalled();
    });
    await raised(() => UsersService.issueAccessCode(id, actor));
    await raised(() => UsersService.updateUser(id, { isActive: false }, actor));
    // Reactivating changes no password or code.
    await UsersService.updateUser(id, { isActive: true }, actor);
    await UsersService.updateUser(id, { fullName: 'Sara Renamed' }, actor);
    expect(await version(id)).toBe(last);
    await raised(() => UsersService.deactivateUser(id, actor));
  }, 30_000);

  it('wakes the sync when wrong tries on the PC cancel a code', async () => {
    const { username, code } = await newEmployee();
    const wrong = (code.startsWith('A') ? 'B' : 'A') + code.slice(1);
    cycles.mockClear();
    for (let i = 0; i < 4; i += 1) await expect(AuthService.activate(username, wrong, PASSWORD)).rejects.toThrow();
    expect(cycles).not.toHaveBeenCalled();
    await expect(AuthService.activate(username, wrong, PASSWORD)).rejects.toThrow();
    expect(cycles).toHaveBeenCalled();
  }, 30_000);

  it('sends hashes only for a password that was chosen and a code that still works', async () => {
    const { id, username, code } = await newEmployee();
    const stored = await row(id);
    expect(await account(id)).toMatchObject({ passwordHash: null, codeHash: stored.activationCodeHash,
      codeExpiresAt: stored.activationExpiresAt!.toISOString(), credentialVersion: 1 });
    await prisma.user.update({ where: { id }, data: { activationExpiresAt: new Date(Date.now() - 1000) } });
    expect(await account(id)).toMatchObject({ codeHash: null, codeExpiresAt: null });
    await prisma.user.update({ where: { id }, data: { activationExpiresAt: stored.activationExpiresAt, activationAttempts: 5 } });
    expect(await account(id)).toMatchObject({ codeHash: null });
    await prisma.user.update({ where: { id }, data: { activationAttempts: 0 } });
    await AuthService.activate(username, code, PASSWORD);
    expect(await account(id)).toMatchObject({ passwordHash: (await row(id)).password, codeHash: null });
    expect(Object.keys(await account(id, false))).toEqual(['id', 'username', 'fullName', 'role', 'branchIds', 'active']);
  }, 30_000);

  it('gives an older relay no credentials, and a new one the hashes unchanged', async () => {
    const { id } = await newEmployee();
    const save = vi.fn();
    const older = relay({ login: false });
    await syncAccounts({ usersPushedHash: null }, older.client, save);
    expect(older.paths()).toEqual(['/capabilities', '/users']);
    expect(JSON.stringify(older.sent[1].body)).not.toMatch(/passwordHash|codeHash|credentialVersion|\$2b\$/);
    const newer = relay();
    await syncAccounts({ usersPushedHash: null }, newer.client, save);
    expect(newer.paths()).toEqual(['/capabilities', '/users/pending', '/users']);
    expect(newer.sent[2].body.users.find((user: { id: string }) => user.id === id)).toEqual(await account(id));
  }, 30_000);

  it('sends nothing for an unchanged list, and everything again when the relay key changes', async () => {
    await newEmployee();
    let hash: string | null = null;
    const save = async (data: { usersPushedHash?: unknown }) => { hash = data.usersPushedHash as string; };
    await syncAccounts({ usersPushedHash: hash }, relay().client, save);
    const same = relay();
    await syncAccounts({ usersPushedHash: hash }, same.client, save);
    expect(same.paths()).not.toContain('/users');
    const changed = relay({ keyId: 'key-two' });
    await syncAccounts({ usersPushedHash: hash }, changed.client, save);
    expect(changed.paths()).toContain('/users');
  }, 30_000);

  it('saves a password chosen on a phone once, and drops one made for an older version', async () => {
    const { id, username } = await newEmployee();
    const hash = await bcrypt.hash('from-the-phone', 4);
    await prisma.user.update({ where: { id }, data: { failedLoginAttempts: 3 } });
    const waiting = () => relay({ pending: { passwords: [{ id, version: 1, hash }] } }).client;
    await collectFromPhones(waiting());
    expect(await row(id)).toMatchObject({ password: hash, passwordSet: true, activationCodeHash: null, failedLoginAttempts: 0, credentialVersion: 2 });
    await expect(AuthService.login(username, 'from-the-phone')).resolves.toHaveProperty('accessToken');
    // A crash before the next list repeats the collection: nothing changes.
    await collectFromPhones(waiting());
    expect(await version(id)).toBe(2);
    expect(await prisma.activityLog.count({ where: { userId: id, action: 'USER_PASSWORD_SET_WITH_CODE' } })).toBe(1);
    // A newer reset on the PC wins.
    await UsersService.issueAccessCode(id, actor);
    await collectFromPhones(relay({ pending: { passwords: [{ id, version: 2, hash: await bcrypt.hash('late', 4) }] } }).client);
    expect(await row(id)).toMatchObject({ password: hash, credentialVersion: 3 });
    expect((await row(id)).activationCodeHash).not.toBeNull();
  }, 30_000);

  it('shows a code cancelled by wrong tries on phones, unless a newer one was made', async () => {
    const { id } = await newEmployee();
    await collectFromPhones(relay({ pending: { cancelledCodes: [{ id, version: 7 }] } }).client);
    expect((await UsersService.getUser(id)).codeState).toBe('PENDING');
    await collectFromPhones(relay({ pending: { cancelledCodes: [{ id, version: 1 }] } }).client);
    expect((await UsersService.getUser(id)).codeState).toBe('CANCELLED');
  }, 30_000);

  it('tells the admins about each new phone once, even when announcing is repeated', async () => {
    const { id } = await newEmployee();
    const device = { id: randomUUID(), userId: id, name: 'Galaxy A15' };
    const first = relay({ pending: { newDevices: [device] } });
    await collectFromPhones(first.client);
    expect(first.sent.at(-1)).toEqual({ path: '/users/announced', body: { ids: [device.id] } });
    await collectFromPhones(relay({ pending: { newDevices: [device] } }).client);
    const rows = await prisma.userNotification.findMany({ where: { userId: actor, dedupeKey: `new-phone:${device.id}` } });
    expect(rows.map(entry => [entry.kind, entry.title])).toEqual([['NEW_PHONE', 'Sara Phone signed in on a new phone: Galaxy A15']]);
  }, 30_000);

  it('still sends account changes when collecting fails, then reports the failure', async () => {
    await newEmployee();
    const broken = relay({ pendingFails: true });
    await expect(syncAccounts({ usersPushedHash: null }, broken.client, vi.fn())).rejects.toBeInstanceOf(RelayFailure);
    expect(broken.paths()).toContain('/users');
  }, 30_000);
});
