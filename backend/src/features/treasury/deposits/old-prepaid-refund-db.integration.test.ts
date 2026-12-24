import { randomUUID } from 'node:crypto';
import type { Currency } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { DebtsService } from '../../financial/debts/debts.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { advanceFromPayment } from '../customer-advances';
import { TreasuryService } from '../treasury.service';
import { cancelOldPrepaid } from './deposit-refund';

type Receipt = { amount: string; currency?: Currency; received?: string; over?: string; imported?: boolean };
describe.runIf(treasuryDbEnabled)('cancel and refund an old prepaid purchase', () => {
  let f: DepositFixture, day: Date;
  beforeEach(async () => {
    f = await depositFixture(); day = new Date(`${f.today}T00:00:00Z`);
    for (const [box, countedBalance] of [[f.cashUsd, '500'], [f.cashLbp, '10000000']] as const) {
      await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: box.id, countedBalance, businessDate: f.today }));
    }
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);

  /** `amount` counts towards the purchase in USD; `received` is the receipt in its own currency; `over` is an overpaid part. */
  async function old(receipts: Receipt[]) {
    const debt = await f.db.debt.create({ data: { branchId: f.branch.id, customerId: f.customerId, kind: 'PREPAID_PURCHASE', description: 'Synthetic washer',
      originalAmount: '900', baseOriginalAmount: '900', dueDate: day, createdById: f.admin.id } });
    const prepaid = await f.db.prepaidPurchase.create({ data: { debtId: debt.id } });
    for (const { amount, currency = 'USD', received = amount, over = '0', imported } of receipts) {
      const total = String(Number(received) + Number(over)), rate = currency === 'LBP' ? '89500' : '1';
      const payment = await f.db.payment.create({ data: { branchId: f.branch.id, customerId: f.customerId, totalAmount: total, currency, exchangeRate: rate,
        baseAmount: currency === 'LBP' ? amount : total, paymentDate: day, paymentMethod: 'OTHER', createdById: f.admin.id, ...(imported ? { treasuryExcludedReason: 'CUSTOMER_IMPORT' } : {}) } });
      await f.db.paymentAllocation.create({ data: { paymentId: payment.id, debtId: debt.id, amount, paymentAmount: received, exchangeRate: rate } });
      if (!imported) await runFinancialTransaction(tx => TreasuryService.receivePayment(tx, payment, { boxId: (currency === 'USD' ? f.cashUsd : f.cashLbp).id }));
      if (Number(over)) await runFinancialTransaction(tx => advanceFromPayment(tx, payment, payment.totalAmount.minus(received)));
    }
    return { prepaid, debt };
  }
  const cancel = (prepaidId: string, extra: { requestId?: string; boxIds?: Partial<Record<Currency, string>>; userId?: string; refund?: Partial<Record<Currency, string>> } = {}) => runFinancialTransaction(tx =>
    cancelOldPrepaid(tx, { prepaidId, branchId: f.branch.id, userId: f.admin.id, boxIds: { USD: f.cashUsd.id, LBP: f.cashLbp.id }, requestId: randomUUID(), ...extra }));
  const box = async (id: string) => (await f.db.cashBox.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);
  const debtRow = (id: string) => f.db.debt.findUniqueOrThrow({ where: { id }, include: { paymentAllocations: true } });
  const linked = (prepaidPurchaseId: string) => f.db.customerAdvance.findMany({ where: { prepaidPurchaseId }, include: { refunds: true } });

  it('refunds a pending prepaid purchase paid in two receipts', async () => {
    const { prepaid, debt } = await old([{ amount: '100' }, { amount: '50' }]);
    expect(await box(f.cashUsd.id)).toBe('650.00');
    expect(await cancel(prepaid.id)).toEqual({ prepaidId: prepaid.id, refunded: { USD: '150.00' } });
    expect(await box(f.cashUsd.id)).toBe('500.00');
    const row = await debtRow(debt.id);
    expect([row.status, row.cancelReason]).toEqual(['CANCELLED', 'Deposit cancelled by admin']);
    expect(row.paymentAllocations.every(allocation => allocation.voidedAt && allocation.voidedById === f.admin.id)).toBe(true);
    expect(await linked(prepaid.id)).toHaveLength(2);
    expect(await f.heldUnused()).toBe('0.00');
  });

  it('refuses to pay an amount other than the one shown, and moves nothing', async () => {
    const { prepaid, debt } = await old([{ amount: '100' }, { amount: '10', currency: 'LBP', received: '895000' }]);
    const before = [await box(f.cashUsd.id), await box(f.cashLbp.id)];
    for (const refund of [{ USD: '100.00' }, { USD: '90.00', LBP: '895000' }]) await expect(cancel(prepaid.id, { refund })).rejects.toMatchObject({ code: 'DEPOSIT_CHANGED' });
    expect([await box(f.cashUsd.id), await box(f.cashLbp.id), (await debtRow(debt.id)).status]).toEqual([...before, 'UNPAID']);
    expect((await cancel(prepaid.id, { refund: { USD: '100.00', LBP: '895000' } })).refunded).toEqual({ USD: '100.00', LBP: '895000' });
  });

  it('records the refund of one cancelled earlier', async () => {
    const { prepaid, debt } = await old([{ amount: '100' }]), cancelledAt = new Date('2026-11-01T08:00:00Z');
    await f.db.debt.update({ where: { id: debt.id }, data: { status: 'CANCELLED', cancelledAt, cancelledById: f.admin.id, cancelReason: 'Old cancel' } });
    await cancel(prepaid.id);
    expect(await debtRow(debt.id)).toMatchObject({ status: 'CANCELLED', cancelledAt, cancelReason: 'Old cancel' });
    expect(await box(f.cashUsd.id)).toBe('500.00');
    await expect(cancel(prepaid.id)).rejects.toMatchObject({ code: 'DEPOSIT_REFUNDED' });
  });

  it('refunds USD and LBP receipts from their own boxes', async () => {
    const { prepaid } = await old([{ amount: '100' }, { amount: '20', currency: 'LBP', received: '1790000' }]);
    expect((await cancel(prepaid.id)).refunded).toEqual({ USD: '100.00', LBP: '1790000' });
    expect([await box(f.cashUsd.id), await box(f.cashLbp.id)]).toEqual(['500.00', '10000000.00']);
  });

  it('saves nothing when one currency has no box', async () => {
    const { prepaid, debt } = await old([{ amount: '100' }, { amount: '20', currency: 'LBP', received: '1790000' }]);
    await expect(cancel(prepaid.id, { boxIds: { USD: f.cashUsd.id } })).rejects.toThrow(/cash box for each currency/);
    const row = await debtRow(debt.id);
    expect(row.status).not.toBe('CANCELLED');
    expect(row.paymentAllocations.every(allocation => !allocation.voidedAt)).toBe(true);
    expect([await box(f.cashUsd.id), await box(f.cashLbp.id)]).toEqual(['600.00', '11790000.00']);
  });

  it('refunds an imported deposit without a receipt voucher', async () => {
    const { prepaid } = await old([{ amount: '100', imported: true }]);
    await cancel(prepaid.id);
    expect(await box(f.cashUsd.id)).toBe('400.00');
    expect(await f.receiptVouchers()).toBe(0);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'PAYMENT' } })).toBe(1);
  });

  it('refunds only the purchase part of an overpaid receipt', async () => {
    const { prepaid } = await old([{ amount: '100', over: '30' }]);
    expect((await cancel(prepaid.id)).refunded).toEqual({ USD: '100.00' });
    expect(await box(f.cashUsd.id)).toBe('530.00');
    expect(await f.heldUnused()).toBe('30.00');
  });

  it('pays once when the request is repeated', async () => {
    const { prepaid } = await old([{ amount: '100' }, { amount: '50' }]), requestId = randomUUID();
    const first = await cancel(prepaid.id, { requestId });
    expect(await cancel(prepaid.id, { requestId })).toEqual(first);
    expect((await linked(prepaid.id)).flatMap(row => row.refunds)).toHaveLength(2);
    expect(await box(f.cashUsd.id)).toBe('500.00');
    const other = await old([{ amount: '10' }]);
    await expect(cancel(other.prepaid.id, { requestId })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('refuses a delivered prepaid purchase and a non-admin', async () => {
    const { prepaid } = await old([{ amount: '100' }]);
    await expect(cancel(prepaid.id, { userId: f.accountant.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await f.db.prepaidPurchase.update({ where: { id: prepaid.id }, data: { status: 'DELIVERED', deliveredAt: day, deliveredById: f.admin.id } });
    await expect(cancel(prepaid.id)).rejects.toMatchObject({ code: 'DEPOSIT_USED' });
  });

  it('refuses the old cancel when money is on it, and still allows it when unpaid', async () => {
    const user = { userId: f.admin.id, role: 'ADMIN' as const }, reason = 'Customer changed plans';
    const paid = await old([{ amount: '100' }]), unpaid = await old([]);
    await expect(DebtsService.cancelDebt(paid.debt.id, { reason }, user)).rejects.toThrow(/Cancel and refund/);
    expect((await DebtsService.cancelDebt(unpaid.debt.id, { reason }, user)).status).toBe('CANCELLED');
  });
});
