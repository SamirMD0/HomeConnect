import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { DebtsService } from '../../financial/debts/debts.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { depositsToRelease } from '../../treasury/deposits/deposit-links';
import { SalesOrdersService } from './sales-orders.service';

describe.runIf(treasuryDbEnabled)('deposits when an invoice is confirmed or cancelled', () => {
  let f: DepositFixture;
  beforeEach(async () => { f = await depositFixture(); }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const admin = () => ({ userId: f.admin.id, role: 'ADMIN' });
  const context = () => ({ branchScope: f.scope });
  const cancel = (id: string) => SalesOrdersService.cancel(id, { linkedFinancialAction: 'CANCEL_WITH_ORDER' }, admin(), context());
  const deposit = (id: string) => f.db.customerAdvance.findUniqueOrThrow({ where: { id } });
  const orderRow = (id: string) => f.db.salesOrder.findUniqueOrThrow({ where: { id }, include: { debt: true, installmentPlan: true } });

  it('takes a reserved deposit off when the draft is confirmed', async () => {
    const sale = await f.order('DRAFT', '500');
    await f.receive('200', { salesOrderId: sale.id });
    await SalesOrdersService.createDebt(sale.id, { dueDate: f.today }, admin(), context());
    expect(await f.owed(sale)).toBe('500.00');
    await SalesOrdersService.changeStatus(sale.id, { status: 'CONFIRMED' }, admin(), context());
    expect(await f.owed(sale)).toBe('300.00');
    expect(await f.heldUnused()).toBe('0.00');
  });

  it('keeps the customer of a draft while a deposit is reserved for it', async () => {
    const sale = await f.order('DRAFT', '500'), other = await f.customer('Synthetic other customer');
    await f.receive('200', { salesOrderId: sale.id });
    await expect(SalesOrdersService.update(sale.id, { customerId: other }, admin(), context(), f.scope)).rejects.toThrow(/deposit is reserved/i);
    expect((await orderRow(sale.id)).customerId).toBe(f.customerId);
  });

  it('shows the deposit and what is left on a confirmed invoice', async () => {
    const sale = await f.order('DRAFT', '500');
    await f.receive('200', { salesOrderId: sale.id });
    await SalesOrdersService.createDebt(sale.id, { dueDate: f.today }, admin(), context());
    expect(await SalesOrdersService.get(sale.id)).toMatchObject({ depositsApplied: '0.00', balanceAfterDeposits: '500.00' });
    const confirmed = await SalesOrdersService.changeStatus(sale.id, { status: 'CONFIRMED' }, admin(), context());
    expect(confirmed).toMatchObject({ depositsApplied: '200.00', balanceAfterDeposits: '300.00', remainingAmount: '500.00', debt: { status: 'PARTIALLY_PAID' } });
    await cancel(sale.id);
    expect(await SalesOrdersService.get(sale.id)).toMatchObject({ depositsApplied: '0.00' });
  });

  it('returns the deposit to the customer when the invoice is cancelled', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const held = await f.receive('200', { salesOrderId: sale.id }), vouchers = await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } });
    await cancel(sale.id);
    const row = await orderRow(sale.id);
    expect([row.fulfillmentStatus, row.debt?.status]).toEqual(['CANCELLED', 'CANCELLED']);
    expect(await f.heldUnused()).toBe('200.00');
    expect((await deposit(held.id)).salesOrderId).toBeNull();
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(vouchers);
    expect((await f.db.customerAdvanceApplication.findFirstOrThrow({ where: { advanceId: held.id } })).voidReason).toBe(`Cancelled with sales order ${sale.orderNumber}`);
    const audit = await f.db.salesAudit.findFirstOrThrow({ where: { salesOrderId: sale.id, action: 'CANCEL' } });
    expect(audit.afterValues).toMatchObject({ releasedDeposits: [{ advanceId: held.id, amount: '200.00', currency: 'USD' }] });
  });

  it('releases a deposit reserved on a cancelled draft', async () => {
    const sale = await f.order('DRAFT', '500');
    const held = await f.receive('200', { salesOrderId: sale.id });
    await cancel(sale.id);
    expect(await f.heldUnused()).toBe('200.00');
    expect((await deposit(held.id)).salesOrderId).toBeNull();
  });

  it('previews the deposit it will release', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const held = await f.receive('200', { salesOrderId: sale.id });
    expect(await SalesOrdersService.cancelPreview(sale.id)).toMatchObject({ canCancel: true, blockers: [],
      depositsToRelease: [{ advanceId: held.id, amount: '200.00', currency: 'USD' }], linkedFinancial: { moneyReceived: false } });
    expect(await f.owed(sale)).toBe('300.00');
  });

  it('stays blocked by a normal payment and keeps the deposit', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const held = await f.receive('200', { salesOrderId: sale.id });
    await DebtsService.recordDebtPayment(sale.debtId!, { amount: '50', paymentDate: f.today }, admin(), f.scope);
    await expect(cancel(sale.id)).rejects.toMatchObject({ statusCode: 409, details: { code: 'CANCEL_BLOCKED' } });
    expect(await f.owed(sale)).toBe('250.00');
    expect(await f.uses(held.id)).toBe(1);
  });

  it('releases a deposit used across a payment plan', async () => {
    const sale = await f.order('DRAFT', '300');
    await SalesOrdersService.createInstallmentPlan(sale.id, { startDate: f.today, installmentCount: 3, frequency: 'MONTHLY' }, admin(), context());
    await SalesOrdersService.changeStatus(sale.id, { status: 'CONFIRMED' }, admin(), context());
    const held = await f.receive('200', { salesOrderId: sale.id });
    expect(await f.uses(held.id)).toBe(2);
    await cancel(sale.id);
    expect((await orderRow(sale.id)).installmentPlan?.status).toBe('CANCELLED');
    expect(await f.heldUnused()).toBe('200.00');
  });

  it('shows a deposit as held again when a delivery is reversed', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const held = await f.receive('200', { salesOrderId: sale.id });
    const open = () => runFinancialTransaction(tx => depositsToRelease(tx, { advanceId: held.id }));
    await SalesOrdersService.changeStatus(sale.id, { status: 'DELIVERED', reason: 'Handed over' }, admin(), context());
    expect(await open()).toEqual([]);
    await SalesOrdersService.restore(sale.id, { status: 'CONFIRMED', reason: 'Delivery reversed' }, admin(), context());
    expect(await open()).toEqual([{ advanceId: held.id, amount: '200.00', currency: 'USD' }]);
  });

  it('does not take the deposit back when a cancelled invoice is restored', async () => {
    const sale = await f.order('CONFIRMED', '500');
    await f.receive('200', { salesOrderId: sale.id });
    await cancel(sale.id);
    await SalesOrdersService.restore(sale.id, { status: 'DRAFT', reason: 'Restore the order' }, admin(), context());
    await SalesOrdersService.createDebt(sale.id, { dueDate: f.today }, admin(), context());
    await SalesOrdersService.changeStatus(sale.id, { status: 'CONFIRMED' }, admin(), context());
    expect([await f.owed(sale), await f.heldUnused()]).toEqual(['500.00', '200.00']);
  });

  it('checks the credit limit after the deposit', async () => {
    await f.db.customer.update({ where: { id: f.customerId }, data: { creditLimit: '300' } });
    const small = await f.order('DRAFT', '500');
    await f.receive('100', { salesOrderId: small.id });
    await expect(SalesOrdersService.createDebt(small.id, { dueDate: f.today }, admin(), context())).rejects.toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });
    await f.receive('100', { salesOrderId: small.id });
    await SalesOrdersService.createDebt(small.id, { dueDate: f.today }, admin(), context());
    expect(await f.owed(small)).toBe('500.00');
  });
});
