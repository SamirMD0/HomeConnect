import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../app';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { DebtsService } from '../financial/debts/debts.service';
import { InstallmentPlansService } from '../financial/installment-plans/installment-plans.service';
import { applyAction } from '../sync/worker/worker-actions';
import { recordCounterPayment } from '../financial/payments/counter-payment';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DebtsRepository } from '../financial/debts/debts.repository';
import { Prisma } from '@prisma/client';

vi.unmock('../../lib/user-session-status');

describe.runIf(treasuryDbEnabled)('customer payments post treasury money with real HTTP roles', () => {
  let f: TreasuryFixture;
  let debtId: string, planId: string;
  let server: Server | undefined;
  const actionIds: string[] = [];
  const savedPort = process.env.PORT;
  const today = () => todayInBusinessTimezone();
  const token = (user: {id: string; role: string}) => jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!);
  const send = (path: string, body: object, user = f.employee) => request(app).post(`/api/v1${path}`).set('Authorization', `Bearer ${token(user)}`).set('X-Branch-Scope', f.branch.id).send(body);
  const payment = (overrides = {}) => ({ amount: '100.00', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID(), ...overrides });
  beforeEach(async () => {
    f = await treasuryFixture();
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic treasury customer', phone: `700${Date.now()}`, createdBy: f.admin.id } });
    const actor = { userId: f.admin.id, role: 'ADMIN' };
    debtId = (await DebtsService.createDebt(customer.id, { amount: '1000', description: 'Treasury test debt', dueDate: '2099-01-01', currency: 'USD' }, actor)).id;
    planId = (await InstallmentPlansService.createPlan(customer.id, { totalAmount: '1000', description: 'Treasury test plan', startDate: today(), installmentCount: 2, frequency: 'MONTHLY', currency: 'USD' }, actor)).id;
  }, 60000);
  afterEach(async () => {
    if (server) { await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve())); server = undefined; }
    if (savedPort === undefined) delete process.env.PORT; else process.env.PORT = savedPort;
    await f.db.syncAppliedAction.deleteMany({ where: { actionId: { in: actionIds.splice(0) } } });
    await f.close();
  }, 60000);

  it.each(['employee', 'accountant'] as const)('lets %s record both kinds, with cash in their custody and their own printable receipt', async role => {
    const user = f[role];
    for (const path of [`/debts/${debtId}/payments`, `/installment-plans/${planId}/payments`]) {
      const result = await send(path, payment(), user);
      expect(result.status, JSON.stringify(result.body)).toBe(201);
    }
    const box = await f.db.cashBox.findFirstOrThrow({ where: { ownerUserId: user.id, branchId: f.branch.id, currency: 'USD' } });
    expect(box.balance.toFixed(2)).toBe('200.00');
    expect(await f.db.treasuryVoucher.count({ where: { toBoxId: box.id, type: 'RECEIPT' } })).toBe(2);
    const recorded = await f.db.payment.findFirstOrThrow({ where: { createdById: user.id } });
    expect((await request(app).get(`/api/v1/payments/${recorded.id}/receipt`).set('Authorization', `Bearer ${token(user)}`).set('X-Branch-Scope', f.branch.id)).status).toBe(200);
  });

  it('rejects staff backdates but permits an admin backdate', async () => {
    expect((await send(`/debts/${debtId}/payments`, payment({ paymentDate: '2026-01-01' }))).status).toBe(400);
    expect(await f.db.payment.count({ where: { branchId: f.branch.id } })).toBe(0);
    const result = await send(`/debts/${debtId}/payments`, payment({ paymentDate: '2026-01-01' }), f.admin);
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { branchId: f.branch.id } });
    expect(voucher.businessDate.toISOString().slice(0, 10)).toBe('2026-01-01');
  });

  it('preserves overpayment, cancelled-debt and fingerprint rules for staff', async () => {
    expect((await send(`/debts/${debtId}/payments`, payment({ amount: '1001.00' }))).status).toBe(409);
    const input = payment();
    expect((await send(`/debts/${debtId}/payments`, input)).status).toBe(201);
    expect((await send(`/debts/${debtId}/payments`, input)).status).toBe(201);
    expect((await send(`/debts/${debtId}/payments`, { ...input, amount: '101.00' })).status).toBe(409);
    await f.db.debt.update({ where: { id: debtId }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: f.admin.id, cancelReason: 'Synthetic cancellation' } });
    expect((await send(`/debts/${debtId}/payments`, payment())).status).toBe(409);
    expect(await f.db.payment.count({ where: { branchId: f.branch.id } })).toBe(1);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
  });

  it('routes real card/OTHER receipts, rejects missing banks and All-scope writes without a payment', async () => {
    expect((await send(`/debts/${debtId}/payments`, payment({ paymentMethod: 'CARD' }))).status).toBe(201);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('100.00');
    await f.db.cashBox.update({ where: { id: f.bankUsd.id }, data: { isActive: false } });
    const missing = await send(`/debts/${debtId}/payments`, payment({ paymentMethod: 'BANK_TRANSFER' }));
    expect(missing.status).toBe(400);
    expect(JSON.stringify(missing.body)).toContain('bank box');
    expect((await send(`/debts/${debtId}/payments`, payment({ paymentMethod: 'OTHER' }))).status).toBe(201);
    const adminInput = payment({ paymentMethod: 'OTHER', treasuryBoxId: f.cashUsd.id });
    expect((await send(`/debts/${debtId}/payments`, adminInput, f.admin)).status).toBe(201);
    expect((await send(`/debts/${debtId}/payments`, { ...adminInput, treasuryBoxId: f.cashLbp.id }, f.admin)).status).toBe(409);
    expect((await request(app).post(`/api/v1/debts/${debtId}/payments`).set('Authorization', `Bearer ${token(f.employee)}`).set('X-Branch-Scope', 'all').send(payment())).status).toBe(409);
    expect(await f.db.payment.count({ where: { branchId: f.branch.id } })).toBe(3);
  });

  it('routes customer CHECK receipts to the cheque wallet once and does not require a bank before deposit', async () => {
    const cheque = { number: randomUUID(), bankName: 'Synthetic bank', partyName: 'Synthetic drawer', issueDate: today(), dueDate: today() };
    const input = payment({ paymentMethod: 'CHECK', cheque });
    const response = await send(`/debts/${debtId}/payments`, input);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect((await send(`/debts/${debtId}/payments`, input)).status).toBe(201);
    const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { branchId: f.branch.id } });
    const wallet = await f.db.cashBox.findUniqueOrThrow({ where: { id: voucher.toBoxId! } });
    expect(wallet.kind).toBe('CHEQUE_WALLET');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
    await f.db.cashBox.update({ where: { id: f.bankUsd.id }, data: { isActive: false } });
    const second = await send(`/installment-plans/${planId}/payments`, payment({ paymentMethod: 'CHECK', cheque: { ...cheque, number: randomUUID() } }));
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: wallet.id } })).balance.toFixed(2)).toBe('200.00');
  });

  it('posts a prepaid deposit in the same transaction as its obligation', async () => {
    const debt = await f.db.debt.findUniqueOrThrow({ where: { id: debtId } });
    await DebtsService.createPrepaidPurchase(debt.customerId, { itemName: 'Synthetic prepaid', fullAmount: '200', paymentAmount: '50', idempotencyKey: randomUUID() }, { userId: f.admin.id, role: 'ADMIN' });
    const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { branchId: f.branch.id } });
    expect(voucher.amount.toFixed(2)).toBe('50.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: voucher.toBoxId! } })).ownerUserId).toBe(f.admin.id);
  });

  it('keeps original LBP cash, converted USD allocations and imported history distinct', async () => {
    const rate = await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000', effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id, note: 'Owned treasury fixture rate' } });
    try {
      expect((await send(`/debts/${debtId}/payments`, payment({ currency: 'LBP', amount: '9000000' }))).status).toBe(201);
      const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { branchId: f.branch.id } });
      expect(voucher.currency).toBe('LBP');
      expect(voucher.amount.toFixed(0)).toBe('9000000');
      expect(voucher.baseUsd.toFixed(2)).toBe('100.00');
      const recorded = await f.db.payment.findUniqueOrThrow({ where: { id: voucher.sourceId }, include: { allocations: true } });
      expect(recorded.allocations[0].amount.toFixed(2)).toBe('100.00');
      await runFinancialTransaction(tx => DebtsRepository.createPayment(tx, { customerId: recorded.customerId!, totalAmount: new Prisma.Decimal('25'), paymentDate: new Date(`${today()}T00:00:00Z`), paymentMethod: 'CASH', createdById: f.admin.id, treasuryExcludedReason: 'CUSTOMER_IMPORT' }));
      expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
      expect(await f.db.payment.count({ where: { branchId: f.branch.id } })).toBe(2);
    } finally { await f.db.exchangeRate.delete({ where: { id: rate.id } }); }
  });

  it('refuses an All-scope prepaid write before creating an obligation or taking money', async () => {
    const debt = await f.db.debt.findUniqueOrThrow({ where: { id: debtId } });
    const response = await request(app).post(`/api/v1/customers/${debt.customerId}/prepaid-purchases`).set('Authorization', `Bearer ${token(f.admin)}`).set('X-Branch-Scope', 'all').send({ itemName: 'Synthetic prepaid', fullAmount: '200', paymentAmount: '50' });
    expect(response.status).toBe(409);
    expect(await f.db.payment.count({ where: { branchId: f.branch.id } })).toBe(0);
  });

  it('posts both simultaneous counter sales to the same custody without losing a receipt', async () => {
    const sale = async () => f.db.salesOrder.create({ data: { branchId: f.branch.id, orderNumber: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: new Date(`${today()}T00:00:00Z`), itemsSubtotal: '100', totalAmount: '100', paidAmount: '100', remainingAmount: '0', baseSubtotal: '100', baseTotalAmount: '100', basePaidAmount: '100', baseRemainingAmount: '0', createdById: f.employee.id } });
    const sales = await Promise.all([sale(), sale()]);
    await Promise.all(sales.map(row => runFinancialTransaction(tx => recordCounterPayment(tx, { sale: row, customerId: null, amount: '100', paymentDate: today(), idempotencyKey: randomUUID(), fingerprint: randomUUID(), snapshot: {}, userId: f.employee.id }))));
    expect(await f.db.payment.count({ where: { branchId: f.branch.id } })).toBe(2);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(2);
    expect((await f.db.cashBox.findFirstOrThrow({ where: { ownerUserId: f.employee.id, currency: 'USD' } })).balance.toFixed(2)).toBe('200.00');
  });

  it('refuses a guessed debt or plan from another branch through recordScopeGuard', async () => {
    // Keep the customer/obligation branch closure valid while making a real foreign record.
    const customer = await f.db.customer.create({ data: { branchId: f.foreignBranch.id, name: 'Foreign customer', phone: `701${Date.now()}`, createdBy: f.admin.id } });
    const foreign = await DebtsService.createDebt(customer.id, { amount: '100', description: 'Foreign debt', dueDate: '2099-01-01' }, { userId: f.admin.id, role: 'ADMIN' });
    expect((await send(`/debts/${foreign.id}/payments`, payment())).status).toBe(404);
    const plan = await InstallmentPlansService.createPlan(customer.id, { totalAmount: '100', description: 'Foreign plan', startDate: today(), installmentCount: 1, frequency: 'MONTHLY' }, { userId: f.admin.id, role: 'ADMIN' });
    expect((await send(`/installment-plans/${plan.id}/payments`, payment())).status).toBe(404);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: { in: [f.branch.id, f.foreignBranch.id] } } })).toBe(0);
  });

  it('keeps staff void/correct/reallocate forbidden and removes admin privileges immediately on demotion', async () => {
    const adminToken = token(f.admin);
    const result = await send(`/debts/${debtId}/payments`, payment(), f.admin);
    expect(result.status).toBe(201);
    const recorded = await f.db.payment.findFirstOrThrow({ where: { createdById: f.admin.id, branchId: f.branch.id } });
    for (const role of ['employee', 'accountant'] as const) for (const suffix of ['void', 'corrections', 'reallocate']) {
      expect((await send(`/payments/${recorded.id}/${suffix}`, { reason: 'Synthetic correction' }, f[role])).status).toBe(403);
    }
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'EMPLOYEE' } });
    await f.db.userBranchAccess.create({ data: { userId: f.admin.id, branchId: f.branch.id, grantedById: f.admin.id } });
    expect((await request(app).post(`/api/v1/payments/${recorded.id}/void`).set('Authorization', `Bearer ${adminToken}`).set('X-Branch-Scope', f.branch.id).send({ reason: 'Demoted attempt' })).status).toBe(403);
    expect((await request(app).post(`/api/v1/debts/${debtId}/payments`).set('Authorization', `Bearer ${adminToken}`).set('X-Branch-Scope', f.branch.id).send(payment({ paymentDate: '2026-01-01' }))).status).toBe(400);
  });

  it('applies a real employee cloud action once, including replay after journal loss', async () => {
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server!.once('listening', resolve));
    process.env.PORT = String((server.address() as {port: number}).port);
    const id = randomUUID(); actionIds.push(id);
    const outcomes: unknown[] = [];
    const relay = { request: async (_path: string, result?: unknown) => { outcomes.push(result); return {} as never; } };
    const action = { id, type: 'customer_payment.create', userId: f.employee.id, branchId: f.branch.id, attempts: 1, hasBlob: false,
      payload: { ...payment(), targetType: 'DEBT', targetId: debtId } };
    await applyAction(action, relay, Date.now() + 20000);
    expect(outcomes.at(-1)).toMatchObject({ status: 'applied' });
    await applyAction(action, relay, Date.now() + 20000);
    await f.db.syncAppliedAction.delete({ where: { actionId: id } });
    await applyAction(action, relay, Date.now() + 20000);
    expect(outcomes.at(-1)).toMatchObject({ status: 'applied' });
    const rows = await f.db.payment.findMany({ where: { branchId: f.branch.id, createdById: f.employee.id } });
    expect(rows).toHaveLength(1);
    const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceType: 'CUSTOMER_PAYMENT', sourceId: rows[0].id } });
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: voucher.toBoxId! } })).ownerUserId).toBe(f.employee.id);
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: rows[0].id } })).toBe(1);
  }, 60000);
});
