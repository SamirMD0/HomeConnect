import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../app';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { DebtsService } from '../../financial/debts/debts.service';
import { applyClaimedActions, type ClaimedAction } from './worker-actions';

vi.unmock('../../../lib/user-session-status');

/**
 * 2.10.2: a customer payment taken on a phone (customer_payment.create through the
 * cloud worker and the PC's real HTTP routes) lands in a funds box, the same box a
 * PC payment uses; the bell says who paid and how much and opens that customer;
 * and the worker reports which user's and branch's funds figures moved.
 */
describe.runIf(treasuryDbEnabled)('a phone customer payment lands in a funds box (real PC HTTP, test database)', () => {
  let f: TreasuryFixture;
  let server: Server | undefined;
  let customerId: string, debtId: string;
  const actionIds: string[] = [];
  const rateIds: string[] = [];
  const savedPort = process.env.PORT;
  const outcomes = new Map<string, { status: string; result: Record<string, unknown> }>();
  const claim = (actions: ClaimedAction[]) => ({ request: async (path: string, result?: unknown) => {
    if (path === '/outbox/claim') return actions as never;
    const id = /\/outbox\/([^/]+)\/result$/.exec(path)?.[1];
    if (id) outcomes.set(id, result as { status: string; result: Record<string, unknown> });
    return {} as never;
  } });
  const payment = (user: { id: string }, overrides: Record<string, unknown> = {}): ClaimedAction => {
    const id = randomUUID(); actionIds.push(id);
    return { id, type: 'customer_payment.create', userId: user.id, branchId: f.branch.id, attempts: 1, hasBlob: false,
      createdAt: new Date().toISOString(),
      payload: { targetType: 'DEBT', targetId: debtId, amount: '150.00', paymentDate: todayInBusinessTimezone(), paymentMethod: 'CASH', ...overrides } };
  };
  const voucherFor = async (actionId: string) => {
    const paid = await f.db.payment.findUniqueOrThrow({ where: { idempotencyKey: actionId } });
    return f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceType: 'CUSTOMER_PAYMENT', sourceId: paid.id }, include: { toBox: true } });
  };

  beforeEach(async () => {
    f = await treasuryFixture();
    outcomes.clear();
    await f.db.branch.update({ where: { id: f.branch.id }, data: { name: 'Barja' } });
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Ahmad Khalil', phone: `71${Date.now()}`.slice(0, 12), createdBy: f.admin.id } });
    customerId = customer.id;
    debtId = (await DebtsService.createDebt(customerId, { amount: '1000', description: 'Synthetic phone payment debt', dueDate: '2099-01-01', currency: 'USD' },
      { userId: f.admin.id, role: 'ADMIN' })).id;
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    process.env.PORT = String((server.address() as { port: number }).port);
  }, 60000);
  afterEach(async () => {
    if (server) { await new Promise<void>((resolve, reject) => server!.close((error) => (error ? reject(error) : resolve()))); server = undefined; }
    if (savedPort === undefined) delete process.env.PORT; else process.env.PORT = savedPort;
    await f.db.userNotification.deleteMany({ where: { userId: { in: [f.admin.id, f.employee.id, f.accountant.id] } } });
    await f.db.syncAppliedAction.deleteMany({ where: { actionId: { in: actionIds.splice(0) } } });
    await f.db.exchangeRate.deleteMany({ where: { id: { in: rateIds.splice(0) } } });
    await f.close();
  }, 60000);

  it("staff cash goes into the taker's custody box; the box balance moves and the worker reports it", async () => {
    const cash = payment(f.employee);
    const moved = await applyClaimedActions(claim([cash]), Date.now() + 30000);
    expect(outcomes.get(cash.id)).toMatchObject({ status: 'applied' });
    const voucher = await voucherFor(cash.id);
    expect(voucher).toMatchObject({ type: 'RECEIPT', status: 'POSTED', branchId: f.branch.id, currency: 'USD' });
    expect(voucher.toBox).toMatchObject({ kind: 'CUSTODY', ownerUserId: f.employee.id, branchId: f.branch.id });
    expect(voucher.toBox!.balance.toFixed(2)).toBe('150.00');
    // The scheduler sends this user's and branch's funds figures straight away.
    expect(moved).toEqual([{ userId: f.employee.id, branchId: f.branch.id }]);
  }, 60000);

  it('card goes into the branch bank box, an admin\'s cash into the admin\'s own custody; a replay moves nothing twice', async () => {
    const card = payment(f.employee, { paymentMethod: 'CARD' });
    const adminCash = payment(f.admin, { amount: '40.00' });
    await applyClaimedActions(claim([card, adminCash]), Date.now() + 30000);
    expect((await voucherFor(card.id)).toBoxId).toBe(f.bankUsd.id);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('150.00');
    expect((await voucherFor(adminCash.id)).toBox).toMatchObject({ kind: 'CUSTODY', ownerUserId: f.admin.id });

    // The worker lost the PC's answer and applies the same action again: one payment, one voucher.
    await f.db.syncAppliedAction.delete({ where: { actionId: card.id } });
    await applyClaimedActions(claim([card]), Date.now() + 30000);
    expect(outcomes.get(card.id)).toMatchObject({ status: 'applied' });
    const paid = await f.db.payment.findMany({ where: { idempotencyKey: card.id } });
    expect(paid).toHaveLength(1);
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: paid[0].id } })).toBe(1);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('150.00');
  }, 60000);

  it('the bell says who paid, how much and where, and opens that customer, for the taker and for the owner', async () => {
    const cash = payment(f.employee);
    const refused = payment(f.employee, { targetId: randomUUID() });
    const moved = await applyClaimedActions(claim([cash, refused]), Date.now() + 30000);
    expect(outcomes.get(refused.id)).toMatchObject({ status: 'refused' });
    // A refused payment moved no money.
    expect(moved).toEqual([{ userId: f.employee.id, branchId: f.branch.id }]);

    const taker = await f.db.userNotification.findFirstOrThrow({ where: { userId: f.employee.id, entityId: cash.id } });
    expect(taker).toMatchObject({ kind: 'ACTION_APPLIED', title: 'Ahmad Khalil paid $150.00 · Barja', body: 'Received on the PC',
      amount: '150.00', currency: 'USD', route: `/customers/${customerId}`, entityType: 'phone_action' });
    const owner = await f.db.userNotification.findFirstOrThrow({ where: { userId: f.admin.id, kind: 'PAYMENT_RECORDED' } });
    expect(owner).toMatchObject({ title: 'Ahmad Khalil paid $150.00 · Barja', amount: '150.00', currency: 'USD', route: `/customers/${customerId}` });
    expect(owner.body).toContain('by Treasury employee');
    // A refusal keeps the PC's reason and opens the phone's own action.
    const no = await f.db.userNotification.findFirstOrThrow({ where: { userId: f.employee.id, entityId: refused.id } });
    expect(no).toMatchObject({ kind: 'ACTION_REFUSED', title: 'Customer payment: refused by the PC', route: '/ledger?view=payments' });
  }, 60000);

  it('an LBP payment names the amount in LBP', async () => {
    const rate = await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000',
      effectiveFrom: new Date(Date.parse(`${todayInBusinessTimezone()}T00:00:00Z`) - 86400000 - Math.floor(Math.random() * 100000)), createdById: f.admin.id } });
    rateIds.push(rate.id);
    const lbp = payment(f.employee, { amount: '4500000', currency: 'LBP' });
    await applyClaimedActions(claim([lbp]), Date.now() + 30000);
    expect(outcomes.get(lbp.id)).toMatchObject({ status: 'applied' });
    expect((await voucherFor(lbp.id)).toBox).toMatchObject({ kind: 'CUSTODY', currency: 'LBP' });
    const taker = await f.db.userNotification.findFirstOrThrow({ where: { userId: f.employee.id, entityId: lbp.id } });
    expect(taker.title).toBe('Ahmad Khalil paid 4,500,000 LBP · Barja');
  }, 60000);
});
