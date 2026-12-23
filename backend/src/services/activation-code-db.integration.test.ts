import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app';
import { resetRateLimits } from '../features/scanner/scanner-rate-limit';
import { branchFixture } from '../test/branch-fixture';
import { isIsolatedTestDatabase } from '../test/database';
import { AuthService } from './auth.service';
import { UsersService } from './users.service';

vi.mock('../features/sync/worker/worker-control', async (original) => ({
  ...(await original<object>()),
  requestWorkerCycle: vi.fn(),
}));

const describeDatabase = process.env.RUN_FINANCIAL_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const prisma = new PrismaClient();
const REFUSED = 'This code is not valid. Ask the super admin for a new one.';
const PASSWORD = 'chosen-by-employee';

describeDatabase('one-time codes', () => {
  const created: string[] = [];
  let branchId: string;
  let actor: string;

  async function newEmployee() {
    const username = `code-${randomUUID()}`;
    const added = await UsersService.createUser({ username, fullName: 'New Employee', role: 'EMPLOYEE', branchIds: [branchId] }, actor);
    created.push(added.user.id);
    return { id: added.user.id, username, code: added.code };
  }
  const row = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });
  const wrong = (code: string) => (code.startsWith('A') ? 'B' : 'A') + code.slice(1);
  const use = (username: string, code: string, password = PASSWORD) => AuthService.activate(username, code, password);

  beforeAll(async () => {
    branchId = await branchFixture(prisma);
    actor = randomUUID();
    await prisma.user.create({ data: { id: actor, username: `code-super-${actor}`, password: 'x', fullName: 'Test Super', role: 'ADMIN', isSuperAdmin: true } });
    created.push(actor);
  });
  beforeEach(() => resetRateLimits());
  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { userId: { in: created } } });
    await prisma.userBranchAccess.deleteMany({ where: { OR: [{ userId: { in: created } }, { grantedById: { in: created } }] } });
    await prisma.user.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('takes a new employee from code to signed in, ignoring case, spaces and the dash', async () => {
    const { id, username, code } = await newEmployee();
    await expect(AuthService.login(username, PASSWORD)).rejects.toThrow('Invalid username or password');
    const response = await request(app).post('/api/v1/auth/activate')
      .send({ username: ` ${username} `, code: ` ${code.toLowerCase().replace('-', ' ')} `, newPassword: PASSWORD });
    expect(response.status).toBe(200);
    expect(response.body.data.user).toMatchObject({ id, role: 'EMPLOYEE', isSuperAdmin: false });
    expect(response.body.data.accessToken).toBeTruthy();
    expect(response.headers['set-cookie'][0]).toContain('refreshToken=');
    expect(JSON.stringify(response.body)).not.toMatch(/\$2[aby]\$|"password|codehash/i);
    expect(await row(id)).toMatchObject({ passwordSet: true, activationCodeHash: null, activationAttempts: 0, failedLoginAttempts: 0 });
    await expect(AuthService.login(username, PASSWORD)).resolves.toHaveProperty('accessToken');
  }, 30_000);

  it('works once, even when used twice at the same moment', async () => {
    const { username, code } = await newEmployee();
    const results = await Promise.allSettled([use(username, code, 'first-password'), use(username, code, 'other-password')]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(use(username, code)).rejects.toThrow(REFUSED);
  }, 30_000);

  it('keeps 5 wrong tries counted and then refuses the right code', async () => {
    const { id, username, code } = await newEmployee();
    for (let i = 0; i < 5; i += 1) await expect(use(username, wrong(code))).rejects.toThrow(REFUSED);
    expect((await row(id)).activationAttempts).toBe(5);
    await expect(use(username, code)).rejects.toThrow(REFUSED);
    expect((await UsersService.getUser(id)).codeState).toBe('CANCELLED');
  }, 30_000);

  it('refuses a short password without counting a try', async () => {
    const { id, username, code } = await newEmployee();
    const response = await request(app).post('/api/v1/auth/activate').send({ username, code, newPassword: 'short' });
    expect(response.status).toBe(400);
    expect((await row(id)).activationAttempts).toBe(0);
  });

  it('refuses expired, replaced, deactivated and unknown alike', async () => {
    const expired = await newEmployee();
    await prisma.user.update({ where: { id: expired.id }, data: { activationExpiresAt: new Date(Date.now() - 1000) } });
    await expect(use(expired.username, expired.code)).rejects.toThrow(REFUSED);
    expect((await UsersService.getUser(expired.id)).codeState).toBe('EXPIRED');

    const replaced = await newEmployee();
    const next = await UsersService.issueAccessCode(replaced.id, actor);
    await expect(use(replaced.username, replaced.code)).rejects.toThrow(REFUSED);
    await expect(use(replaced.username, next.code)).resolves.toHaveProperty('accessToken');

    const off = await newEmployee();
    await UsersService.updateUser(off.id, { isActive: false }, actor);
    await UsersService.updateUser(off.id, { isActive: true }, actor);
    await expect(use(off.username, off.code)).rejects.toThrow(REFUSED);
    await expect(use(`nobody-${randomUUID()}`, off.code)).rejects.toThrow(REFUSED);
  }, 30_000);

  it('leaves the current password working until the reset code is used, and unlocks the account', async () => {
    const { id, username, code } = await newEmployee();
    await use(username, code);
    const reset = await UsersService.issueAccessCode(id, actor);
    await expect(AuthService.login(username, PASSWORD)).resolves.toHaveProperty('accessToken');
    await prisma.user.update({ where: { id }, data: { failedLoginAttempts: 5, lockedUntil: new Date(Date.now() + 60_000) } });
    await use(username, reset.code, 'the-new-password');
    await expect(AuthService.login(username, PASSWORD)).rejects.toThrow('Invalid username or password');
    await expect(AuthService.login(username, 'the-new-password')).resolves.toHaveProperty('accessToken');
  }, 30_000);

  it('signs existing users in as before: an account made without the new columns keeps its password', async () => {
    const id = randomUUID();
    const username = `existing-${id}`;
    await prisma.user.create({ data: { id, username, password: await bcrypt.hash(PASSWORD, 4), fullName: 'Existing User' } });
    created.push(id);
    await expect(AuthService.login(username, PASSWORD)).resolves.toHaveProperty('accessToken');
    expect(await UsersService.getUser(id)).toMatchObject({ status: 'ACTIVE', codeState: 'NONE', isSuperAdmin: false });
  }, 30_000);

  it('limits how often one client may try', async () => {
    const attempt = () => request(app).post('/api/v1/auth/activate').send({ username: 'nobody', code: 'AAAA-AAAA', newPassword: PASSWORD });
    for (let i = 0; i < 10; i += 1) expect((await attempt()).status).toBe(400);
    expect((await attempt()).status).toBe(429);
  }, 30_000);
});
