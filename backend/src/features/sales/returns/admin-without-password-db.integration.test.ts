import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../app';
import { clearUserSessionStatusCache } from '../../../lib/user-session-status';
import { branchFixture } from '../../../test/branch-fixture';
import { isIsolatedTestDatabase } from '../../../test/database';
import { FIXTURE_PASSWORD, ReturnPolicyFixture } from '../../../test/return-policy-fixture';

// The real session lookup: these tests are about tokens older than a role change.
vi.unmock('../../../lib/user-session-status');

const describeDb = process.env.RUN_SALES_RETURN_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const db = new PrismaClient();
let fx: ReturnPolicyFixture;
const token = (user: { userId: string; role: string }) => jwt.sign(user, process.env.JWT_SECRET as string, { expiresIn: '1h' });
const call = (user: { userId: string; role: string }, method: 'post' | 'patch', path: string, body: object) =>
  request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token(user)}`).send(body);
/** Nothing, what an older client sends, and an empty field. */
const PASSWORDS = [{}, { accountPassword: 'not-the-password' }, { accountPassword: '' }];
const REASON = 'Admin correction';
const openSale = async () => {
  const sale = await fx.sale();
  await db.salesOrder.update({ where: { id: sale.orderId }, data: { fulfillmentStatus: 'CONFIRMED', deliveredAt: null } });
  return sale;
};
const returnBody = (itemId: string, extra: object) => {
  const { accountPassword: _password, ...body } = fx.input(itemId);
  return { ...body, ...extra };
};
const presetBody = (name: string) => ({
  name, productType: null, expensePercent: '10', profitPercent: '7', discountBufferPercent: '7', installmentMarkupPercent: '20',
  downPaymentPercent: '40', defaultInstallmentMonths: 3, calculationMode: 'COMPOUND', roundingMode: 'NONE', notes: null, reason: REASON,
});

describeDb('signed-in admins are not asked for a password', () => {
  beforeEach(async () => {
    clearUserSessionStatusCache();
    fx = new ReturnPolicyFixture(db);
    await fx.setup({ perReturn: '1000', daily: '5000' });
    // Every user may open the branch, so a refusal below is about the role.
    const branchId = await branchFixture(db);
    await db.userBranchAccess.createMany({ skipDuplicates: true, data: [fx.admin, fx.employee, fx.accountant].map(({ userId }) => ({ userId, branchId, grantedById: fx.admin.userId })) });
  });
  afterEach(async () => {
    const actors = { in: [fx.admin.userId, fx.employee.userId, fx.accountant.userId] };
    await db.serviceAudit.deleteMany({ where: { changedById: actors } });
    await db.userBranchAccess.deleteMany({ where: { userId: actors } });
    await db.pricingPreset.deleteMany({ where: { createdById: actors } });
    await fx.cleanup();
  }, 30_000);
  afterAll(() => db.$disconnect());

  it.each(PASSWORDS)('cancels a sale with no reason and %o as the password', async (extra) => {
    const sale = await openSale();
    const response = await call(fx.admin, 'post', `/sales-orders/${sale.orderId}/cancel`, extra);
    expect(response.status).toBe(200);
    const order = await db.salesOrder.findUniqueOrThrow({ where: { id: sale.orderId } });
    expect(order).toMatchObject({ fulfillmentStatus: 'CANCELLED', cancelledById: fx.admin.userId, cancelledReason: 'Cancelled by admin' });
    expect(await db.salesAudit.findFirst({ where: { salesOrderId: sale.orderId, action: 'CANCEL' } })).toMatchObject({ reason: 'Cancelled by admin', changedById: fx.admin.userId });
    expect(await db.adminVerificationLog.findMany({ where: { userId: fx.admin.userId }, select: { action: true, outcome: true }, orderBy: { action: 'asc' } })).toEqual([
      { action: 'CANCEL_SALES_ORDER', outcome: 'SUCCESS' },
      { action: 'SALE_CANCEL_RESTORE', outcome: 'SUCCESS' },
    ]);
  }, 30_000);

  it('still accepts, and ignores, the reason an older client sends with a cancel', async () => {
    const sale = await openSale();
    expect((await call(fx.admin, 'post', `/sales-orders/${sale.orderId}/cancel`, { reason: 'Old client text', accountPassword: 'x' })).status).toBe(200);
    expect((await db.salesOrder.findUniqueOrThrow({ where: { id: sale.orderId } })).cancelledReason).toBe('Cancelled by admin');
  }, 30_000);

  it('posts a return once, whether or not the replay carries a password', async () => {
    const sale = await fx.sale();
    const body = returnBody(sale.itemId, {});
    const responses = [];
    for (const extra of PASSWORDS) responses.push(await call(fx.admin, 'post', `/sales-orders/${sale.orderId}/return`, { ...body, ...extra }));
    expect(responses.map((response) => response.body.data.id)).toEqual(Array(3).fill(responses[0].body.data.id));
    expect(await db.salesReturn.count({ where: { salesOrderId: sale.orderId } })).toBe(1);
    const reversed = await call(fx.admin, 'post', `/sales-returns/${responses[0].body.data.id}/reverse`, { reason: REASON, cashRefundRecovered: true });
    expect(reversed.status).toBeLessThan(300);
  }, 30_000);

  it('decides staff requests, while staff still need their own password', async () => {
    const sale = await fx.sale();
    const path = `/sales-orders/${sale.orderId}/return`;
    for (const user of [fx.employee, fx.accountant]) {
      expect((await call(user, 'post', path, returnBody(sale.itemId, {}))).status).toBe(400);
      expect((await call(user, 'post', path, returnBody(sale.itemId, { accountPassword: 'wrong' }))).status).toBe(401);
    }
    const submit = () => call(fx.employee, 'post', path, returnBody(sale.itemId, { accountPassword: FIXTURE_PASSWORD }));
    const first = await submit();
    expect(first.status).toBe(202);
    expect((await call(fx.admin, 'post', `/sales-returns/requests/${first.body.data.id}/reject`, { reason: REASON })).status).toBe(200);
    const second = await submit();
    expect((await call(fx.admin, 'post', `/sales-returns/requests/${second.body.data.id}/approve`, { accountPassword: 'old client' })).status).toBe(200);
  }, 30_000);

  it('takes stock, product and pricing changes', async () => {
    const { productId } = await fx.sale({ stockAfterSale: 5 });
    for (const [index, extra] of PASSWORDS.entries()) {
      const status = async (method: 'post' | 'patch', path: string, body: object) => (await call(fx.admin, method, path, { ...body, ...extra })).status;
      expect(await status('post', `/products/${productId}/stock-movements`, { movementType: 'MANUAL_REMOVE', quantity: 1, reason: REASON })).toBe(201);
      expect(await status('patch', `/products/${productId}/pricing`, { costPrice: `${10 + index}.00`, reason: REASON })).toBe(200);
      expect(await status('post', `/products/${productId}/archive`, { reason: REASON })).toBe(200);
      expect(await status('post', `/products/${productId}/restore`, { reason: REASON })).toBe(200);
      expect(await status('post', '/pricing-presets', presetBody(`Preset ${randomUUID()}`))).toBe(201);
    }
    // 2.10.2: archive and restore need no typed reason either; the audit gets a fixed one.
    expect((await call(fx.admin, 'post', `/products/${productId}/archive`, {})).status).toBe(200);
    expect((await call(fx.admin, 'post', `/products/${productId}/restore`, {})).status).toBe(200);
    const log = JSON.stringify(await db.serviceAudit.findMany({ where: { changedById: fx.admin.userId } }));
    expect(log).not.toContain('not-the-password');
  }, 30_000);

  const guarded = (sale: { orderId: string; itemId: string; productId: string }) => {
    const id = randomUUID();
    return [
      ['post', `/sales-orders/${sale.orderId}/cancel`, {}],
      ['post', `/sales-orders/${sale.orderId}/restore`, { status: 'DRAFT', reason: REASON }],
      ['post', `/sales-orders/${sale.orderId}/payment`, { paidAmount: '1.00', reason: REASON }],
      ['post', `/sales-orders/${sale.orderId}/unlink-financial`, { reason: REASON }],
      ['post', `/sales-returns/requests/${id}/approve`, {}],
      ['post', `/sales-returns/requests/${id}/reject`, { reason: REASON }],
      ['post', `/sales-returns/${id}/reverse`, { reason: REASON }],
      ['post', `/products/${sale.productId}/stock-movements`, { movementType: 'MANUAL_REMOVE', quantity: 1, reason: REASON }],
      ['post', `/inventory/receivings/${id}/void`, { reason: REASON }],
      ['patch', `/products/${sale.productId}/pricing`, { costPrice: '10.00', reason: REASON }],
      ['post', `/products/${sale.productId}/archive`, { reason: REASON }],
      ['patch', `/products/${sale.productId}/features`, { featureHighlights: [] }],
      ['post', `/products/${sale.productId}/label/secret-preview`, { includePriceCode: true, includePrice: true, hiddenPricingPresetId: id, encodingPresetId: id }],
      ['post', '/pricing-presets', presetBody(`Preset ${id}`)],
      ['patch', '/shop-profile', { categoryDefaultTemplates: { TV: null } }],
      ['post', `/debts/${id}/cancel`, { reason: REASON }],
      ['post', '/suppliers', { name: `Supplier ${id}` }],
    ] as Array<['post' | 'patch', string, object]>;
  };

  it.each(['EMPLOYEE', 'ACCOUNTANT', 'demoted', 'deactivated'])('refuses %s everywhere, with or without a password', async (who) => {
    const sale = await fx.sale({ stockAfterSale: 5 });
    await db.salesOrder.update({ where: { id: sale.orderId }, data: { fulfillmentStatus: 'CONFIRMED' } });
    let user = who === 'EMPLOYEE' ? fx.employee : fx.accountant;
    if (who === 'demoted' || who === 'deactivated') {
      user = fx.admin;
      await db.user.update({ where: { id: user.userId }, data: who === 'demoted' ? { role: 'EMPLOYEE' } : { isActive: false } });
    }
    for (const [method, path, body] of guarded(sale)) {
      for (const extra of [{}, { accountPassword: FIXTURE_PASSWORD }]) {
        const { status } = await call(user, method, path, { ...body, ...extra });
        expect(`${path} ${status}`).toBe(`${path} ${who === 'deactivated' ? 401 : 403}`);
      }
    }
    expect((await db.salesOrder.findUniqueOrThrow({ where: { id: sale.orderId } })).fulfillmentStatus).toBe('CONFIRMED');
    expect((await db.product.findUniqueOrThrow({ where: { id: sale.productId } })).stockQuantity).toBe(5);
  }, 60_000);
});
