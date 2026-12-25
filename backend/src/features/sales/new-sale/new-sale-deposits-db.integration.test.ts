import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { prisma } from '../../../lib/prisma';
import { SalesOrdersService } from '../sales-orders/sales-orders.service';
import { NewSaleService } from './new-sale.service';
import { newSaleSchema } from './new-sale.validator';

describe.runIf(treasuryDbEnabled)('paying a New sale with a held deposit', () => {
  let f: DepositFixture, taxCode: string | null = null;
  beforeAll(async () => {
    if (await prisma.taxProfile.findFirst({ where: { isDefault: true, isActive: true } })) return;
    // The shop is not VAT-registered: its default is a zero rate.
    taxCode = `DEP_ZERO_${randomUUID().slice(0, 8)}`;
    const owner = await prisma.user.create({ data: { username: taxCode, fullName: 'Deposit tax owner', password: 'unused', role: 'ADMIN' } });
    const rate = await prisma.taxRate.create({ data: { code: taxCode, name: 'Zero', nameAr: 'صفر', ratePercent: '0.000', effectiveFrom: new Date('2020-01-01'), createdById: owner.id } });
    await prisma.taxProfile.create({ data: { code: taxCode, name: 'Zero', nameAr: 'صفر', taxRateId: rate.id, isDefault: true } });
  });
  afterAll(async () => { if (taxCode) await prisma.taxProfile.updateMany({ where: { code: taxCode }, data: { isDefault: false } }); });
  beforeEach(async () => { f = await depositFixture(); }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);

  const request = (total: string, extra: Record<string, unknown> = {}) => ({ idempotencyKey: `dep-${randomUUID()}`, mode: 'QUICK', orderDate: f.today, customerId: f.customerId,
    items: [{ manualProductName: 'Synthetic fan', quantity: 1, unitPrice: total }], ...extra });
  const cash = (amount: string) => ({ method: 'CASH', currency: 'USD', amount });
  const checkout = (input: unknown, user: { id: string; role: string } = f.employee) =>
    NewSaleService.checkout(newSaleSchema.parse(input), { userId: user.id, role: user.role }, {}, f.scope);
  const debt = async (id: string) => (await f.db.salesOrder.findUniqueOrThrow({ where: { id }, include: { debt: true } })).debt;
  const sales = () => f.db.salesOrder.count({ where: { branchId: f.branch.id } });

  it('lets staff finish a $100 quick sale with a $60 deposit and $40 cash', async () => {
    const deposit = await f.receive('60');
    const order = await checkout(request('100', { deposits: [{ advanceId: deposit.id, amount: '60' }], payments: [cash('40')] }));
    expect(order.fulfillmentStatus).toBe('DELIVERED');
    expect(order).toMatchObject({ paidAmount: '40.00', depositsApplied: '60.00', balanceAfterDeposits: '0.00' });
    expect((await debt(order.id))?.status).toBe('PAID');
    expect(await f.heldUnused()).toBe('0.00');
    const receipts = await f.db.treasuryVoucher.findMany({ where: { branchId: f.branch.id, type: 'RECEIPT' } });
    expect(receipts.map(row => row.amount.toFixed(2)).sort()).toEqual(['40.00', '60.00']);
  });

  it('saves a cash receipt that owes nothing once the deposit is counted', async () => {
    const deposit = await f.receive('100');
    const order = await checkout(request('300', { deposits: [{ advanceId: deposit.id, amount: '100' }], payments: [cash('200')] }));
    const payment = await f.db.payment.findFirstOrThrow({ where: { salesOrderId: order.id, totalAmount: '200' } });
    expect(payment.sourceSnapshot).toMatchObject({ totalAmount: '300.00', depositsApplied: '100.00', remainingAmount: '0.00' });
  });

  it('lets staff finish a quick sale with a deposit only', async () => {
    const deposit = await f.receive('100');
    const order = await checkout(request('100', { deposits: [{ advanceId: deposit.id, amount: '100' }] }));
    expect((await debt(order.id))?.status).toBe('PAID');
    expect(await f.receiptVouchers()).toBe(1);
  });

  it('refuses a quick sale the deposit does not finish', async () => {
    const deposit = await f.receive('60');
    await expect(checkout(request('100', { deposits: [{ advanceId: deposit.id, amount: '60' }], payments: [cash('30')] }))).rejects.toThrow(/paid in full/i);
    expect(await sales()).toBe(0);
    expect(await f.heldUnused()).toBe('60.00');
  });

  it('refuses a deposit and payments above the total', async () => {
    const deposit = await f.receive('80');
    await expect(checkout(request('100', { deposits: [{ advanceId: deposit.id, amount: '80' }], payments: [cash('40')] }))).rejects.toThrow(/more than the total/i);
    expect(await sales()).toBe(0);
  });

  it('makes an invoice for what is left after the deposit', async () => {
    const deposit = await f.receive('200');
    const invoice = request('500', { mode: 'INVOICE', debtDueDate: f.today, deposits: [{ advanceId: deposit.id, amount: '200' }] });
    await expect(checkout(invoice)).rejects.toThrow(/Staff make quick sales/);
    const order = await checkout(invoice, f.accountant);
    expect(await f.owed(order)).toBe('300.00');
  });

  it('gives the deposit back when that invoice is cancelled before delivery', async () => {
    const deposit = await f.receive('200');
    const order = await checkout(request('500', { mode: 'INVOICE', debtDueDate: f.today, deposits: [{ advanceId: deposit.id, amount: '200' }],
      salesChannel: 'SHOP_DELIVERY' }), f.accountant);
    expect(order.fulfillmentStatus).toBe('CONFIRMED');
    await SalesOrdersService.cancel(order.id, { linkedFinancialAction: 'CANCEL_WITH_ORDER' }, { userId: f.admin.id, role: 'ADMIN' }, { branchScope: f.scope });
    expect(await f.heldUnused()).toBe('200.00');
  });

  it('counts only what is left after the deposit towards the credit limit', async () => {
    await f.db.customer.update({ where: { id: f.customerId }, data: { creditLimit: '300' } });
    const deposit = await f.receive('200');
    const invoice = (amount: string) => request('500', { mode: 'INVOICE', debtDueDate: f.today, deposits: [{ advanceId: deposit.id, amount }] });
    await expect(checkout(invoice('100'), f.accountant)).rejects.toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });
    expect(await f.owed(await checkout(invoice('200'), f.accountant))).toBe('300.00');
  });

  // 400, not 409: the phone locks a sale after a 409 because it may have been saved.
  it('refuses a deposit above what it holds, as a sale that was not saved', async () => {
    const deposit = await f.receive('50');
    await expect(checkout(request('100', { deposits: [{ advanceId: deposit.id, amount: '60' }], payments: [cash('40')] }))).rejects.toMatchObject({ statusCode: 400, code: 'DEPOSIT_CHANGED' });
    expect(await sales()).toBe(0);
  });

  it('refuses a deposit reserved for a draft, and another customer\'s deposit', async () => {
    const draft = await f.order('DRAFT', '500');
    const reserved = await f.receive('100', { salesOrderId: draft.id });
    await expect(checkout(request('100', { deposits: [{ advanceId: reserved.id, amount: '100' }] }))).rejects.toThrow(/reserved/i);
    const other = await f.receive('100', { customerId: await f.customer('Someone else') });
    await expect(checkout(request('100', { deposits: [{ advanceId: other.id, amount: '100' }] }))).rejects.toMatchObject({ statusCode: 400, code: 'DEPOSIT_CHANGED' });
  });

  it('keeps the rate the screen used for a deposit in the other currency after the rate changed during the day', async () => {
    const deposit = await f.receive('8900000', { currency: 'LBP' });
    await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89000', effectiveFrom: new Date(), createdById: f.admin.id } });
    const sale = (paymentRate?: string) => request('100', { deposits: [{ advanceId: deposit.id, amount: '100' }], ...(paymentRate ? { paymentRate } : {}) });
    await expect(checkout(sale('91000'))).rejects.toThrow(/was not in force/);
    // Without the screen's rate, the day's opening 89,500 asks for more than the deposit holds.
    await expect(checkout(sale())).rejects.toMatchObject({ code: 'DEPOSIT_CHANGED' });
    const order = await checkout(sale('89000'));
    expect((await debt(order.id))?.status).toBe('PAID');
    const use = await f.db.customerAdvanceApplication.findFirstOrThrow({ where: { advanceId: deposit.id } });
    expect([use.exchangeRate.toFixed(0), use.advanceAmount.toFixed(0), use.baseUsd.toFixed(2)]).toEqual(['89000', '8900000', '100.00']);
    expect(await f.heldUnused('LBP')).toMatch(/^0(\.00)?$/);
  });

  it('replays the same request without using the deposit twice', async () => {
    const deposit = await f.receive('100');
    const input = request('100', { deposits: [{ advanceId: deposit.id, amount: '60' }], payments: [cash('40')] });
    const first = await checkout(input);
    expect((await checkout(input)).id).toBe(first.id);
    expect(await f.uses(deposit.id)).toBe(1);
    expect(await f.heldUnused()).toBe('40.00');
  });

  it('refuses a deposit without a customer, a repeated deposit, and a quick sale with no money', async () => {
    const advanceId = randomUUID(), ok = (extra: Record<string, unknown>) => newSaleSchema.safeParse(request('100', extra)).success;
    expect(ok({ deposits: [{ advanceId, amount: '100' }] })).toBe(true);
    expect(ok({ customerId: null, deposits: [{ advanceId, amount: '100' }] })).toBe(false);
    expect(ok({ deposits: [{ advanceId, amount: '50' }, { advanceId, amount: '50' }] })).toBe(false);
    expect(ok({})).toBe(false);
  });
});
