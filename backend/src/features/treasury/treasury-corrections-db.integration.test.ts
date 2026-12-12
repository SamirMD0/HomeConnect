import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DebtsService } from '../financial/debts/debts.service';
import { DebtsRepository } from '../financial/debts/debts.repository';
import { InstallmentPlansService } from '../financial/installment-plans/installment-plans.service';
import { PaymentsService } from '../financial/payments/payments.service';
import { SupplierTransactionsService } from '../suppliers/transactions/supplier-transactions.service';
import { SupplierPurchasesService } from '../suppliers/purchases/supplier-purchases.service';
import { SalesReturnRequestsService } from '../sales/returns/sales-return-requests.service';
import { SalesOrdersService } from '../sales/sales-orders/sales-orders.service';
import { SalesReturnReversalsService } from '../sales/returns/sales-return-reversals.service';
import { TreasuryService } from './treasury.service';
import { postTreasuryVoucher } from './treasury-posting';

describe.runIf(treasuryDbEnabled)('treasury business corrections and money out', () => {
  let f: TreasuryFixture;
  let customerId: string, debtId: string, supplierId: string;
  let createdSettings = false;
  let taxProfileId: string | undefined, taxRateId: string | undefined;
  const today = () => todayInBusinessTimezone();
  const actor = () => ({ userId: f.admin.id, role: 'ADMIN' });
  const reason = 'Synthetic treasury correction';
  const source = () => ({ branchId: f.branch.id, userId: f.admin.id, amount: '100', currency: 'USD' as const, exchangeRate: '1', businessDate: today(), sourceType: 'TEST_FUNDING', sourceId: randomUUID() });
  // Review fix: an admin pays a supplier in cash from custody only with the cash on hand.
  const fundCustody = (amount = '100', currency: 'USD' | 'LBP' = 'USD', exchangeRate = '1') => runFinancialTransaction(tx => TreasuryService.receive(tx, { ...source(), amount, currency, exchangeRate, method: 'CASH' }));
  const fundBranch = (amount = '200') => runFinancialTransaction(tx => TreasuryService.receive(tx, { ...source(), amount, method: 'OTHER', boxId: f.cashUsd.id }));
  const record = async (excluded = false) => {
    if (excluded) return runFinancialTransaction(async tx => {
      const p = await DebtsRepository.createPayment(tx, { customerId, totalAmount: new Prisma.Decimal('100'), paymentDate: new Date(`${today()}T00:00:00Z`), paymentMethod: 'CASH', createdById: f.admin.id, treasuryExcludedReason: 'HISTORICAL' });
      await DebtsRepository.createDebtPaymentAllocation(tx, { debtId, paymentId: p.id, amount: p.totalAmount });
      return p;
    });
    await DebtsService.recordDebtPayment(debtId, { amount: '100', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID() }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    return f.db.payment.findFirstOrThrow({ where: { branchId: f.branch.id }, orderBy: { createdAt: 'desc' } });
  };
  beforeEach(async () => {
    f = await treasuryFixture();
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic corrections', phone: randomUUID(), createdBy: f.admin.id } })).id;
    debtId = (await DebtsService.createDebt(customerId, { amount: '1000', description: 'Synthetic obligation', dueDate: '2099-01-01' }, actor())).id;
    supplierId = (await f.db.supplier.create({ data: { branchId: f.branch.id, name: 'Synthetic supplier', phone: randomUUID(), createdById: f.admin.id } })).id;
    if (!(await f.db.businessSettings.findUnique({ where: { id: 'primary' } }))) {
      await f.db.businessSettings.create({ data: { id: 'primary' } }); createdSettings = true;
    }
  }, 60000);
  afterEach(async () => {
    if (taxProfileId) { await f.db.taxProfile.delete({ where: { id: taxProfileId } }); taxProfileId = undefined; }
    if (taxRateId) { await f.db.taxRate.delete({ where: { id: taxRateId } }); taxRateId = undefined; }
    if (createdSettings) { await f.db.businessSettings.delete({ where: { id: 'primary' } }); createdSettings = false; }
    await f.close();
  }, 60000);

  it('voids after handover only from an explicit funded admin box and preserves the original voucher', async () => {
    const p = await record();
    const original = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: p.id } });
    await runFinancialTransaction(tx => postTreasuryVoucher(tx, { ...source(), type: 'TRANSFER', sourceDirection: 'TRANSFER', fromBoxId: original.toBoxId, toBoxId: f.cashUsd.id }));
    await expect(PaymentsService.voidPayment(p.id, { reason, sourceScreen: 'API' }, actor(), f.scope)).rejects.toThrow(/box|cash/i);
    expect((await f.db.payment.findUniqueOrThrow({ where: { id: p.id } })).voidedAt).toBeNull();
    await PaymentsService.voidPayment(p.id, { reason, sourceScreen: 'API', treasuryBoxId: f.cashUsd.id } as never, actor(), f.scope);
    const saved = await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: original.id } });
    expect([saved.amount.toFixed(2), saved.toBoxId, saved.status]).toEqual(['100.00', original.toBoxId, 'REVERSED']);
    const reversal = await f.db.treasuryVoucher.findUniqueOrThrow({ where: { reversesVoucherId: original.id } });
    expect(reversal.fromBoxId).toBe(f.cashUsd.id);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('0.00');
  });

  it('reverses and reposts same-ID corrections and amount reissues in the business transaction', async () => {
    const p = await record();
    await PaymentsService.correctPayment(p.id, { paymentDate: today(), paymentMethod: 'CARD', reason, sourceScreen: 'API' }, actor(), f.scope);
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: p.id, type: 'REVERSAL' } })).toBe(1);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('100.00');
    const reissued = await PaymentsService.correctPayment(p.id, { amount: '120', paymentDate: today(), paymentMethod: 'CASH', reason, sourceScreen: 'API' }, actor(), f.scope);
    expect(reissued.replacementPaymentId).toBeTruthy();
    const live = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: reissued.replacementPaymentId!, type: 'RECEIPT' } });
    expect(live.amount.toFixed(2)).toBe('120.00');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'REVERSAL' } })).toBe(2);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('0.00');
  });

  it('keeps historical sources and their replacement payment excluded', async () => {
    const p = await record(true);
    const result = await PaymentsService.correctPayment(p.id, { amount: '120', paymentDate: today(), paymentMethod: 'CASH', reason, sourceScreen: 'API' }, actor(), f.scope);
    const replacement = await f.db.payment.findUniqueOrThrow({ where: { id: result.replacementPaymentId! } });
    expect(replacement.treasuryExcludedReason).toBe('HISTORICAL');
    await PaymentsService.voidPayment(replacement.id, { reason, sourceScreen: 'API' }, actor(), f.scope);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(0);
  });

  const supplierInput = () => ({ type: 'SUPPLIER_PAYMENT' as const, amount: '50', currency: 'USD' as const, paymentMethod: 'CASH_USD' as const, transactionDate: today(), description: 'Synthetic payout', idempotencyKey: randomUUID() });
  it('posts supplier edits, removal and restore once and recomputes source USD values', async () => {
    await fundCustody();
    const p = await SupplierTransactionsService.create(supplierId, supplierInput(), actor(), {}, f.scope);
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: p.id, type: 'PAYMENT' } })).toBe(1);
    await SupplierTransactionsService.update(p.id, { amount: '60', paymentMethod: 'BANK_TRANSFER', reason } as never, actor(), {});
    expect((await f.db.supplierTransaction.findUniqueOrThrow({ where: { id: p.id } })).baseAmount.toFixed(2)).toBe('60.00');
    await SupplierTransactionsService.remove(p.id, { reason }, actor(), {});
    await SupplierTransactionsService.restore(p.id, { reason }, actor(), {});
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: p.id, type: 'PAYMENT' } })).toBe(3);
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: p.id, type: 'REVERSAL' } })).toBe(2);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('-60.00');
  });

  it('allows one concurrent supplier edit, preserving historical exclusions on restore', async () => {
    await fundCustody();
    const p = await SupplierTransactionsService.create(supplierId, supplierInput(), actor(), {}, f.scope);
    const edits = await Promise.allSettled(['60', '70'].map(amount => SupplierTransactionsService.update(p.id, { amount, reason, expectedRevision: 0 } as never, actor(), {})));
    expect(edits.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const historical = await f.db.supplierTransaction.create({ data: { branchId: f.branch.id, supplierId, type: 'SUPPLIER_PAYMENT', direction: 'DECREASE_OWED', paymentMethod: 'CASH_USD', amount: '25', baseAmount: '25', transactionDate: new Date(`${today()}T00:00:00Z`), description: 'Historical excluded', treasuryExcludedReason: 'HISTORICAL', createdById: f.admin.id } });
    await SupplierTransactionsService.remove(historical.id, { reason }, actor(), {});
    await SupplierTransactionsService.restore(historical.id, { reason }, actor(), {});
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: historical.id } })).toBe(0);
  });

  it('restores a supplier payout from its original selected box', async () => {
    const p = await SupplierTransactionsService.create(supplierId, { ...supplierInput(), treasuryBoxId: f.cashUsd.id }, actor(), {}, f.scope);
    await SupplierTransactionsService.remove(p.id, { reason }, actor(), {}, f.scope);
    await SupplierTransactionsService.restore(p.id, { reason }, actor(), {}, f.scope);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('-50.00');
    expect(await f.db.cashBox.count({ where: { ownerUserId: f.admin.id, branchId: f.branch.id } })).toBe(0);
  });

  it('moves a supplier payment between currencies using a new exact source snapshot', async () => {
    const rate = await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000', effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    try {
      await fundCustody();
      await fundCustody('9000000', 'LBP', '90000');
      const p = await SupplierTransactionsService.create(supplierId, supplierInput(), actor(), {}, f.scope);
      await SupplierTransactionsService.update(p.id, { currency: 'LBP', amount: '9000000', paymentMethod: 'CASH_LBP', reason }, actor(), {});
      const updated = await f.db.supplierTransaction.findUniqueOrThrow({ where: { id: p.id } });
      expect(updated.baseAmount.toFixed(2)).toBe('100.00');
      const live = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: p.id, status: 'POSTED', type: 'PAYMENT' } });
      expect([live.currency, live.amount.toFixed(0), live.baseUsd.toFixed(2)]).toEqual(['LBP', '9000000', '100.00']);
    } finally { await f.db.exchangeRate.delete({ where: { id: rate.id } }); }
  });

  it('posts the settled portion of a supplier purchase to the chosen bank and fingerprints its destination', async () => {
    taxRateId = (await f.db.taxRate.create({ data: { code: randomUUID(), name: 'Synthetic zero', nameAr: 'Synthetic zero', ratePercent: '0', effectiveFrom: new Date('2020-01-01'), createdById: f.admin.id } })).id;
    taxProfileId = (await f.db.taxProfile.create({ data: { code: randomUUID(), name: 'Synthetic zero', nameAr: 'Synthetic zero', taxRateId } })).id;
    const input = { idempotencyKey: randomUUID(), transactionDate: today(), description: 'Synthetic manual purchase', currency: 'USD', receiveStock: false, paidAmount: '50', paymentMethod: 'BANK_TRANSFER', treasuryBoxId: f.bankUsd.id, lines: [{ kind: 'MANUAL', description: 'Synthetic manual charge', amount: '100', taxProfileId }] } as never;
    await SupplierPurchasesService.create(supplierId, input, actor(), {}, f.scope);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.bankUsd.id } })).balance.toFixed(2)).toBe('-50.00');
    await SupplierPurchasesService.create(supplierId, input, actor(), {}, f.scope);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
    await expect(SupplierPurchasesService.create(supplierId, { ...input as object, treasuryBoxId: f.cashUsd.id } as never, actor(), {}, f.scope)).rejects.toMatchObject({ code: 'PAYMENT_IDEMPOTENCY_CONFLICT' });
  });

  it('rolls a failed supplier correction back together with its reversal, revision and cash balance', async () => {
    await fundCustody();
    const p = await SupplierTransactionsService.create(supplierId, supplierInput(), actor(), {}, f.scope);
    await f.db.cashBox.update({ where: { id: f.bankUsd.id }, data: { isActive: false } });
    await expect(SupplierTransactionsService.update(p.id, { amount: '60', paymentMethod: 'BANK_TRANSFER', reason }, actor(), {})).rejects.toThrow(/bank box/i);
    expect((await f.db.supplierTransaction.findUniqueOrThrow({ where: { id: p.id } })).treasuryRevision).toBe(0);
    expect(await f.db.treasuryVoucher.count({ where: { sourceId: p.id } })).toBe(1);
    expect((await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: p.id } })).status).toBe('POSTED');
    expect((await f.db.cashBox.findFirstOrThrow({ where: { branchId: f.branch.id, ownerUserId: f.admin.id, currency: 'USD' } })).balance.toFixed(2)).toBe('50.00');
  });

  it.each(['counter', 'prepaid', 'refund', 'supplier edit'])('refuses All scope with a single branch for %s money writes', async kind => {
    const all = { ...f.scope, mode: 'all' as const };
    const operation = async () => {
      if (kind === 'counter') return SalesOrdersService.create({ paidAmount: '100', orderDate: today(), currency: 'USD', idempotencyKey: randomUUID() } as never, actor(), {}, all);
      if (kind === 'prepaid') return DebtsService.createPrepaidPurchase(customerId, { itemName: 'Synthetic prepaid', paymentAmount: '50', fullAmount: '100' }, actor(), all);
      if (kind === 'supplier edit') {
        await fundCustody();
        const p = await SupplierTransactionsService.create(supplierId, supplierInput(), actor(), {}, f.scope);
        return SupplierTransactionsService.update(p.id, { amount: '60', reason }, actor(), {}, all);
      }
      const s = await sale();
      return SalesReturnRequestsService.submit(s.row.id, s.input, actor(), {}, all);
    };
    await expect(operation()).rejects.toMatchObject({ code: 'BRANCH_SELECTION_REQUIRED' });
  });

  it('reallocates an installment payment without moving cash or adding a voucher', async () => {
    const plan = await InstallmentPlansService.createPlan(customerId, { totalAmount: '200', description: 'Synthetic plan', startDate: today(), installmentCount: 2, frequency: 'MONTHLY' }, actor());
    await InstallmentPlansService.recordPlanPayment(plan.id, { amount: '100', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID() }, actor(), f.scope);
    const p = await f.db.payment.findFirstOrThrow({ where: { branchId: f.branch.id } });
    const second = await f.db.installment.findFirstOrThrow({ where: { installmentPlanId: plan.id, installmentNumber: 2 } });
    await PaymentsService.reallocatePayment(p.id, { allocations: [{ installmentId: second.id, amount: '100' }], reason, sourceScreen: 'API' }, actor(), f.scope);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
    expect(await f.db.treasuryEntry.count({ where: { branchId: f.branch.id } })).toBe(1);
  });

  async function sale() {
    const row = await f.db.salesOrder.create({ data: { branchId: f.branch.id, customerId, orderNumber: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: new Date(`${today()}T00:00:00Z`), deliveredAt: new Date(`${today()}T00:00:00Z`), fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', itemsSubtotal: '100', totalAmount: '100', paidAmount: '100', remainingAmount: '0', baseSubtotal: '100', baseTotalAmount: '100', basePaidAmount: '100', baseRemainingAmount: '0', createdById: f.admin.id } });
    const item = await f.db.salesOrderItem.create({ data: { salesOrderId: row.id, manualProductName: 'Synthetic manual item', productNameSnapshot: 'Synthetic manual item', quantity: 1, unitPrice: '100', lineTotal: '100', baseUnitPrice: '100', baseLineTotal: '100', taxRateSnapshot: '0', unitPriceExVat: '100', vatAmount: '0', lineTotalIncVat: '100' } });
    return { row, input: { idempotencyKey: randomUUID(), items: [{ salesOrderItemId: item.id, quantity: 1, stockDisposition: 'DAMAGED' as const, conditionNote: 'Synthetic return' }], returnDeliveryFee: false, refundMethod: 'CASH_OUT' as const, reason, overrideReturnWindow: false } };
  }
  it('refuses an unfunded staff refund, then posts a funded one with password confirmation', async () => {
    const s = await sale();
    s.input.items[0].stockDisposition = 'SELLABLE' as never; const user = { userId: f.accountant.id, role: 'ACCOUNTANT' };
    const password = 'Synthetic treasury return password';
    await f.db.user.update({ where: { id: f.accountant.id }, data: { password: await bcrypt.hash(password, 4) } });
    await expect(SalesReturnRequestsService.submit(s.row.id, { ...s.input, accountPassword: password }, user, {}, f.scope)).rejects.toThrow(/enough cash/i);
    expect(await f.db.salesReturn.count({ where: { salesOrderId: s.row.id } })).toBe(0);
    await runFinancialTransaction(tx => TreasuryService.receive(tx, { ...source(), userId: f.accountant.id, method: 'CASH' }));
    const result = await SalesReturnRequestsService.submit(s.row.id, { ...s.input, accountPassword: password }, user, {}, f.scope);
    expect(result.outcome).toBe('POSTED');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'PAYMENT' } })).toBe(1);
  });

  it.each([true, false])('return reversal recovered=%s posts a receipt or the original payer shortage', async recovered => {
    await fundBranch();
    const s = await sale();
    const posted = await SalesReturnRequestsService.submit(s.row.id, { ...s.input, treasuryBoxId: f.cashUsd.id } as never, actor(), {}, f.scope);
    if (posted.outcome !== 'POSTED') throw new Error('Expected posted return');
    const out = await f.db.treasuryVoucher.findFirstOrThrow({ where: { branchId: f.branch.id, sourceType: 'CUSTOMER_REFUND' } });
    expect(out.fromBoxId).toBe(f.cashUsd.id);
    const reversed = await SalesReturnReversalsService.reverse(posted.salesReturn.id, { reason, cashRefundRecovered: recovered, cashRefundNote: 'Synthetic cash was not recovered' }, actor(), {}, f.scope);
    const vouchers = await f.db.treasuryVoucher.findMany({ where: { sourceType: 'RETURN_REVERSAL', sourceId: reversed.id } });
    const shortages = await f.db.staffShortage.findMany({ where: { branchId: f.branch.id } });
    if (recovered) { expect(vouchers).toHaveLength(1); expect(vouchers[0].type).toBe('RECEIPT'); expect(shortages).toHaveLength(0); }
    else { expect(vouchers).toHaveLength(0); expect(shortages).toMatchObject([{ userId: f.admin.id, amount: new Prisma.Decimal('100') }]); }
  });

  it('lets an approving admin choose the branch box for a staff requested cash refund', async () => {
    const s = await sale();
    const password = 'Synthetic request confirmation';
    await f.db.user.update({ where: { id: f.employee.id }, data: { password: await bcrypt.hash(password, 4) } });
    const requested = await SalesReturnRequestsService.submit(s.row.id, { ...s.input, accountPassword: password }, { userId: f.employee.id, role: 'EMPLOYEE' }, {}, f.scope);
    if (requested.outcome !== 'REQUESTED') throw new Error('Expected staff request');
    await fundBranch();
    const approved = await SalesReturnRequestsService.approve(requested.request.id, { treasuryBoxId: f.cashUsd.id } as never, actor(), {}, f.scope);
    const refund = await f.db.cashRefund.findFirstOrThrow({ where: { salesReturnId: approved.salesReturn.id } });
    expect(await f.db.treasuryVoucher.findFirst({ where: { sourceId: refund.id } })).toMatchObject({ fromBoxId: f.cashUsd.id, createdById: f.admin.id, amount: new Prisma.Decimal('100') });
  });

  it('assigns unrecovered cash to the staff refund payer rather than the reversing admin', async () => {
    const s = await sale(); s.input.items[0].stockDisposition = 'SELLABLE' as never;
    const password = 'Synthetic treasury return password';
    await f.db.user.update({ where: { id: f.accountant.id }, data: { password: await bcrypt.hash(password, 4) } });
    await runFinancialTransaction(tx => TreasuryService.receive(tx, { ...source(), userId: f.accountant.id, method: 'CASH' }));
    const posted = await SalesReturnRequestsService.submit(s.row.id, { ...s.input, accountPassword: password }, { userId: f.accountant.id, role: 'ACCOUNTANT' }, {}, f.scope);
    if (posted.outcome !== 'POSTED') throw new Error('Expected posted return');
    await SalesReturnReversalsService.reverse(posted.salesReturn.id, { reason, cashRefundRecovered: false, cashRefundNote: 'Synthetic unrecovered cash' }, actor(), {}, f.scope);
    expect((await f.db.staffShortage.findFirstOrThrow({ where: { branchId: f.branch.id } })).userId).toBe(f.accountant.id);
  });
});
