import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ upsert: vi.fn(), update: vi.fn() }));
vi.mock('../../../lib/prisma', () => ({ prisma: { syncWorkerState: mocks } }));
import { requireAuth } from '../../../middleware/auth.middleware';
import { errorHandler } from '../../../middleware/error.middleware';
import { workerRoutes } from './worker.routes';
import { decryptWorkerSecret, encryptWorkerSecret } from './worker-secret';
import { onWorkerRequest } from './worker-control';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';

const app = express().use(express.json()).use('/worker', requireAuth, workerRoutes).use(errorHandler);
const auth = (role = 'ADMIN') => 'Bearer ' + jwt.sign({ userId: 'user', role }, process.env.JWT_SECRET!);
const settings = { enabled: true, relayUrl: 'https://relay.example.com', openingStart: '07:00', openingEnd: '22:00' };
describe('worker settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.upsert.mockResolvedValue({ ...settings, workerSecretEncrypted: 'private-ciphertext',
      openingStart: new Date('1970-01-01T07:00:00Z'), openingEnd: new Date('1970-01-01T22:00:00Z') });
    mocks.update.mockResolvedValue({});
  });
  it('never returns encrypted or plaintext secrets', async () => {
    const response = await request(app).get('/worker').set('Authorization', auth());
    expect(response.status).toBe(200);
    expect(response.body.data.secretConfigured).toBe(true);
    expect(JSON.stringify(response.body)).not.toMatch(/private-ciphertext|workerSecret/);
  });
  it('creates a strong secret once, saves only encrypted bytes and returns its exact SHA-256',async()=>{
    const response=await request(app).post('/worker/secret').set('Authorization',auth()).send({});expect(response.status).toBe(200);expect(response.headers['cache-control']).toBe('no-store');
    const{secret,sha256}=response.body.data;expect(secret).toMatch(/^[0-9a-f]{64}$/);expect(sha256).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(decryptWorkerSecret(mocks.update.mock.calls[0][0].data.workerSecretEncrypted)).toBe(secret);
    const later=await request(app).get('/worker').set('Authorization',auth());expect(JSON.stringify(later.body)).not.toContain(secret);
    expect((await request(app).post('/worker/secret').set('Authorization',auth('EMPLOYEE')).send({})).status).toBe(403);
    expect((await request(app).post('/worker/secret').set('Authorization',auth()).send({pin:'no'})).status).toBe(400);
  });
  it('redacts database failures before passing them to HTTP error logging', async () => {
    mocks.upsert.mockRejectedValueOnce(new Error('private-ciphertext plaintext-secret'));
    const response = await request(app).get('/worker').set('Authorization', auth());
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('SYNC_SETTINGS_UNAVAILABLE');
    expect(JSON.stringify(response.body)).not.toMatch(/private-ciphertext|plaintext-secret/);
  });
  it.each(['http://example.com', 'https://user:password@example.com', 'https://example.com/?secret=bad'])('rejects unsafe relay address %s', async relayUrl => {
    expect((await request(app).put('/worker').set('Authorization', auth()).send({ ...settings, relayUrl })).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it('encrypts a new secret and keeps it write-only', async () => {
    const response = await request(app).put('/worker').set('Authorization', auth()).send({ ...settings, workerSecret: 'very-private' });
    expect(response.status).toBe(200);
    const stored = mocks.update.mock.calls[0][0].data.workerSecretEncrypted;
    expect(stored).not.toContain('very-private');
    expect(decryptWorkerSecret(stored)).toBe('very-private');
    expect(JSON.stringify(response.body)).not.toContain('very-private');
    expect(encryptWorkerSecret('very-private')).not.toBe(stored);
  });
  it('makes this PC the main one: admin only, claim, then send everything again', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'hc-main-'));
    const relay = vi.fn(async () => Response.json({ ok: true }));
    const cycle = vi.fn();
    vi.stubGlobal('fetch', relay);
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('HOME_CONNECT_CONFIG_DIR', directory);
    onWorkerRequest(cycle);
    mocks.upsert.mockResolvedValue({ ...settings, workerSecretEncrypted: encryptWorkerSecret('shared') });
    const claim = (role = 'ADMIN') => request(app).post('/worker/make-main').set('Authorization', auth(role)).send({});
    try {
      expect((await claim('EMPLOYEE')).status).toBe(403);
      expect(relay).not.toHaveBeenCalled();
      expect((await claim()).status).toBe(200);
      const [url, init] = relay.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
      expect(url).toBe('https://relay.example.com/relay/v1/worker/installation/claim');
      expect(init.headers['X-HC-Installation']).toMatch(/^[0-9a-f-]{36}$/);
      expect(mocks.update.mock.calls[0][0].data).toMatchObject({ usersPushedHash: null, snapshotDone: false, lastError: null, lastCycleAt: null });
      expect(mocks.update.mock.calls[0][0].data).toHaveProperty('snapshotProgress');
      await new Promise(resolve => setImmediate(resolve));
      expect(cycle).toHaveBeenCalledOnce();
    } finally {
      onWorkerRequest(() => {});
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it.each(['get', 'put', 'post'] as const)('denies employee %s before accessing state', async method => {
    expect((await request(app)[method](method === 'post' ? '/worker/run-now' : '/worker').set('Authorization', auth('EMPLOYEE')).send(settings)).status).toBe(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
