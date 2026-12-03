import { PrismaClient, SalesReturnStockDisposition } from '@prisma/client';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../../app';
import { isIsolatedTestDatabase } from '../../../test/database';
import { FIXTURE_PASSWORD, ReturnPolicyFixture } from '../../../test/return-policy-fixture';
import { DashboardAnalyticsService } from '../../dashboard/dashboard.service';
import { SalesReturnRequestsService } from './sales-return-requests.service';
import { SalesReturnReversalsService } from './sales-return-reversals.service';
import { returnsWaitingForAdmin } from './sales-return-counts';

const describeDb = process.env.RUN_SALES_RETURN_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const db = new PrismaClient();
let fx: ReturnPolicyFixture;
const query = { range: 'month', includeArchived: false } as never;

describeDb('returns waiting for an admin', () => {
  beforeEach(async () => { fx = new ReturnPolicyFixture(db); await fx.setup(); });
  afterEach(async () => fx.cleanup(), 30_000);
  afterAll(() => db.$disconnect());

  const submit = async (user: { userId: string; role: string }, overrides = {}) => {
    const sale = await fx.sale();
    return SalesReturnRequestsService.submit(sale.orderId, fx.input(sale.itemId, overrides), user, {}, await fx.scope());
  };
  const counts = async () => returnsWaitingForAdmin(await fx.scope());
  /** Reads through the real cache, without a forced refresh. */
  const alert = async (role: string) =>
    (await DashboardAnalyticsService.alerts(query, { role }, await fx.scope())).data.alerts.find((row) => row.key === 'returns-waiting');

  it('counts requests and unreviewed accountant returns, and the dashboard follows each decision', async () => {
    const before = await counts();
    const alertBefore = (await alert('ADMIN'))?.count ?? 0;
    const approve = await submit(fx.employee);
    const reject = await submit(fx.accountant, { stockDisposition: SalesReturnStockDisposition.DAMAGED });
    const review = await submit(fx.accountant);
    const reverse = await submit(fx.accountant);
    if (approve.outcome !== 'REQUESTED' || reject.outcome !== 'REQUESTED' || review.outcome !== 'POSTED' || reverse.outcome !== 'POSTED') throw new Error('unexpected routing');
    const expectWaiting = async (requests: number, reviews: number) => {
      expect(await counts()).toEqual({ pendingRequests: before.pendingRequests + requests, awaitingReview: before.awaitingReview + reviews, total: before.total + requests + reviews });
      expect((await alert('ADMIN'))?.count ?? 0).toBe(alertBefore + requests + reviews);
    };
    await expectWaiting(2, 2);
    expect(await alert('ADMIN')).toMatchObject({ route: '/sales-returns', offenders: [] });
    const admin = { accountPassword: FIXTURE_PASSWORD, reason: 'Decided by the admin' };
    await SalesReturnRequestsService.approve(approve.request.id, admin, fx.admin, {}, await fx.scope());
    await expectWaiting(1, 2);
    await SalesReturnRequestsService.reject(reject.request.id, admin, fx.admin, {}, await fx.scope());
    await expectWaiting(0, 2);
    await SalesReturnReversalsService.markReviewed(review.salesReturn.id, fx.admin, await fx.scope());
    await expectWaiting(0, 1);
    await SalesReturnReversalsService.reverse(reverse.salesReturn.id, { ...admin, cashRefundRecovered: true }, fx.admin, {}, await fx.scope());
    await expectWaiting(0, 0);
  }, 60_000);

  it('never gives staff the admin count, and stays inside the branch scope', async () => {
    await submit(fx.employee);
    await submit(fx.accountant);
    for (const role of ['EMPLOYEE', 'ACCOUNTANT']) expect(await alert(role)).toBeUndefined();
    expect(await returnsWaitingForAdmin({ mode: 'single', branchIds: ['00000000-0000-4000-8000-000000000000'] })).toEqual({ pendingRequests: 0, awaitingReview: 0, total: 0 });
    const get = (user: { userId: string; role: string }) => request(app).get('/api/v1/sales-returns/counts')
      .set('Authorization', `Bearer ${jwt.sign(user, process.env.JWT_SECRET!)}`);
    expect((await request(app).get('/api/v1/sales-returns/counts')).status).toBe(401);
    for (const user of [fx.employee, fx.accountant]) {
      await db.userBranchAccess.create({ data: { userId: user.userId, branchId: (await fx.scope()).branchIds[0], grantedById: fx.admin.userId } });
      const response = await get(user);
      expect(response.status).toBe(403);
      expect(JSON.stringify(response.body)).not.toContain('pendingRequests');
    }
    const response = await get(fx.admin);
    expect(response.status).toBe(200);
    expect(response.body.data.pendingRequests).toBeGreaterThanOrEqual(1);
    await db.userBranchAccess.deleteMany({ where: { grantedById: fx.admin.userId } });
  }, 60_000);
});
