import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRelayClient, type RelayClient } from './client';
import { RelayStore } from './store';
import { createRelayApp } from './app';
import { createUserCipher } from './user-crypto';
import type { AccountInput } from './inputs';

function testDatabase(url: string | undefined) {
  try {
    return Boolean(url && /_(test|ci)$/i.test(new URL(url).pathname.slice(1)));
  } catch {
    return false;
  }
}
const enabled = process.env.RUN_RELAY_DB_TESTS === '1' && testDatabase(process.env.RELAY_DATABASE_URL);

const userKey = randomBytes(32).toString('base64');
const cipher = createUserCipher(userKey);
const worker = 'worker-' + randomUUID();
const branch = randomUUID();
const PASSWORD = 'correct horse 1';
const CODE = 'ABCD2345';
const WRONG = { error: { code: 'WRONG_CREDENTIALS', message: 'Wrong username or password.' } };
let passwordHash: string, codeHash: string;

const account = (patch: Partial<AccountInput> = {}): AccountInput => ({
  id: randomUUID(), username: 'u' + randomUUID().slice(0, 8), fullName: 'Sara', role: 'EMPLOYEE',
  branchIds: [branch], active: true, passwordHash, codeHash: null, codeExpiresAt: null, credentialVersion: 1, ...patch,
});
const withCode = (patch: Partial<AccountInput> = {}) => account({
  passwordHash: null, codeHash, codeExpiresAt: new Date(Date.now() + 86400000).toISOString(), ...patch,
});

