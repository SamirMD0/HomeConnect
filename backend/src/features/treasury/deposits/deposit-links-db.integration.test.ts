import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { InstallmentPlansService } from '../../financial/installment-plans/installment-plans.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { applyCustomerAdvance } from '../customer-advances';
import { applyReservedDeposits, releaseDeposits, putDepositOnOrder } from './deposit-links';

describe.runIf(treasuryDbEnabled)('deposits on undelivered invoices', () => {
  let f: DepositFixture;
  beforeEach(async () => { f = await depositFixture(); }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const release = (target: { advanceId: string } | { salesOrderId: string }, userId = f.admin.id) =>
    runFinancialTransaction(tx => releaseDeposits(tx, { ...target, userId, reason: 'Synthetic release' }));
  const use = (advanceId: string, salesOrderId: string, requestId: string = randomUUID()) =>
    runFinancialTransaction(tx => putDepositOnOrder(tx, { advanceId, salesOrderId, userId: f.employee.id, requestId }));
  const reservedOrder = async (id: string) => (await f.db.customerAdvance.findUniqueOrThrow({ where: { id } })).salesOrderId;

  it('takes a $200 deposit off a confirmed $500 invoice at once', async () => {
    const sale = await f.order('CONFIRMED', '500');
    await f.receive('200', { salesOrderId: sale.id });
    expect(await f.owed(sale)).toBe('300.00');
    expect(await f.heldUnused()).toBe('0.00');
    expect(await f.receiptVouchers()).toBe(1);
  });

  it('records a repeated save once', async () => {
    const sale = await f.order('CONFIRMED', '500'), requestId = randomUUID();
    const first = await f.receive('200', { salesOrderId: sale.id, requestId });
    expect((await f.receive('200', { salesOrderId: sale.id, requestId })).id).toBe(first.id);
    expect(await f.owed(sale)).toBe('300.00');
    expect(await f.receiptVouchers()).toBe(1);
    await expect(f.receive('200', { requestId })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('only reserves a deposit on a draft', async () => {
    const sale = await f.order('DRAFT', '500');
    const deposit = await f.receive('200', { salesOrderId: sale.id });
    expect(deposit.salesOrderId).toBe(sale.id);
    expect(await f.uses(deposit.id)).toBe(0);
    expect(await f.heldUnused()).toBe('200.00');
  });

  it('keeps the extra when the deposit is larger than the balance', async () => {
    const sale = await f.order('CONFIRMED', '150');
    await f.receive('200', { salesOrderId: sale.id });
    expect(await f.owed(sale)).toBe('0.00');
    expect(await f.heldUnused()).toBe('50.00');
  });

  it('adds several deposits on one invoice', async () => {
    const sale = await f.order('CONFIRMED', '500');
    await f.receive('200', { salesOrderId: sale.id });
    await f.receive('100', { salesOrderId: sale.id });
    expect(await f.owed(sale)).toBe('200.00');
  });

  it('releases a deposit and can use it again', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receive('200', { salesOrderId: sale.id });
    expect(await release({ advanceId: deposit.id })).toEqual([{ advanceId: deposit.id, amount: '200.00', currency: 'USD' }]);
    expect(await f.owed(sale)).toBe('500.00');
    expect(await f.heldUnused()).toBe('200.00');
    expect(await reservedOrder(deposit.id)).toBeNull();
    const requestId = randomUUID();
    await use(deposit.id, sale.id, requestId);
    await use(deposit.id, sale.id, requestId);
    expect(await f.owed(sale)).toBe('300.00');
  });

  it('releases a deposit that was used straight on the debt', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receive('200');
    await runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: deposit.id, customerId: f.customerId, branchId: f.branch.id, userId: f.employee.id,
      debtId: sale.debtId!, amount: '200', requestId: randomUUID() }));
    await release({ salesOrderId: sale.id });
    expect(await f.owed(sale)).toBe('500.00');
    expect(await f.heldUnused()).toBe('200.00');
  });

  it('does not release a deposit used on a delivered invoice', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receive('200', { salesOrderId: sale.id });
    await f.deliver(sale);
    expect(await release({ advanceId: deposit.id })).toEqual([]);
    expect(await f.owed(sale)).toBe('300.00');
  });

  it('spreads a deposit over the payment plan of an invoice and releases it', async () => {
    const plan = await InstallmentPlansService.createPlan(f.customerId, { totalAmount: '300', currency: 'USD', description: 'Deposit plan', startDate: f.today,
      installmentCount: 3, frequency: 'MONTHLY' }, { userId: f.admin.id, role: 'ADMIN' });
    const sale = await f.order('CONFIRMED', '300');
    await f.db.salesOrder.update({ where: { id: sale.id }, data: { debtId: null, installmentPlanId: plan.id } });
    const deposit = await f.receive('150', { salesOrderId: sale.id });
    const paid = () => f.db.installment.count({ where: { installmentPlanId: plan.id, status: 'PAID' } });
    expect([await f.uses(deposit.id), await paid(), await f.heldUnused()]).toEqual([2, 1, '0.00']);
    await release({ advanceId: deposit.id });
    expect([await f.uses(deposit.id), await paid(), await f.heldUnused()]).toEqual([0, 0, '150.00']);
  });

  it('uses only the converted balance of an LBP deposit', async () => {
    const sale = await f.order('CONFIRMED', '10');
    await f.receive('1790000', { salesOrderId: sale.id, currency: 'LBP' });
    expect(await f.owed(sale)).toBe('0.00');
    expect(await f.heldUnused('LBP')).toBe('895000');
  });

  it('rounds a converted deposit down, never above what is held', async () => {
    const sale = await f.order('CONFIRMED', '10');
    await f.receive('100000', { salesOrderId: sale.id, currency: 'LBP' });
    expect(await f.owed(sale)).toBe('8.89');
    expect(Number(await f.heldUnused('LBP'))).toBeGreaterThanOrEqual(0);
  });

  it('uses up an LBP deposit whose leftover is worth less than one cent', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receive('10000000', { salesOrderId: sale.id, currency: 'LBP' });
    expect(await f.owed(sale)).toBe('388.27');
    expect(await f.heldUnused('LBP')).toBe('0');
    await release({ advanceId: deposit.id });
    expect([await f.owed(sale), await f.heldUnused('LBP')]).toEqual(['500.00', '10000000']);
  });

  it('refuses to use a deposit reserved for a draft on something else', async () => {
    const draft = await f.order('DRAFT', '500'), other = await f.order('CONFIRMED', '300');
    const deposit = await f.receive('200', { salesOrderId: draft.id });
    await expect(runFinancialTransaction(tx => applyCustomerAdvance(tx, { advanceId: deposit.id, customerId: f.customerId, branchId: f.branch.id, userId: f.employee.id,
      debtId: other.debtId!, amount: '200', requestId: randomUUID() }))).rejects.toThrow(/reserved for/i);
    expect([await f.owed(other), await reservedOrder(deposit.id)]).toEqual(['300.00', draft.id]);
  });

  it('restores the balance when the deposit cheque bounces', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receiveCheque('200', sale.id);
    expect(await f.owed(sale)).toBe('300.00');
    await f.bounce(deposit);
    expect(await f.owed(sale)).toBe('500.00');
    expect(await f.heldUnused()).toBe('0.00');
  });

  it('clears a draft reservation when the deposit cheque bounces', async () => {
    const sale = await f.order('DRAFT', '500');
    const deposit = await f.receiveCheque('200', sale.id);
    await f.bounce(deposit);
    expect(await reservedOrder(deposit.id)).toBeNull();
  });

  it('applies the reserved deposits of an order oldest first, up to its balance', async () => {
    const sale = await f.order('DRAFT', '250');
    const first = await f.receive('200', { salesOrderId: sale.id }), second = await f.receive('100', { salesOrderId: sale.id });
    const debt = await f.order('CONFIRMED', '250');
    await f.db.salesOrder.update({ where: { id: debt.id }, data: { debtId: null } });
    await f.db.salesOrder.update({ where: { id: sale.id }, data: { fulfillmentStatus: 'CONFIRMED', debtId: debt.debtId } });
    const applied = await runFinancialTransaction(tx => applyReservedDeposits(tx, { salesOrderId: sale.id, userId: f.employee.id }));
    expect(applied.toFixed(2)).toBe('250.00');
    const used = async (advanceId: string) => (await f.db.customerAdvanceApplication.findFirstOrThrow({ where: { advanceId } })).amount.toFixed(2);
    expect([await used(first.id), await used(second.id), await f.heldUnused()]).toEqual(['200.00', '50.00', '50.00']);
  });

  it.each(['DELIVERED', 'CANCELLED'] as const)('refuses a %s invoice and records no money', async (status) => {
    const sale = await f.order(status, '500');
    await expect(f.receive('200', { salesOrderId: sale.id })).rejects.toThrow(/undelivered invoice/i);
    expect(await f.receiptVouchers()).toBe(0);
  });

  it('refuses a fully paid invoice and another customer\'s invoice', async () => {
    const paid = await f.order('CONFIRMED', '100');
    await f.receive('100', { salesOrderId: paid.id });
    await expect(f.receive('50', { salesOrderId: paid.id })).rejects.toThrow(/undelivered invoice/i);
    const other = await f.order('CONFIRMED', '500', await f.customer('Other deposit customer'));
    await expect(f.receive('200', { salesOrderId: other.id })).rejects.toThrow(/undelivered invoice/i);
  });

  it('does not move a deposit that is reserved for another draft', async () => {
    const draft = await f.order('DRAFT', '500'), sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receive('200', { salesOrderId: draft.id });
    await expect(use(deposit.id, sale.id)).rejects.toThrow(/reserved/i);
  });

  it('lets only an admin release a deposit', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receive('200', { salesOrderId: sale.id });
    await expect(release({ advanceId: deposit.id }, f.employee.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
