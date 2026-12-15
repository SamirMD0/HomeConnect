import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { service } = vi.hoisted(() => ({ service: { create: vi.fn(), list: vi.fn(), summary: vi.fn(), get: vi.fn(), markPrinted: vi.fn(), dismiss: vi.fn() } }));
vi.mock('./print-jobs.service', () => ({ PrintJobsService: service }));
vi.mock('../../lib/prisma', () => ({ prisma: {} }));
import { printJobsRoutes } from './print-jobs.routes';
import { errorHandler } from '../../middleware/error.middleware';

const scope = { mode: 'single', branchIds: ['branch-a'] };
const make = (role: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { user: unknown }).user = { userId: 'user-1', role }; (req as unknown as { branchScope: unknown }).branchScope = scope; next(); });
  app.use('/print-jobs', printJobsRoutes);
  app.use(errorHandler);
  return app;
};
const p1 = '11111111-1111-4111-8111-111111111111';
const body = { kind: 'PRICING_CARD', productIds: [p1], copies: 2, idempotencyKey: 'action-12345678' };

beforeEach(() => {
  vi.resetAllMocks();
  service.create.mockResolvedValue({ job: { id: 'job-1' }, replayed: false });
  service.list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });
  service.summary.mockResolvedValue({ waiting: 3 });
  service.markPrinted.mockResolvedValue({ id: 'job-1', status: 'PRINTED' });
  service.dismiss.mockResolvedValue({ id: 'job-1', status: 'DISMISSED' });
});

describe('print request routes', () => {
  it.each(['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'])('lets a %s request, list, print and dismiss', async (role) => {
    const app = make(role);
    expect((await request(app).post('/print-jobs').send(body)).status).toBe(201);
    expect((await request(app).get('/print-jobs')).status).toBe(200);
    expect((await request(app).get('/print-jobs/summary')).body.data).toEqual({ waiting: 3 });
    expect((await request(app).post(`/print-jobs/${p1}/printed`)).status).toBe(200);
    expect((await request(app).post(`/print-jobs/${p1}/dismiss`).send({ reason: 'No' })).status).toBe(200);
    expect(service.create).toHaveBeenCalledWith(expect.objectContaining({ ...body }), { userId: 'user-1', role }, scope);
  });

  it('answers a repeated request with 200 and the same job', async () => {
    service.create.mockResolvedValue({ job: { id: 'job-1' }, replayed: true });
    const res = await request(make('EMPLOYEE')).post('/print-jobs').send(body);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: 'job-1' });
  });

  it('refuses a bad request before the service is reached', async () => {
    const app = make('EMPLOYEE');
    const many = Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    for (const bad of [{ ...body, productIds: [] }, { ...body, productIds: many }, { ...body, copies: 0 }, { ...body, copies: 21 }, { ...body, kind: 'POSTER' },
      { ...body, idempotencyKey: 'short' }, { ...body, extra: 1 }, { ...body, productIds: ['x'] }])
      expect((await request(app).post('/print-jobs').send(bad)).status).toBe(400);
    expect(service.create).not.toHaveBeenCalled();
    expect((await request(app).get('/print-jobs/not-an-id')).status).toBe(400);
    expect((await request(app).get('/print-jobs?status=SOON')).status).toBe(400);
  });

  it('defaults to one copy', async () => {
    const { copies: _copies, ...noCopies } = body;
    await request(make('EMPLOYEE')).post('/print-jobs').send(noCopies);
    expect(service.create).toHaveBeenCalledWith(expect.objectContaining({ copies: 1 }), expect.anything(), scope);
  });
});