(enabled ? describe : describe.skip)('phone sign-in on the relay', () => {
  let db: RelayClient;
  let store: RelayStore;
  let time = Date.now();
  const made: string[] = [];
  const app = (now: () => number = () => time) => createRelayApp({ store, userKey, now, log: () => {},
    workerTokenSha256: createHash('sha256').update(worker).digest('hex') });
  let address = 0;
  /** Each call from its own address unless one is given, so IP counts stay separate. */
  const post = (server: ReturnType<typeof app>, path: 'login' | 'activate', body: object, ip = `10.0.${++address >> 8}.${address & 255}`) =>
    request(server).post('/relay/v1/auth/' + path).set('X-Forwarded-For', ip).send({ deviceName: 'Test phone', ...body });
  const login = (server: ReturnType<typeof app>, username: string, password = PASSWORD, ip?: string) =>
    post(server, 'login', { username, password }, ip);
  const activate = (server: ReturnType<typeof app>, username: string, newPassword = 'new password 1', code = CODE, ip?: string) =>
    post(server, 'activate', { username, code, newPassword }, ip);
  const sync = async (...users: AccountInput[]) => {
    made.push(...users.map(user => user.id));
    await store.replaceUsers(users, cipher);
  };
  const row = (id: string) => db.relayUser.findUniqueOrThrow({ where: { id } });
  const stored = async (id: string) => cipher.decrypt((await row(id)).passwordEnc, id, 'password');
  const pending = () => store.pendingForPc(cipher);

  beforeAll(async () => {
    db = createRelayClient();
    store = new RelayStore(db);
    passwordHash = await bcrypt.hash(PASSWORD, 4);
    codeHash = await bcrypt.hash(CODE, 4);
  });
  beforeEach(() => { vi.spyOn(console, 'info').mockImplementation(() => {}); time = Date.now(); });
  afterAll(async () => {
    vi.restoreAllMocks();
    if (!db) return;
    await db.relayDevice.deleteMany({ where: { userId: { in: made } } });
    await db.relayUser.deleteMany({});
    await db.relayWorker.update({ where: { id: 1 }, data: { usersSyncedAt: null } });
    await db.$disconnect();
  });

  it('is not ready before the first account list', async () => {
    await db.relayWorker.update({ where: { id: 1 }, data: { usersSyncedAt: null } });
    const response = await login(app(), 'anyone');
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('LOGIN_NOT_READY');
  });

  it('signs in with the fields of the QR payload and no address, and the phone works', async () => {
    const sara = account({ role: 'ACCOUNTANT' });
    await sync(sara);
    const server = app();
    const response = await login(server, sara.username);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(Object.keys(response.body).sort()).toEqual(['accountRole', 'branchIds', 'deviceId', 'role', 'token', 'userId', 'userName', 'username', 'v']);
    expect(response.body).toMatchObject({ v: 1, userId: sara.id, role: 'EMPLOYEE', accountRole: 'ACCOUNTANT', branchIds: [branch] });
    const me = await request(server).get('/relay/v1/device/me').set('Authorization', 'Bearer ' + response.body.token);
    expect(me.body).toMatchObject({ userId: sara.id, accountRole: 'ACCOUNTANT' });
    expect((await pending()).newDevices).toContainEqual(expect.objectContaining({ id: response.body.deviceId, userId: sara.id, name: 'Test phone' }));
    await store.announced([response.body.deviceId]);
    expect((await pending()).newDevices.map(device => device.id)).not.toContain(response.body.deviceId);
  });

  it('answers unknown, wrong, inactive and passwordless alike, and gives the branch message only after the password', async () => {
    const sara = account(), gone = account({ active: false }), fresh = withCode(), homeless = account({ branchIds: [] });
    await sync(sara, gone, fresh, homeless);
    const server = app();
    for (const [name, password] of [['nobody', PASSWORD], [sara.username, 'wrong'], [gone.username, PASSWORD],
      [fresh.username, PASSWORD], [homeless.username, 'wrong'], [sara.username.toUpperCase(), PASSWORD]]) {
      const response = await login(server, name, password);
      expect([response.status, response.body]).toEqual([401, WRONG]);
    }
    const response = await login(server, homeless.username);
    expect([response.status, response.body.error.code]).toEqual([403, 'NO_BRANCH']);
    expect(await db.relayDevice.count({ where: { userId: homeless.id } })).toBe(0);
  });

  it('slows repeated wrong passwords by 1, 2, 4, 8 then 15 minutes, across restarts, for real and unknown names', async () => {
    const sara = account();
    await sync(sara);
    for (const name of [sara.username, 'ghost-' + randomUUID()]) {
      let server = app();
      for (let i = 0; i < 4; i++) expect((await login(server, name, 'wrong')).status).toBe(401);
      for (const minutes of [1, 2, 4, 8, 15, 15]) {
        expect((await login(server, name, 'wrong')).status).toBe(401);
        // A real account's wait is in the database, so a restarted relay keeps it.
        if (name === sara.username) server = app();
        for (const password of ['wrong', PASSWORD]) {
          const refused = await login(server, name, password);
          expect([refused.status, refused.headers['retry-after']]).toEqual([429, String(minutes * 60)]);
        }
        time += minutes * 60_000;
      }
    }
    expect((await login(app(), sara.username)).status).toBe(200);
    expect(await row(sara.id)).toMatchObject({ failedLogins: 0, lockedUntil: null });
    // A list never clears the count.
    await login(app(), sara.username, 'wrong');
    await sync({ ...sara, fullName: 'Sara B' });
    expect((await row(sara.id)).failedLogins).toBe(1);
  });

  it('limits an address by its failures only, leaving the PC and signed-in phones alone', async () => {
    const sara = account();
    await sync(sara);
    const server = app();
    const phone = await login(server, sara.username, PASSWORD, '203.0.113.9');
    for (let i = 0; i < 25; i++) expect((await login(server, sara.username, PASSWORD, '203.0.113.9')).status).toBe(200);
    for (let i = 0; i < 20; i++) expect((await login(server, 'x' + i, 'wrong', '203.0.113.9')).status).toBe(401);
    const blocked = await login(server, sara.username, PASSWORD, '203.0.113.9');
    expect([blocked.status, blocked.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect((await activate(server, sara.username, 'new password 1', CODE, '203.0.113.9')).status).toBe(429);
    expect((await login(server, sara.username, PASSWORD, '203.0.113.10')).status).toBe(200);
    expect((await request(server).get('/relay/v1/device/me').set('Authorization', 'Bearer ' + phone.body.token)).status).toBe(200);
    expect((await request(server).get('/relay/v1/worker/state').set('Authorization', 'Bearer ' + worker)).status).toBe(200);
    time += 15 * 60_000;
    expect((await login(server, sara.username, PASSWORD, '203.0.113.9')).status).toBe(200);
  }, 30_000);

  it('uses a code with the PC off and hands the password back', async () => {
    const sara = withCode();
    await sync(sara);
    const server = app();
    expect((await activate(server, sara.username, 'short')).status).toBe(400);
    expect((await row(sara.id)).codeAttempts).toBe(0);
    const response = await activate(server, sara.username, 'my new password', ' abcd-2345 ');
    expect([response.status, response.body.username]).toEqual([200, sara.username]);
    expect(await row(sara.id)).toMatchObject({ codeEnc: null, codeExpiresAt: null, credentialPending: true, credentialVersion: 1 });
    expect((await login(server, sara.username, 'my new password')).status).toBe(200);
    const [waiting] = (await pending()).passwords.filter(entry => entry.id === sara.id);
    expect(waiting.version).toBe(1);
    expect(await bcrypt.compare('my new password', waiting.hash)).toBe(true);
    // The PC has saved it: its next list carries a higher version and settles the row.
    await sync({ ...sara, passwordHash: waiting.hash, codeHash: null, codeExpiresAt: null, credentialVersion: 2 });
    expect(await row(sara.id)).toMatchObject({ credentialPending: false, credentialVersion: 2 });
    expect(await stored(sara.id)).toBe(waiting.hash);
    expect((await pending()).passwords.map(entry => entry.id)).not.toContain(sara.id);
  });

  it('works once when the same code arrives twice at once', async () => {
    const sara = withCode();
    await sync(sara);
    const server = app();
    const answers = await Promise.all([activate(server, sara.username, 'first password'), activate(server, sara.username, 'other password')]);
    expect(answers.map(response => response.status).sort()).toEqual([200, 400]);
    expect(await db.relayDevice.count({ where: { userId: sara.id } })).toBe(1);
  });

  it('cancels a code after 5 wrong tries, keeps the count through lists, and tells the PC', async () => {
    const sara = withCode(), expired = withCode({ codeExpiresAt: new Date(Date.now() - 1000).toISOString() });
    await sync(sara, expired);
    const server = app();
    const invalid = { error: { code: 'INVALID_CODE', message: 'This code is not valid. Ask the super admin for a new one.' } };
    for (const name of ['nobody', expired.username]) expect((await activate(server, name)).body).toEqual(invalid);
    for (let i = 0; i < 5; i++) expect((await activate(server, sara.username, 'new password 1', 'ZZZZ9999')).body).toEqual(invalid);
    await sync(sara, expired);
    expect((await activate(server, sara.username)).body).toEqual(invalid);
    expect((await pending()).cancelledCodes).toContainEqual({ id: sara.id, version: 1 });
    await sync({ ...sara, codeHash: null, codeExpiresAt: null, credentialVersion: 2 }, expired);
    expect(await row(sara.id)).toMatchObject({ codeAttempts: 0, codeEnc: null });
    expect((await pending()).cancelledCodes.map(entry => entry.id)).not.toContain(sara.id);
  });

  it('keeps a code for an account with no branch yet', async () => {
    const sara = withCode({ branchIds: [] });
    await sync(sara);
    const response = await activate(app(), sara.username);
    expect([response.status, response.body.error.code]).toEqual([403, 'NO_BRANCH']);
    expect((await row(sara.id)).codeEnc).not.toBeNull();
    await sync({ ...sara, branchIds: [branch] });
    expect((await activate(app(), sara.username)).status).toBe(200);
  });

  it('lets a higher or a lower version replace a waiting password and its counts', async () => {
    for (const version of [6, 4]) {
      const sara = withCode({ credentialVersion: 5 });
      await sync(sara);
      expect((await activate(app(), sara.username)).status).toBe(200);
      const reset = await bcrypt.hash('set on the PC', 4);
      await sync({ ...sara, passwordHash: reset, codeHash: null, codeExpiresAt: null, credentialVersion: version });
      expect(await row(sara.id)).toMatchObject({ credentialPending: false, credentialVersion: version, codeAttempts: 0 });
      expect(await stored(sara.id)).toBe(reset);
    }
  });

  it('keeps a waiting password and the used code while the version is unchanged', async () => {
    const sara = withCode();
    await sync(sara);
    await activate(app(), sara.username);
    const before = await row(sara.id);
    await sync(sara);
    expect(await row(sara.id)).toEqual(before);
  });

  it('refuses the old code when a reset arrived first', async () => {
    const sara = withCode();
    await sync(sara);
    const next = 'EFGH6789';
    await sync({ ...sara, codeHash: await bcrypt.hash(next, 4), credentialVersion: 2 });
    expect((await activate(app(), sara.username)).status).toBe(400);
    expect((await activate(app(), sara.username, 'new password 1', next)).status).toBe(200);
  });

  it('writes nothing for an unchanged list, and takes a same-version change of presence', async () => {
    const sara = account(), fresh = withCode();
    await sync(sara, fresh);
    const before = await db.relayUser.findMany({ orderBy: { id: 'asc' } });
    await sync(sara, fresh);
    expect(await db.relayUser.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    // The code expired on the PC: same version, no code.
    await sync(sara, { ...fresh, codeHash: null, codeExpiresAt: null });
    expect(await row(fresh.id)).toMatchObject({ codeEnc: null, codeExpiresAt: null });
  });

  it('leaves passwords and codes alone for an older PC, and clears them for a removed account', async () => {
    const sara = account();
    await sync(sara);
    const { passwordHash: _p, codeHash: _c, codeExpiresAt: _e, credentialVersion: _v, ...older } = sara;
    const response = await request(app()).post('/relay/v1/worker/users').set('Authorization', 'Bearer ' + worker)
      .send({ users: [{ ...older, fullName: 'Older PC' }, { ...older, id: randomUUID(), username: 'boss' + sara.username, role: 'ADMIN' }] });
    expect(response.status).toBe(200);
    expect(await stored(sara.id)).toBe(passwordHash);
    await sync(account());
    expect(await row(sara.id)).toMatchObject({ active: false, passwordEnc: null });
  });

  it('refuses the device when the account was deactivated after the password check', async () => {
    const sara = account();
    await sync(sara);
    const checked = await row(sara.id);
    await sync({ ...sara, active: false, credentialVersion: 2 });
    expect(await store.createLoginDevice(checked, { id: randomUUID(), name: 'x', tokenSha256: randomUUID() })).toBeNull();
    expect(await db.relayDevice.count({ where: { userId: sara.id } })).toBe(0);
  });

  it('stores no usable hash, and re-encrypts when the key changes', async () => {
    const sara = account(), fresh = withCode();
    await sync(sara, fresh);
    const [{ dump }] = await db.$queryRaw<Array<{ dump: string }>>`SELECT json_agg(u)::text AS dump FROM relay_users u`;
    for (const secret of [passwordHash, codeHash, CODE, '$2b$']) expect(dump).not.toContain(secret);
    const other = createUserCipher(randomBytes(32).toString('base64'));
    expect((await store.pendingForPc(other)).keyId).not.toBe(cipher.keyId);
    await store.replaceUsers([sara, fresh], other);
    expect(other.decrypt((await row(sara.id)).passwordEnc, sara.id, 'password')).toBe(passwordHash);
    expect(other.decrypt((await row(fresh.id)).codeEnc, fresh.id, 'code')).toBe(codeHash);
    // A value cannot be moved to another row or field.
    expect(other.decrypt((await row(sara.id)).passwordEnc, fresh.id, 'password')).toBeNull();
    expect(other.decrypt((await row(sara.id)).passwordEnc, sara.id, 'code')).toBeNull();
  });

  it('runs two password checks at once, queues a few and then says try again', async () => {
    const sara = account();
    await sync(sara);
    const server = app();
    const statuses = (await Promise.all(Array.from({ length: 20 }, () => login(server, 'nobody' + randomUUID())))).map(r => r.status);
    expect(statuses.filter(status => status === 503).length).toBeGreaterThan(0);
    expect(statuses.filter(status => status === 401).length).toBeGreaterThanOrEqual(12);
    expect((await login(server, sara.username)).status).toBe(200);
  }, 30_000);

  it('logs and returns no name, password, code or hash', async () => {
    const sara = withCode();
    await sync(sara);
    const lines: unknown[] = [];
    vi.mocked(console.info).mockImplementation((...args) => { lines.push(args); });
    const server = createRelayApp({ store, userKey, log: entry => lines.push(entry),
      workerTokenSha256: createHash('sha256').update(worker).digest('hex') });
    const wrong = await activate(server, sara.username, 'secret password', 'ZZZZ9999', '198.51.100.7');
    const right = await activate(server, sara.username, 'secret password', CODE, '198.51.100.7');
    const text = JSON.stringify([lines, wrong.body, right.body]);
    for (const secret of ['secret password', 'ZZZZ9999', CODE, '$2b$', '198.51.100.7']) expect(text).not.toContain(secret);
    expect(JSON.stringify(lines)).not.toContain(sara.username);
    expect(JSON.stringify(lines)).toContain('"forwardedHops":1'.replaceAll('"', '\\"'));
  });

  it('refuses to start with a bad key', () => {
    expect(() => createRelayApp({ store, userKey: 'short', workerTokenSha256: 'a'.repeat(64) })).toThrow('RELAY_USER_KEY');
  });
});
