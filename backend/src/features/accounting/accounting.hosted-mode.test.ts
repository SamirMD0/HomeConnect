import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { app } from '../../app';

vi.hoisted(() => { process.env.HOSTED_MODE = 'true'; });

describe('hosted mode accounting routing', () => {
  afterAll(() => { delete process.env.HOSTED_MODE; });

  it('never serves the books from the hosted relay', async () => {
    for (const path of ['/api/v1/accounting/settings', '/api/v1/accounting/opening/preview', '/api/v1/accounting/completeness']) {
      expect((await request(app).get(path)).status).toBe(404);
    }
  });
});
