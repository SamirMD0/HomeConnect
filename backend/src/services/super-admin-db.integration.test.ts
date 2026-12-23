import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app';
import { requestWorkerCycle } from '../features/sync/worker/worker-control';
import { branchFixture } from '../test/branch-fixture';
import { isIsolatedTestDatabase } from '../test/database';
import { AuthService } from './auth.service';
import { UsersService } from './users.service';

vi.unmock('../lib/user-session-status');
vi.mock('../features/sync/worker/worker-control', async (original) => ({
  ...(await original<object>()),
  requestWorkerCycle: vi.fn(),
}));

const describeDatabase = process.env.RUN_FINANCIAL_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const prisma = new PrismaClient();
const HASH = /\$2[aby]\$|"password|codehash/i;

describeDatabase('super admin (migration 20261226100000_super_admin_and_codes)', () => {
  const created: string[] = [];
  let branchId: string;
  const person = async (role: Role = 'ADMIN', isSuperAdmin = false) => {
    const id = randomUUID();
    await prisma.user.create({ data: { id, username: `sa-${id}`, password: 'x', fullName: 'Test Person', role, isSuperAdmin } });
    created.push(id);
    return id;
  };
  const bearer = (userId: string, role = 'ADMIN') => ({
    Authorization: `Bearer ${jwt.sign({ userId, role }, process.env.JWT_SECRET!)}`,
  });
  const activeSupers = () => prisma.user.count({ where: { isSuperAdmin: true, isActive: true, deletedAt: null } });

  beforeAll(async () => { branchId = await branchFixture(prisma); });
  // Each test decides who is super admin in this throwaway database.
  beforeEach(async () => {
    vi.mocked(requestWorkerCycle).mockClear();
    await prisma.user.updateMany({ where: { isSuperAdmin: true }, data: { isSuperAdmin: false } });
  });
  afterAll(async () => {
    await prisma.user.updateMany({ where: { isSuperAdmin: true }, data: { isSuperAdmin: false } });
    await prisma.activityLog.deleteMany({ where: { userId: { in: created } } });
    await prisma.userBranchAccess.deleteMany({ where: { OR: [{ userId: { in: created } }, { grantedById: { in: created } }] } });
    await prisma.user.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it.each([
    ['no', 0, 0],
    ['one', 1, 1],
    ['several', 2, 0],
  ] as const)('the migration with %s active admins marks %d', async (_label, admins, marked) => {
    const sql = readFileSync(resolve(process.cwd(), 'backend/prisma/migrations/20261226100000_super_admin_and_codes/migration.sql'), 'utf8');
    const statements = sql.replace(/^--.*$/gm, '').split(';').map((part) => part.trim()).filter(Boolean);
    const schema = `mig_${randomUUID().replaceAll('-', '')}`;
    const rollback = new Error('rollback');
    let flagged = -1;
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`CREATE SCHEMA ${schema}`);
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${schema}`);
      await tx.$executeRawUnsafe('CREATE TABLE "users" ("role" text, "isActive" boolean, "deletedAt" timestamp)');
      // Never counted: an inactive admin, a deleted admin, an employee.
      await tx.$executeRawUnsafe(`INSERT INTO "users" VALUES ('ADMIN', false, NULL), ('ADMIN', true, now()), ('EMPLOYEE', true, NULL)`);
      for (let i = 0; i < admins; i += 1) await tx.$executeRawUnsafe(`INSERT INTO "users" VALUES ('ADMIN', true, NULL)`);
      for (const statement of statements) await tx.$executeRawUnsafe(statement);
      const rows = await tx.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM "users" WHERE "isSuperAdmin"');
      flagged = rows[0].n;
      throw rollback;
    })).rejects.toBe(rollback);
    expect(flagged).toBe(marked);
  });

  it('refuses the flag on a non-admin at the database', async () => {
    const employee = await person('EMPLOYEE');
    await expect(prisma.user.update({ where: { id: employee }, data: { isSuperAdmin: true } })).rejects.toThrow();
  });

  it('keeps one super admin when two give the flag up at the same moment', async () => {
    const [a, b] = [await person('ADMIN', true), await person('ADMIN', true)];
    const results = await Promise.allSettled([
      UsersService.updateUser(a, { isSuperAdmin: false }, a),
      UsersService.updateUser(b, { isSuperAdmin: false }, b),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await activeSupers()).toBe(1);
  }, 30_000);

  it('keeps one super admin when two remove each other at the same moment', async () => {
    const [a, b] = [await person('ADMIN', true), await person('ADMIN', true)];
    const results = await Promise.allSettled([
      UsersService.updateUser(a, { isActive: false }, b),
      UsersService.deactivateUser(b, a),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await activeSupers()).toBe(1);
  }, 30_000);

  it('protects the last super admin from demotion', async () => {
    const only = await person('ADMIN', true);
    await expect(UsersService.updateUser(only, { role: 'EMPLOYEE', branchIds: [branchId] }, only)).rejects.toThrow('last active super admin');
  });

  it('saves nothing when a branch in a new account is wrong', async () => {
    const actor = await person('ADMIN', true);
    const username = `whole-${randomUUID()}`;
    await expect(UsersService.createUser({ username, fullName: 'Nobody', role: 'EMPLOYEE', branchIds: [branchId, randomUUID()] }, actor)).rejects.toThrow(/do not exist/);
    expect(await prisma.user.findUnique({ where: { username } })).toBeNull();
    expect(requestWorkerCycle).not.toHaveBeenCalled();
  });

  it('gives an ordinary admin 403 on every account and branch-access route, even with an older token', async () => {
    const actor = await person('ADMIN', true);
    await person('ADMIN', true);
    const target = await person('EMPLOYEE');
    const token = bearer(actor);
    expect((await request(app).get('/api/v1/users').set(token)).status).toBe(200);
    await prisma.user.update({ where: { id: actor }, data: { isSuperAdmin: false } });

    const calls = [
      request(app).get('/api/v1/users'),
      request(app).post('/api/v1/users').send({ username: 'nope-user', fullName: 'Nope', role: 'ADMIN' }),
      request(app).get(`/api/v1/users/${target}`),
      request(app).put(`/api/v1/users/${target}`).send({ fullName: 'Changed' }),
      request(app).post(`/api/v1/users/${target}/code`),
      request(app).delete(`/api/v1/users/${target}`),
      request(app).get('/api/v1/branches/access'),
      request(app).get(`/api/v1/branches/users/${target}/access`),
      request(app).put(`/api/v1/branches/users/${target}/access`).send({ branchIds: [branchId] }),
    ];
    for (const call of calls) expect((await call.set(token)).status).toBe(403);
    expect(await prisma.userBranchAccess.count({ where: { userId: target } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target } })).fullName).toBe('Test Person');
  }, 30_000);

  it('never returns a password or code hash, and sends accounts after each change', async () => {
    const actor = await person('ADMIN', true);
    const token = bearer(actor);
    const username = `route-${randomUUID()}`;
    const added = await request(app).post('/api/v1/users').set(token).send({ username: `  ${username} `, fullName: 'New Person', role: 'EMPLOYEE', branchIds: [branchId] });
    expect(added.status).toBe(201);
    const id = added.body.data.user.id as string;
    created.push(id);
    expect(added.body.data.user).toMatchObject({ username, status: 'WAITING', codeState: 'PENDING', branches: [{ id: branchId }] });
    expect(added.body.data.code).toMatch(/^[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$/);
    const responses = [
      added,
      await request(app).get('/api/v1/users').set(token),
      await request(app).get(`/api/v1/users/${id}`).set(token),
      await request(app).put(`/api/v1/users/${id}`).set(token).send({ fullName: 'Renamed' }),
      await request(app).post(`/api/v1/users/${id}/code`).set(token),
      await request(app).put(`/api/v1/users/${id}`).set(token).send({ isActive: false }),
      await request(app).delete(`/api/v1/users/${id}`).set(token),
    ];
    for (const response of responses) {
      expect(response.status).toBeLessThan(300);
      expect(JSON.stringify(response.body)).not.toMatch(HASH);
    }
    expect(responses[5].body.data).toMatchObject({ status: 'DEACTIVATED', codeState: 'NONE' });
    expect(requestWorkerCycle).toHaveBeenCalledTimes(5);
    const logs = await prisma.activityLog.findMany({ where: { entityId: id }, select: { details: true } });
    expect(logs).toHaveLength(5);
    expect(JSON.stringify(logs)).not.toMatch(HASH);
    expect(JSON.stringify(logs)).not.toContain(added.body.data.code.replace('-', ''));
  }, 30_000);

  it('refuses account setup once an admin exists', async () => {
    await person();
    const response = await request(app).post('/api/v1/auth/setup').send({ username: `late-${randomUUID()}`, password: 'password123', fullName: 'Too Late' });
    expect(response.status).toBe(403);
    expect((await request(app).get('/api/v1/auth/setup/status')).body.data).toEqual({ needsSetup: false });
  });

  it('lets an admin choose the first super admin once', async () => {
    const [a, b, staff] = [await person(), await person(), await person('EMPLOYEE')];
    const me = await request(app).get('/api/v1/auth/me').set(bearer(a));
    expect(me.body.data).toMatchObject({ isSuperAdmin: false, needsSuperAdmin: true });
    expect((await request(app).get('/api/v1/auth/me').set(bearer(staff, 'EMPLOYEE'))).body.data).not.toHaveProperty('needsSuperAdmin');
    expect((await request(app).post('/api/v1/auth/super-admin').set(bearer(staff, 'EMPLOYEE')).send({ userId: a })).status).toBe(403);
    expect((await request(app).post('/api/v1/auth/super-admin').set(bearer(a)).send({ userId: staff })).status).toBe(400);
    const candidates = await request(app).get('/api/v1/auth/super-admin').set(bearer(a));
    expect(candidates.body.data.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining([a, b]));

    const results = await Promise.allSettled([AuthService.chooseSuperAdmin(a, a), AuthService.chooseSuperAdmin(b, b)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await activeSupers()).toBe(1);
    expect((await request(app).post('/api/v1/auth/super-admin').set(bearer(a)).send({ userId: b })).status).toBe(403);
    expect((await request(app).get('/api/v1/auth/super-admin').set(bearer(a))).status).toBe(403);
  }, 30_000);
});
