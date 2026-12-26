import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../middleware/error.middleware';
import { StockTransfersService } from './stock-transfers.service';
import { stockTransfersRoutes } from './stock-transfers.routes';

const app = express();
app.use(express.json());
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

describe('transfer send places', () => {
  const send = vi.spyOn(StockTransfersService, 'send');
  const id = '11111111-1111-4111-8111-111111111111', warehouseId = '55555555-5555-4555-8555-555555555555';
  beforeEach(() => { send.mockReset(); send.mockResolvedValue({ id } as never); });

  it('takes a place named by its line or, from a phone, by its product, and none from older clients', async () => {
    for (const body of [{}, { places: [{ lineId: id, warehouseId }] }, { places: [{ productId: id, warehouseId }] }]) {
      await request(app).post(`/transfers/${id}/send`).send(body).expect(200);
      expect(send.mock.calls.at(-1)![3]).toEqual(body);
    }
    await request(app).post(`/transfers/${id}/send`).send({ places: [{ warehouseId }] }).expect(400);
    await request(app).post(`/transfers/${id}/send`).send({ places: [{ lineId: id, productId: id, warehouseId }] }).expect(400);
  });
});
