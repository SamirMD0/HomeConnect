import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { DebtsService } from '../financial/debts/debts.service';
import { InstallmentPlansService } from '../financial/installment-plans/installment-plans.service';
import { CustomerFinancialSummaryService } from '../financial/customer-summary/customer-financial-summary.service';
import { TreasuryService } from './treasury.service';
import { recordCustomerAdvance, applyCustomerAdvance, refundCustomerAdvance, customerAdvanceBalances } from './customer-advances';
import { decideIncomingCheque } from './cheques';

describe.runIf(treasuryDbEnabled)('customer advances without duplicate money movement', () => {
  let f: TreasuryFixture, customerId: string;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => {
    f = await treasuryFixture();
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic advance customer', phone: randomUUID(), createdBy: f.admin.id } })).id;
  }, 60000);
  afterEach(async () => { if (f) await f.db.exchangeRate.deleteMany({ where: { createdById: f.admin.id } }); await f?.close(); }, 60000);
  const debt = (amount = '30') => DebtsService.createDebt(customerId, { amount, currency: 'USD', description: 'Synthetic advance debt', dueDate: today() }, { userId: f.admin.id, role: 'ADMIN' });
  const receive = (amount = '30') => runFinancialTransaction(tx => recordCustomerAdvance(tx, { branchId: f.branch.id, userId: f.employee.id,
    customerId, amount, currency: 'USD', businessDate: today(), paymentMethod: 'CASH', requestId: randomUUID() }));
  const held = () => runFinancialTransaction(tx => customerAdvanceBalances(tx, customerId, f.employee.id, f.scope));

  it('receives cash into staff custody once and shows advance held separately from debt and store credit', async () => {
    const input = { branchId: f.branch.id, userId: f.employee.id, customerId, amount: '50', currency: 'USD' as const,
      businessDate: today(), paymentMethod: 'CASH' as const, requestId: randomUUID() };
    const advance = await runFinancialTransaction(tx => recordCustomerAdvance(tx, input));
    expect((await runFinancialTransaction(tx => recordCustomerAdvance(tx, input))).id).toBe(advance.id);
    expect((await held()).held.USD).toBe('50.00');
    const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: advance.paymentId! } });
    expect(voucher.amount.toFixed(2)).toBe('50.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: voucher.toBoxId! } })).ownerUserId).toBe(f.employee.id);
    const summary = await CustomerFinancialSummaryService.getCustomerFinancialSummary(customerId,
      { includeCancelled: false, includePayments: true, paymentLimit: 10, debtLimit: 10, planLimit: 10 });
    expect([summary.summary.totalOutstanding, summary.summary.advanceHeld.USD, summary.summary.storeCreditHeld.USD]).toEqual(['0.00', '50.00', '0.00']);
    await expect(runFinancialTransaction(tx => recordCustomerAdvance(tx, { ...input, amount: '51' }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it("answers a staff repeat on the next day with the first deposit", async () => {
    const input = { branchId: f.branch.id, userId: f.employee.id, customerId, amount: '50', currency: 'USD' as const, paymentMethod: 'CASH' as const, requestId: randomUUID() };
    const save = (extra: { amount?: string } = {}) => runFinancialTransaction(tx => recordCustomerAdvance(tx, { ...input, businessDate: today(), ...extra }));
    const first = await save(), firstDay = today();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 86400000 });
    try {
      expect(today()).not.toBe(firstDay);
      expect((await save()).id).toBe(first.id);
      await expect(save({ amount: '51' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    } finally { vi.useRealTimers(); }
    expect(await f.db.customerAdvance.count({ where: { customerId } })).toBe(1);
  });

  it("answers an admin's repeat for a day closed since with the deposit saved on a later day", async () => {
    const saved = today(), asked = new Date(Date.parse(`${saved}T00:00:00Z`) - 86400000);
    const input = { branchId: f.branch.id, userId: f.admin.id, customerId, amount: '50', currency: 'USD' as const, paymentMethod: 'CASH' as const, requestId: randomUUID() };
    const save = (extra: { businessDate?: string; amount?: string } = {}) => runFinancialTransaction(tx => recordCustomerAdvance(tx, { ...input, businessDate: asked.toISOString().slice(0, 10), ...extra }));
    const first = await save({ businessDate: saved });
    // The day is still open, so a different date is a different request.
    await expect(save()).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    const { toBoxId } = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: first.paymentId! } });
    await f.db.cashBox.update({ where: { id: toBoxId! }, data: { closedThrough: asked } });
    expect((await save()).id).toBe(first.id);
    await expect(save({ amount: '51' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(await f.db.customerAdvance.count({ where: { customerId } })).toBe(1);
  });

  it('splits $100 against $70 into a settled debt and a $30 advance with one $100 voucher, then applies it without a new voucher', async () => {
    const first = await debt('70');
    const input = { amount: '100', currency: 'USD' as const, paymentDate: today(), paymentMethod: 'CASH' as const,
      idempotencyKey: randomUUID(), keepExtraAsAdvance: true };
    await DebtsService.recordDebtPayment(first.id, input, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    await DebtsService.recordDebtPayment(first.id, input, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    const advance = await f.db.customerAdvance.findFirstOrThrow({ where: { customerId } });
    expect(advance.amountReceived.toFixed(2)).toBe('30.00');
    expect((await f.db.debt.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('PAID');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
    expect((await f.db.treasuryVoucher.findFirstOrThrow({ where: { branchId: f.branch.id } })).amount.toFixed(2)).toBe('100.00');
    const next = await debt('30');
    const application = { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.accountant.id,
      debtId: next.id, amount: '30', requestId: randomUUID() };
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, application));
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, application));
    expect((await f.db.debt.findUniqueOrThrow({ where: { id: next.id } })).status).toBe('PAID');
    expect((await held()).held.USD).toBe('0.00');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
    expect(await f.db.customerAdvanceApplication.count({ where: { advanceId: advance.id } })).toBe(1);
  });

  it('keeps the old overpayment refusal without the tick and supports installment overpayment with it', async () => {
    const first = await debt('70');
    await expect(DebtsService.recordDebtPayment(first.id, { amount: '100', currency: 'USD', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID() },
      { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope)).rejects.toMatchObject({ code: 'OVERPAYMENT' });
    const plan = await InstallmentPlansService.createPlan(customerId, { totalAmount: '70', currency: 'USD', description: 'Advance installment test',
      startDate: today(), installmentCount: 2, frequency: 'MONTHLY' }, { userId: f.admin.id, role: 'ADMIN' });
    await InstallmentPlansService.recordPlanPayment(plan.id, { amount: '100', currency: 'USD', paymentDate: today(), paymentMethod: 'CASH',
      idempotencyKey: randomUUID(), keepExtraAsAdvance: true }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    expect((await f.db.installmentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('COMPLETED');
    expect((await held()).held.USD).toBe('30.00');
    expect(await f.db.payment.count({ where: { customerId } })).toBe(1);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
  });

  it('never over-applies one advance under two simultaneous requests', async () => {
    const advance = await receive('30'), a = await debt('30'), b = await debt('30');
    const results = await Promise.allSettled([a, b].map(target => runFinancialTransaction(tx => applyCustomerAdvance(tx,
      { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.employee.id, debtId: target.id, amount: '30', requestId: randomUUID() }))));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await held()).held.USD).toBe('0.00');
    expect((await f.db.customerAdvanceApplication.aggregate({ where: { advanceId: advance.id, voidedAt: null }, _sum: { advanceAmount: true } }))._sum.advanceAmount!.toFixed(2)).toBe('30.00');
  });

  it('refunds only as admin from an eligible funded box and never from another user custody', async () => {
    const advance = await receive('50');
    const custody = await f.db.cashBox.findFirstOrThrow({ where: { ownerUserId: f.employee.id, branchId: f.branch.id, currency: 'USD' } });
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, countedBalance: '100', businessDate: today() }));
    const input = { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.admin.id, amount: '20', boxId: f.cashUsd.id,
      businessDate: today(), reason: 'Customer requested an advance refund', requestId: randomUUID() };
    await expect(runFinancialTransaction(tx => refundCustomerAdvance(tx, { ...input, userId: f.employee.id }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(runFinancialTransaction(tx => refundCustomerAdvance(tx, { ...input, boxId: custody.id }))).rejects.toThrow(/own custody/i);
    await runFinancialTransaction(tx => refundCustomerAdvance(tx, input));
    await runFinancialTransaction(tx => refundCustomerAdvance(tx, input));
    expect((await held()).held.USD).toBe('30.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('80.00');
    expect(await f.db.customerAdvanceRefund.count({ where: { advanceId: advance.id } })).toBe(1);
  });

  it('voids applications if a funding cheque bounces and permits refunds only after clearing', async () => {
    const advance = await runFinancialTransaction(tx => recordCustomerAdvance(tx, { branchId: f.branch.id, userId: f.employee.id,
      customerId, amount: '30', currency: 'USD', businessDate: today(), paymentMethod: 'CHECK', requestId: randomUUID(),
      cheque: { number: randomUUID(), bankName: 'Synthetic advance bank', partyName: 'Synthetic drawer', issueDate: today(), dueDate: today() } }));
    const target = await debt('30');
    await expect(runFinancialTransaction(tx => refundCustomerAdvance(tx, { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.admin.id,
      amount: '1', boxId: f.cashUsd.id, businessDate: today(), reason: 'Uncleared cheque refund', requestId: randomUUID() }))).rejects.toThrow(/clear/i);
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.employee.id,
      debtId: target.id, amount: '30', requestId: randomUUID() }));
    expect((await f.db.debt.findUniqueOrThrow({ where: { id: target.id } })).status).toBe('PAID');
    const cheque = await f.db.cheque.findUniqueOrThrow({ where: { paymentId: advance.paymentId! } });
    await runFinancialTransaction(tx => decideIncomingCheque(tx, { branchId: f.branch.id, userId: f.admin.id, chequeId: cheque.id,
      action: 'BOUNCE', businessDate: today(), reason: 'Funding cheque dishonoured' }));
    expect((await f.db.debt.findUniqueOrThrow({ where: { id: target.id } })).status).toBe('UNPAID');
    expect((await held()).held.USD).toBe('0.00');
    expect(await f.db.customerAdvanceApplication.count({ where: { advanceId: advance.id, voidedAt: { not: null } } })).toBe(1);
  });

  it('applies to an installment and a linked sale balance without changing money or accepting a cancellation bypass', async () => {
    const advance = await receive('30');
    const plan = await InstallmentPlansService.createPlan(customerId, { totalAmount: '30', currency: 'USD', description: 'Advance target plan',
      startDate: today(), installmentCount: 2, frequency: 'MONTHLY' }, { userId: f.admin.id, role: 'ADMIN' });
    const first = await f.db.installment.findFirstOrThrow({ where: { installmentPlanId: plan.id }, orderBy: { installmentNumber: 'asc' } });
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.accountant.id,
      installmentId: first.id, amount: '15', requestId: randomUUID() }));
    expect((await f.db.installment.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('PAID');
    await expect(InstallmentPlansService.cancelPlan(plan.id, { reason: 'Cannot cancel an advance-settled plan' },
      { userId: f.admin.id, role: 'ADMIN' })).rejects.toThrow(/advance/i);
    const sale = await f.db.salesOrder.create({ data: { branchId: f.branch.id, customerId, orderNumber: randomUUID(), salesChannel: 'SHOP_DIRECT',
      orderDate: new Date(`${today()}T00:00:00Z`), itemsSubtotal: '30', totalAmount: '30', paidAmount: '0', remainingAmount: '30',
      baseSubtotal: '30', baseTotalAmount: '30', basePaidAmount: '0', baseRemainingAmount: '30', installmentPlanId: plan.id,
      fulfillmentStatus: 'CONFIRMED', createdById: f.admin.id } });
    const input = { advanceId: advance.id, customerId, branchId: f.branch.id, userId: f.employee.id, salesOrderId: sale.id, amount: '15', requestId: randomUUID() };
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, input));
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, input));
    expect((await f.db.installmentPlan.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('COMPLETED');
    expect((await held()).held.USD).toBe('0.00');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
  });

  it('converts a USD advance at the application day rate and saves the LBP obligation FX difference', async () => {
    await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '100000', effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    const advance = await receive('100');
    const target = await f.db.debt.create({ data: { branchId: f.branch.id, customerId, description: 'Old-rate LBP debt', currency: 'LBP', exchangeRate: '90000',
      originalAmount: '9000000', baseOriginalAmount: '100', dueDate: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    const applications = await runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: advance.id, customerId, branchId: f.branch.id,
      userId: f.employee.id, debtId: target.id, amount: '9000000', requestId: randomUUID() }));
    expect([applications[0].advanceAmount.toFixed(2), applications[0].baseUsd.toFixed(2), applications[0].fxDifferenceUsd?.toFixed(2)])
      .toEqual(['90.00', '90.00', '-10.00']);
    expect((await held()).held.USD).toBe('10.00');
    const summary = await CustomerFinancialSummaryService.getCustomerFinancialSummary(customerId,
      { includeCancelled: false, includePayments: false, paymentLimit: 10, debtLimit: 10, planLimit: 10 });
    expect(summary.summary.totalOutstanding).toBe('0.00');
  });

  it('refuses backdated staff advances and applying to another customer or a revoked branch', async () => {
    await expect(runFinancialTransaction(tx => recordCustomerAdvance(tx, { branchId: f.branch.id, userId: f.employee.id,
      customerId, amount: '30', currency: 'USD', businessDate: '2020-01-01', paymentMethod: 'CASH', requestId: randomUUID() }))).rejects.toThrow(/today/i);
    const advance = await receive('30');
    const other = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Other advance customer', phone: randomUUID(), createdBy: f.admin.id } });
    const target = await DebtsService.createDebt(other.id, { amount: '30', description: 'Other customer obligation', dueDate: today() }, { userId: f.admin.id, role: 'ADMIN' });
    await expect(runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: advance.id, customerId, branchId: f.branch.id,
      userId: f.employee.id, debtId: target.id, amount: '30', requestId: randomUUID() }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await f.db.userBranchAccess.delete({ where: { userId_branchId: { userId: f.employee.id, branchId: f.branch.id } } });
    await expect(runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: advance.id, customerId, branchId: f.branch.id,
      userId: f.employee.id, debtId: target.id, amount: '30', requestId: randomUUID() }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
