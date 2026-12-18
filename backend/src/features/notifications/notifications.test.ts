import express from 'express';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  userNotification: { createMany: vi.fn(), findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
  user: { findMany: vi.fn() },
  cashBoxKeeper: { findMany: vi.fn() },
  payment: { findFirst: vi.fn() },
}));
vi.mock('../../lib/prisma', () => ({ prisma: db }));
import { NotificationsService, notificationCutoff } from './notifications.service';
import { notificationsRoutes } from './notifications.routes';
import { notifyAction, notifiesAction } from '../sync/worker/action-notifications';
import { errorHandler } from '../../middleware/error.middleware';

const n1 = '11111111-1111-4111-8111-111111111111';
const app = () => {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => { (req as unknown as { user: unknown }).user = { userId: 'me', role: 'EMPLOYEE' }; next(); });
  server.use('/notifications', notificationsRoutes);
  server.use(errorHandler);
  return server;
};

beforeEach(() => {
  vi.resetAllMocks();
  db.userNotification.createMany.mockImplementation(async ({ data }) => ({ count: data.length }));
  db.userNotification.count.mockResolvedValue(2);
  db.userNotification.updateMany.mockResolvedValue({ count: 1 });
});

describe('notifications', () => {
  it('writes one row per user and event, never to the actor, ignoring repeats', async () => {
    const count = await NotificationsService.notify(db as never, ['a', 'b', 'a', null, 'actor'], {
      kind: 'PAYMENT_RECORDED', title: 'Payment from Rami', amount: '25.00', currency: 'USD', dedupeKey: 'payment:p1',
    }, { except: 'actor' });
    expect(count).toBe(2);
    const { data, skipDuplicates } = db.userNotification.createMany.mock.calls[0]![0];
    expect(skipDuplicates).toBe(true);
    expect(data.map((row: { userId: string }) => row.userId)).toEqual(['a', 'b']);
    expect(data[0]).toMatchObject({ kind: 'PAYMENT_RECORDED', title: 'Payment from Rami', amount: '25.00', currency: 'USD', dedupeKey: 'payment:p1', body: null });
  });

  it('writes nothing when the only recipient is the actor', async () => {
    expect(await NotificationsService.notify(db as never, ['actor'], { kind: 'PRINT_DONE', title: 'x', dedupeKey: 'k' }, { except: 'actor' })).toBe(0);
    expect(db.userNotification.createMany).not.toHaveBeenCalled();
  });

  it('sends a handover to the box keepers, or to the admins when the box has none', async () => {
    db.cashBoxKeeper.findMany.mockResolvedValueOnce([{ userId: 'keeper' }]);
    expect(await NotificationsService.boxDeciders(db as never, 'box')).toEqual(['keeper']);
    db.cashBoxKeeper.findMany.mockResolvedValueOnce([]);
    db.user.findMany.mockResolvedValueOnce([{ id: 'admin' }]);
    expect(await NotificationsService.boxDeciders(db as never, 'box')).toEqual(['admin']);
  });

  it('lists only my own notifications from the last 14 days', async () => {
    const now = new Date('2026-12-16T10:00:00Z');
    db.userNotification.findMany.mockResolvedValue([{ id: n1, userId: 'me', kind: 'PRINT_DONE', title: 'Printed', body: null, amount: null, currency: null,
      branchId: null, entityType: 'print_job', entityId: 'j', route: '/print-requests', createdAt: now, readAt: null }]);
    const response = await request(app()).get('/notifications');
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ unread: 2, items: [expect.objectContaining({ id: n1, createdAt: now.toISOString(), readAt: null })] });
    const where = db.userNotification.findMany.mock.calls[0]![0].where;
    expect(where.userId).toBe('me');
    expect(Date.now() - where.createdAt.gte.getTime()).toBeGreaterThan(13.9 * 86400000);
    expect(notificationCutoff(now).toISOString()).toBe('2026-12-02T10:00:00.000Z');
  });

  it('marks read only my own unread rows; another user\'s id is not found', async () => {
    db.userNotification.findFirst.mockResolvedValueOnce({ id: n1 });
    expect((await request(app()).post(`/notifications/${n1}/read`)).body.data).toEqual({ unread: 2 });
    expect(db.userNotification.updateMany).toHaveBeenCalledWith({ where: { userId: 'me', id: { in: [n1] }, readAt: null }, data: { readAt: expect.any(Date) } });
    db.userNotification.findFirst.mockResolvedValueOnce(null);
    expect((await request(app()).post(`/notifications/${n1}/read`)).status).toBe(404);
    expect((await request(app()).post('/notifications/read-all')).body.data).toEqual({ unread: 0 });
    expect(db.userNotification.updateMany).toHaveBeenLastCalledWith({ where: { userId: 'me', readAt: null }, data: { readAt: expect.any(Date) } });
    expect((await request(app()).post('/notifications/read').send({ ids: ['bad'] })).status).toBe(400);
  });

  it('tells the phone user what the PC did with their action, quietly for lookups and photos', async () => {
    const action = { id: 'act-1', type: 'customer_payment.create', userId: 'staff', branchId: 'b' };
    await notifyAction(db as never, action, 'applied', {});
    await notifyAction(db as never, action, 'refused', { code: 'X', message: 'Amount too large / المبلغ كبير' });
    await notifyAction(db as never, action, 'failed', { reason: 'PC_ERROR' });
    const rows = db.userNotification.createMany.mock.calls.map(([call]) => call.data[0]);
    expect(rows.map((row: { kind: string; title: string; body: string | null }) => [row.kind, row.title, row.body])).toEqual([
      ['ACTION_APPLIED', 'Customer payment: received on the PC', null],
      ['ACTION_REFUSED', 'Customer payment: refused by the PC', 'Amount too large'],
      ['ACTION_FAILED', 'Customer payment: failed on the PC', expect.stringContaining('could not apply')],
    ]);
    expect(rows[0]).toMatchObject({ userId: 'staff', entityType: 'phone_action', entityId: 'act-1', dedupeKey: 'action:act-1:applied' });
    db.userNotification.createMany.mockClear();
    db.payment.findFirst.mockResolvedValueOnce({ totalAmount: new Prisma.Decimal(150), currency: 'USD', customerId: 'c1', customer: { name: 'Ahmad Khalil' }, branch: { name: 'Barja' } });
    await notifyAction(db as never, action, 'applied', {});
    expect(db.userNotification.createMany.mock.calls[0]![0].data[0]).toMatchObject({ title: 'Ahmad Khalil paid $150.00 · Barja', body: 'Received on the PC', route: '/customers/c1' });
    expect(notifiesAction('report.request')).toBe(false);
    expect(notifiesAction('expense.photo')).toBe(false);
    db.userNotification.createMany.mockClear();
    await notifyAction(db as never, { ...action, type: 'warranty.lookup' }, 'applied', {});
    expect(db.userNotification.createMany).not.toHaveBeenCalled();
  });
});
