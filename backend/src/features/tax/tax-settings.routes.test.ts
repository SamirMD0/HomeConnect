import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
  taxSettings: vi.fn().mockResolvedValue({ profiles: [], productsWithOwnProfile: 0 }),
  setDefaultTaxProfile: vi.fn().mockResolvedValue({ profiles: [], productsWithOwnProfile: 0 }),
  applyDefaultToAllProducts: vi.fn().mockResolvedValue({ updated: 0 }),
}));
vi.mock('./tax-settings.service', () => service);
import { errorHandler } from '../../middleware/error.middleware';
import { taxSettingsRoutes } from './tax-settings.routes';

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
function appFor(role: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { user: unknown }).user = { userId: ADMIN_ID, role }; next(); });
  app.use('/api/v1/admin/tax-settings', taxSettingsRoutes);
  app.use(errorHandler);
  return app;
}

describe('tax settings routes', () => {
  it('refuses employees and accountants on every route', async () => {
    for (const role of ['EMPLOYEE', 'ACCOUNTANT']) {
      const app = appFor(role);
      expect((await request(app).get('/api/v1/admin/tax-settings')).status).toBe(403);
      expect((await request(app).put('/api/v1/admin/tax-settings/default').send({ taxProfileId: ADMIN_ID })).status).toBe(403);
      expect((await request(app).post('/api/v1/admin/tax-settings/products/apply-default').send({ expectedCount: 1 })).status).toBe(403);
    }
    expect(service.taxSettings).not.toHaveBeenCalled();
    expect(service.setDefaultTaxProfile).not.toHaveBeenCalled();
    expect(service.applyDefaultToAllProducts).not.toHaveBeenCalled();
  });

  it('lets an admin pick the default and apply it to products, with no password', async () => {
    const app = appFor('ADMIN');
    expect((await request(app).get('/api/v1/admin/tax-settings')).status).toBe(200);
    expect((await request(app).put('/api/v1/admin/tax-settings/default').send({ taxProfileId: ADMIN_ID })).status).toBe(200);
    expect(service.setDefaultTaxProfile).toHaveBeenCalledWith({ taxProfileId: ADMIN_ID, userId: ADMIN_ID });
    expect((await request(app).post('/api/v1/admin/tax-settings/products/apply-default').send({ expectedCount: 3 })).status).toBe(200);
    expect(service.applyDefaultToAllProducts).toHaveBeenCalledWith({ expectedCount: 3, userId: ADMIN_ID });
  });

  it('validates the input before calling the service', async () => {
    const app = appFor('ADMIN');
    expect((await request(app).put('/api/v1/admin/tax-settings/default').send({ taxProfileId: 'nope' })).status).toBe(400);
    expect((await request(app).post('/api/v1/admin/tax-settings/products/apply-default').send({ expectedCount: -1 })).status).toBe(400);
  });
});
