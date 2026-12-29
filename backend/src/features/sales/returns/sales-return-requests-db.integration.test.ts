import { randomUUID } from 'node:crypto';
import { Currency, PrismaClient, SalesReturnStockDisposition } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isIsolatedTestDatabase } from '../../../test/database';
import { daysAgo, FIXTURE_PASSWORD, ReturnPolicyFixture } from '../../../test/return-policy-fixture';
import { WarehousesService } from '../../inventory/warehouses/warehouses.service';
import { SalesOrdersService } from '../sales-orders/sales-orders.service';
import { SalesReturnRequestsService } from './sales-return-requests.service';

const describeDb = process.env.RUN_SALES_RETURN_DB_TESTS === '1' && isIsolatedTestDatabase(process.env.DATABASE_URL) ? describe : describe.skip;
const db = new PrismaClient();
let fx: ReturnPolicyFixture;

const submit = async (sale: { orderId: string; itemId: string }, user: { userId: string; role: string }, overrides: Parameters<ReturnPolicyFixture['input']>[1] = {}) =>
  SalesReturnRequestsService.submit(sale.orderId, fx.input(sale.itemId, overrides), user, {}, await fx.scope());
const stock = async (productId: string) => (await db.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;
const returns = (orderId: string) => db.salesReturn.count({ where: { salesOrderId: orderId } });

describeDb('returns policy: requests, limits and approval (section 12)', () => {
  beforeEach(async () => { fx = new ReturnPolicyFixture(db); await fx.setup(); });
  afterEach(async () => fx.cleanup(), 30_000);
  afterAll(() => db.$disconnect());

  async function expectRequestOnly(result: Awaited<ReturnType<typeof submit>>, sale: { orderId: string; productId: string; debtId: string | null }, reasons: string[]) {
    expect(result.outcome).toBe('REQUESTED');
    if (result.outcome === 'REQUESTED') expect(result.request.approvalReasons).toEqual(reasons);
    expect(await returns(sale.orderId)).toBe(0);
    expect(await stock(sale.productId)).toBe(0);
    expect((await db.salesOrder.findUniqueOrThrow({ where: { id: sale.orderId } })).fulfillmentStatus).toBe('DELIVERED');
    expect(await db.cashRefund.count({ where: { salesReturn: { salesOrderId: sale.orderId } } })).toBe(0);
    if (sale.debtId) expect(await db.salesReturnReceivableAllocation.count({ where: { debtId: sale.debtId } })).toBe(0);
  }

  it('posts an accountant return on day 2 within the limits and puts it on the review list', async () => {
    const sale = await fx.sale({ deliveredDaysAgo: 2 });
    expect((await submit(sale, fx.accountant)).outcome).toBe('POSTED');
    expect(await stock(sale.productId)).toBe(1);
    expect(await db.salesReturn.findFirstOrThrow({ where: { salesOrderId: sale.orderId } })).toMatchObject({
      reviewStatus: 'PENDING_REVIEW', processedByRole: 'ACCOUNTANT', processedById: fx.accountant.userId,
    });
  }, 30_000);

  it('stores day 3, a damaged item and an over-limit return as requests with no effect', async () => {
    const late = await fx.sale({ deliveredDaysAgo: 3, debt: 50 });
    await expectRequestOnly(await submit(late, fx.accountant), late, ['AFTER_TWO_DAYS']);
    const damaged = await fx.sale();
    await expectRequestOnly(await submit(damaged, fx.accountant, { stockDisposition: SalesReturnStockDisposition.DAMAGED }), damaged, ['DAMAGED_OR_QUARANTINE']);
    const large = await fx.sale({ unitPrice: 201 });
    await expectRequestOnly(await submit(large, fx.accountant), large, ['OVER_RETURN_LIMIT']);
  }, 30_000);

  it('checks a named warehouse when asked, and approves to the shop floor once it is switched off', async () => {
    const warehouse = async () => (await WarehousesService.create({ name: `Return store ${randomUUID().slice(0, 8)}` }, fx.admin, await fx.scope())).id;
    const ask = async (sale: { orderId: string; itemId: string }, warehouseId: string) => {
      const input = fx.input(sale.itemId);
      return SalesReturnRequestsService.submit(sale.orderId, { ...input, items: input.items.map((item) => ({ ...item, warehouseId })) }, fx.accountant, {}, await fx.scope());
    };
    const approve = async (result: Awaited<ReturnType<typeof ask>>) => {
      if (result.outcome !== 'REQUESTED') throw new Error('Expected a request');
      await SalesReturnRequestsService.approve(result.request.id, { reason: 'Agreed' }, fx.admin, {}, await fx.scope());
    };
    const held = (productId: string) => db.warehouseStock.aggregate({ where: { productId }, _sum: { quantity: true } }).then((row) => row._sum.quantity ?? 0);

    const wrong = await fx.sale({ deliveredDaysAgo: 3 });
    await expect(ask(wrong, randomUUID())).rejects.toThrow(/Warehouse not found/);
    expect(await db.salesReturnRequest.count({ where: { salesOrderId: wrong.orderId } })).toBe(0);

    const kept = await fx.sale({ deliveredDaysAgo: 3 });
    await approve(await ask(kept, await warehouse()));
    expect([await stock(kept.productId), await held(kept.productId)]).toEqual([1, 1]);

    const closed = await fx.sale({ deliveredDaysAgo: 3 });
    const closing = await warehouse();
    const waiting = await ask(closed, closing);
    await WarehousesService.update(closing, { isActive: false }, fx.admin, await fx.scope());
    await approve(waiting);
    expect([await stock(closed.productId), await held(closed.productId)]).toEqual([1, 0]);
  }, 30_000);

  it('counts the daily limit across sales', async () => {
    for (const unitPrice of [200, 200]) expect((await submit(await fx.sale({ unitPrice }), fx.accountant)).outcome).toBe('POSTED');
    const third = await fx.sale({ unitPrice: 101 });
    await expectRequestOnly(await submit(third, fx.accountant), third, ['OVER_DAILY_LIMIT']);
  }, 30_000);

  it('does not let two simultaneous returns both slip under the daily limit', async () => {
    await fx.cleanup(); fx = new ReturnPolicyFixture(db); await fx.setup({ daily: '300' });
    const sales = [await fx.sale({ unitPrice: 200 }), await fx.sale({ unitPrice: 200 })];
    const outcomes = await Promise.all(sales.map((sale) => submit(sale, fx.accountant)));
    expect(outcomes.map((result) => result.outcome).sort()).toEqual(['POSTED', 'REQUESTED']);
  }, 30_000);

  it('checks an LBP return in USD at the sale rate', async () => {
    const within = await fx.sale({ currency: Currency.LBP, rate: 89500, unitPrice: 17_900_000 });
    expect((await submit(within, fx.accountant)).outcome).toBe('POSTED');
    const above = await fx.sale({ currency: Currency.LBP, rate: 89500, unitPrice: 18_000_000 });
    await expectRequestOnly(await submit(above, fx.accountant), above, ['OVER_RETURN_LIMIT']);
  }, 30_000);

  it('turns every employee return into a request, replays it, and allows one pending request per sale', async () => {
    const sale = await fx.sale({ debt: 40 });
    const input = fx.input(sale.itemId);
    const first = await SalesReturnRequestsService.submit(sale.orderId, input, fx.employee, {}, await fx.scope());
    await expectRequestOnly(first, sale, ['EMPLOYEE']);
    expect(await SalesReturnRequestsService.submit(sale.orderId, input, fx.employee, {}, await fx.scope())).toEqual(first);
    await expect(submit(sale, fx.employee)).rejects.toMatchObject({ statusCode: 409 });
    expect(JSON.stringify(await db.salesReturnRequest.findMany({ where: { salesOrderId: sale.orderId } }))).not.toContain(FIXTURE_PASSWORD);
  }, 30_000);

  it('asks staff for their own password and refuses a window override', async () => {
    const sale = await fx.sale();
    await expect(submit(sale, fx.accountant, { accountPassword: 'wrong-password' })).rejects.toMatchObject({ statusCode: 401 });
    for (const user of [fx.accountant, fx.employee]) {
      await expect(submit(sale, user, { accountPassword: undefined })).rejects.toThrow('Account password is required');
    }
    await expect(submit(sale, fx.employee, { overrideReturnWindow: true, windowOverrideReason: 'Please allow it' })).rejects.toMatchObject({ statusCode: 403 });
    // A token that still says ADMIN is not enough: the stored role is checked.
    await expect(submit(sale, { userId: fx.accountant.userId, role: 'ADMIN' })).rejects.toMatchObject({ statusCode: 403 });
    expect(await returns(sale.orderId)).toBe(0);
  }, 30_000);

  it('lets an admin approve: the return posts once with its stock, debt and cash effects', async () => {
    const sale = await fx.sale({ quantity: 2, unitPrice: 100, debt: 150 });
    const requested = await submit(sale, fx.employee, { quantity: 2 });
    if (requested.outcome !== 'REQUESTED') throw new Error('expected a request');
    const id = requested.request.id;
    const approve = async (user: { userId: string; role: string }, extra: object = {}) =>
      SalesReturnRequestsService.approve(id, extra, user, {}, await fx.scope());
    await expect(approve(fx.accountant)).rejects.toMatchObject({ statusCode: 403 });
    // A token that still says ADMIN is not enough: the stored role is checked.
    await expect(approve({ ...fx.employee, role: 'ADMIN' })).rejects.toMatchObject({ statusCode: 403 });
    const approved = await approve(fx.admin, { reason: 'Checked the unit' });
    expect(approved.request).toMatchObject({ status: 'APPROVED', decisionReason: 'Checked the unit', salesReturn: { id: approved.salesReturn.id } });
    expect(approved.salesReturn).toMatchObject({ receivableReliefAmount: '150.00', refundableAmount: '50.00', reviewStatus: 'NOT_REQUIRED', processedByRole: 'ADMIN' });
    expect(await stock(sale.productId)).toBe(2);
    expect((await db.debt.findUniqueOrThrow({ where: { id: sale.debtId! } })).status).toBe('PAID');
    await expect(approve(fx.admin)).rejects.toMatchObject({ statusCode: 409 });
    expect(await returns(sale.orderId)).toBe(1);
  }, 30_000);

  it('asks the admin for an override reason when the window has expired', async () => {
    const sale = await fx.sale({ deliveredDaysAgo: 20 });
    const requested = await submit(sale, fx.accountant);
    if (requested.outcome !== 'REQUESTED') throw new Error('expected a request');
    expect(requested.request.approvalReasons).toEqual(['AFTER_TWO_DAYS', 'WINDOW_EXPIRED']);
    const id = requested.request.id;
    const approve = async (extra: object) => SalesReturnRequestsService.approve(id, extra, fx.admin, {}, await fx.scope());
    await expect(approve({})).rejects.toMatchObject({ statusCode: 409 });
    expect((await db.salesReturnRequest.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    expect((await approve({ windowOverrideReason: 'Long-standing customer' })).salesReturn.windowOverrideReason).toBe('Long-standing customer');
  }, 30_000);

  it('rejects with a reason and no effect, after which a new request is possible', async () => {
    const sale = await fx.sale();
    const requested = await submit(sale, fx.employee);
    if (requested.outcome !== 'REQUESTED') throw new Error('expected a request');
    const rejected = await SalesReturnRequestsService.reject(requested.request.id, { reason: 'Item was used' }, fx.admin, {}, await fx.scope());
    expect(rejected).toMatchObject({ status: 'REJECTED', decisionReason: 'Item was used', salesReturn: null });
    expect(await returns(sale.orderId)).toBe(0);
    expect(await stock(sale.productId)).toBe(0);
    expect((await submit(sale, fx.employee)).outcome).toBe('REQUESTED');
  }, 30_000);

  it('shows staff only their own requests and hides other branches', async () => {
    await submit(await fx.sale(), fx.employee);
    const list = async (user: { userId: string; role: string }, branchIds?: string[]) =>
      (await SalesReturnRequestsService.list('PENDING', user, { mode: 'all', branchIds: branchIds ?? (await fx.scope()).branchIds }))
        .filter((row) => row.requestedById === fx.employee.userId);
    expect(await list(fx.admin)).toHaveLength(1);
    expect(await list(fx.employee)).toHaveLength(1);
    expect(await list(fx.accountant)).toHaveLength(0);
    expect(await list(fx.admin, ['00000000-0000-4000-8000-000000000000'])).toHaveLength(0);
  }, 30_000);

  describe('return window counts from the delivery date', () => {
    const deadlineOf = async (orderId: string) => (await db.salesReturn.findFirstOrThrow({ where: { salesOrderId: orderId }, orderBy: { sequence: 'desc' } })).returnDeadlineSnapshot;

    it('accepts a late-delivered sale inside the window although the order is old', async () => {
      const sale = await fx.sale({ orderedDaysAgo: 30, deliveredDaysAgo: 14 });
      expect((await submit(sale, fx.admin)).outcome).toBe('POSTED');
      expect(await deadlineOf(sale.orderId)).toEqual(daysAgo(0));
      const recent = await fx.sale({ orderedDaysAgo: 30, deliveredDaysAgo: 1 });
      expect((await submit(recent, fx.accountant)).outcome).toBe('POSTED');
    }, 30_000);

    it('refuses the day after the window without an override, and posts with one', async () => {
      const sale = await fx.sale({ orderedDaysAgo: 30, deliveredDaysAgo: 15 });
      await expect(submit(sale, fx.admin)).rejects.toThrow('Return window expired');
      expect((await submit(sale, fx.admin, { overrideReturnWindow: true, windowOverrideReason: 'Agreed with the owner' })).outcome).toBe('POSTED');
      const refusal = await submit(await fx.sale({ orderedDaysAgo: 30, deliveredDaysAgo: 15 }), fx.admin).catch((error: Error) => error.message);
      expect(refusal).not.toMatch(/reason/i);
    }, 30_000);

    it('takes the box alone with no reason, and records no override when the return was in time', async () => {
      const late = await fx.sale({ orderedDaysAgo: 30, deliveredDaysAgo: 15 });
      expect((await submit(late, fx.admin, { overrideReturnWindow: true })).outcome).toBe('POSTED');
      const inTime = await fx.sale({ orderedDaysAgo: 30, deliveredDaysAgo: 3 });
      expect((await submit(inTime, fx.admin, { overrideReturnWindow: true })).outcome).toBe('POSTED');
      expect(await db.salesReturn.findFirstOrThrow({ where: { salesOrderId: inTime.orderId } })).toMatchObject({ windowOverride: false, windowOverrideReason: null });
    }, 30_000);

    it('falls back to the order date when there is no delivery date', async () => {
      expect((await submit(await fx.sale({ orderedDaysAgo: 14, deliveredDaysAgo: null }), fx.admin)).outcome).toBe('POSTED');
      const old = await fx.sale({ orderedDaysAgo: 15, deliveredDaysAgo: null });
      await expect(submit(old, fx.admin)).rejects.toThrow('Return window expired');
    }, 30_000);

    it('uses the delivery date for the rest of a partly returned sale, and leaves the posted deadline alone', async () => {
      const sale = await fx.sale({ quantity: 2, orderedDaysAgo: 40, deliveredDaysAgo: 10 });
      await submit(sale, fx.admin);
      const oldDeadline = daysAgo(26);
      await db.salesReturn.updateMany({ where: { salesOrderId: sale.orderId }, data: { returnDeadlineSnapshot: oldDeadline } });
      expect((await submit(sale, fx.admin)).outcome).toBe('POSTED');
      const posted = await db.salesReturn.findMany({ where: { salesOrderId: sale.orderId }, orderBy: { sequence: 'asc' } });
      expect(posted.map((row) => row.returnDeadlineSnapshot)).toEqual([oldDeadline, daysAgo(-4)]);

      const late = await fx.sale({ quantity: 2, orderedDaysAgo: 40, deliveredDaysAgo: 20 });
      await submit(late, fx.admin, { overrideReturnWindow: true, windowOverrideReason: 'First unit was agreed' });
      await expect(submit(late, fx.admin)).rejects.toThrow('Return window expired');
    }, 30_000);
  });

  it('never lets an employee or an accountant cancel a sale', async () => {
    const sale = await fx.sale();
    for (const user of [fx.employee, fx.accountant]) {
      await expect(SalesOrdersService.cancel(sale.orderId, {}, user, {})).rejects.toMatchObject({ statusCode: 403 });
      await expect(SalesOrdersService.changeStatus(sale.orderId, { status: 'CANCELLED', reason: 'Trying to cancel' }, user, {})).rejects.toMatchObject({ statusCode: 409 });
    }
  }, 30_000);

  describe('a PIN-confirmed paired phone (no typed password)', () => {
    const phoneSubmit = async (sale: { orderId: string; itemId: string }, user: { userId: string; role: string }, pinConfirmed: boolean) =>
      SalesReturnRequestsService.submit(sale.orderId, { ...fx.input(sale.itemId), accountPassword: undefined }, user, {}, await fx.scope(), { pinConfirmed });

    it('is refused without the password when the phone was not PIN-confirmed', async () => {
      const sale = await fx.sale();
      await expect(phoneSubmit(sale, fx.accountant, false)).rejects.toThrow('Account password is required');
      expect(await returns(sale.orderId)).toBe(0);
    }, 30_000);

    it('lets an accountant post within the limits and an employee only ask, with the same rules as the password path', async () => {
      const sale = await fx.sale({ deliveredDaysAgo: 1 });
      expect((await phoneSubmit(sale, fx.accountant, true)).outcome).toBe('POSTED');
      expect(await stock(sale.productId)).toBe(1);
      const other = await fx.sale();
      const asked = await phoneSubmit(other, fx.employee, true);
      expect(asked.outcome).toBe('REQUESTED');
      if (asked.outcome === 'REQUESTED') expect(asked.request.approvalReasons).toContain('EMPLOYEE');
      expect(await returns(other.orderId)).toBe(0);
    }, 30_000);

    it('still refuses a deactivated account', async () => {
      const sale = await fx.sale();
      await db.user.update({ where: { id: fx.employee.userId }, data: { isActive: false } });
      await expect(phoneSubmit(sale, fx.employee, true)).rejects.toThrow();
      expect(await db.salesReturnRequest.count({ where: { salesOrderId: sale.orderId } })).toBe(0);
    }, 30_000);
  });
});
