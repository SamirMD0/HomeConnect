import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../middleware/error.middleware';
import { StockTransfersService } from './stock-transfers.service';
import { stockTransfersRoutes } from './stock-transfers.routes';

const app = express();
app.use((req, _res, next) => { req.user = { userId: 'u1', role: 'EMPLOYEE' } as typeof req.user; req.branchScope = { mode: 'single', branchIds: ['b1'] }; next(); });
app.use('/transfers', stockTransfersRoutes);
app.use(errorHandler);

describe('transfer list query', () => {
  const list = vi.spyOn(StockTransfersService, 'list');
  beforeEach(() => { list.mockReset(); list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 }); });

  it('passes no filters for the request older clients send', async () => {
    const response = await request(app).get('/transfers?page=1&pageSize=25');
    expect(response.status).toBe(200);
    expect(list).toHaveBeenCalledWith(expect.anything(), expect.anything(), 1, 25, {});
    expect(response.body.meta.pagination).toEqual({ page: 1, pageSize: 25, totalItems: 0, totalPages: 0 });
  });

  it('passes a valid status and date range', async () => {
    await request(app).get('/transfers?status=SENT&dateFrom=2026-12-01&dateTo=2026-12-09');
    expect(list).toHaveBeenCalledWith(expect.anything(), expect.anything(), 1, 25, { status: 'SENT', dateFrom: '2026-12-01', dateTo: '2026-12-09' });
  });

  it.each(['status=LOST', 'status=SENT&status=DRAFT', 'status=', 'dateFrom=2026-02-30', 'dateFrom=01-12-2026', 'dateTo=tomorrow'])('refuses %s', async (query) => {
    const response = await request(app).get(`/transfers?${query}`);
    expect(response.status).toBe(400);
    expect(list).not.toHaveBeenCalled();
  });
});
