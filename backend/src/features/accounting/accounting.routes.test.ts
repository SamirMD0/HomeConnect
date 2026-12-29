import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

const run = vi.hoisted(() => vi.fn((operation: (tx: unknown) => Promise<unknown>) => operation({})));
vi.mock('../financial/infrastructure/transaction', () => ({ runFinancialTransaction: run }));
vi.mock('../../lib/admin-verification', () => ({ requireCurrentAdmin: vi.fn().mockResolvedValue(undefined) }));
import { errorHandler } from '../../middleware/error.middleware';
import { accountingRoutes } from './accounting.routes';

function appFor(role: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { user: unknown }).user = { userId: '00000000-0000-4000-8000-000000000001', role }; next(); });
  app.use('/api/v1/accounting', accountingRoutes);
  app.use(errorHandler);
  return app;
}

describe('accounting routes', () => {
  it('refuses every non-admin role before opening a transaction', async () => {
    for (const role of ['STAFF', 'MANAGER', 'CASHIER', 'EMPLOYEE', 'ACCOUNTANT']) {
      const app = appFor(role);
      for (const [method, path] of [['post', '/events/00000000-0000-4000-8000-000000000002/rebuild'], ['post', '/events/00000000-0000-4000-8000-000000000002/accept'], ['get', '/settings'], ['patch', '/settings'], ['get', '/opening/preview'], ['post', '/opening'], ['post', '/catch-up'], ['get', '/completeness'], ['get', '/periods'], ['post', '/periods/close'], ['post', '/periods/reopen'], ['post', '/manual-journals'], ['post', '/manual-journals/00000000-0000-4000-8000-000000000002/reverse'], ['get', '/accounts'], ['get', '/reports/journal'], ['get', '/reports/ledger'], ['get', '/reports/trial-balance'], ['get', '/reports/profit-and-loss'], ['get', '/reports/balance-sheet'], ['get', '/reports/statements/customer/00000000-0000-4000-8000-000000000003'], ['get', '/reconciliation'], ['get', '/periods/2027/1'], ['get', '/entries/00000000-0000-4000-8000-000000000004'], ['get', '/events/00000000-0000-4000-8000-000000000002'], ['get', '/entries/00000000-0000-4000-8000-000000000004/trace']] as const) {
        expect((await request(app)[method](`/api/v1/accounting${path}`).send({})).status).toBe(403);
      }
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('validates the opening request before touching the database', async () => {
    const response = await request(appFor('ADMIN')).post('/api/v1/accounting/opening').send({ startDate: '2027-01-01', hash: 'not-a-hash' });
    expect(response.status).toBe(400);
    const month = await request(appFor('ADMIN')).post('/api/v1/accounting/periods/reopen').send({ year: 2027, month: 13 });
    expect(month.status).toBe(400);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
