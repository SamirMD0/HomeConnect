import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { TreasuryService } from '../treasury.service';
import { putDepositOnOrder } from './deposit-links';
import { cancelDeposit } from './deposit-refund';

describe.runIf(treasuryDbEnabled)('cancel and refund a deposit', () => {
  let f: DepositFixture;
  beforeEach(async () => {
    f = await depositFixture();
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, countedBalance: '500', businessDate: f.today }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const cancel = (advanceId: string, extra: { requestId?: string; userId?: string; boxId?: string; refund?: string } = {}) => runFinancialTransaction(tx => cancelDeposit(tx, {
    advanceId, branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, requestId: randomUUID(), ...extra }));
  const box = async () => (await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2);
  const refunds = (advanceId: string) => f.db.customerAdvanceRefund.findMany({ where: { advanceId } });

  it('returns $200 from the box and the customer owes $500 again', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const deposit = await f.receive('200', { salesOrderId: sale.id });
    expect(await cancel(deposit.id)).toEqual({ advanceId: deposit.id, refunded: '200.00', currency: 'USD' });
    expect(await box()).toBe('300.00');
    expect(await f.owed(sale)).toBe('500.00');
    expect(await f.heldUnused()).toBe('0.00');
    expect((await refunds(deposit.id)).map(row => [row.amount.toFixed(2), row.reason])).toEqual([['200.00', 'Deposit cancelled by admin']]);
  });

  it('pays once when the same request is sent twice', async () => {
    const deposit = await f.receive('200'), requestId = randomUUID();
    const first = await cancel(deposit.id, { requestId });
    expect(await cancel(deposit.id, { requestId })).toEqual(first);
    expect(await box()).toBe('300.00');
    expect(await refunds(deposit.id)).toHaveLength(1);
    await expect(cancel(deposit.id)).rejects.toMatchObject({ code: 'DEPOSIT_REFUNDED' });
    await expect(cancel((await f.receive('10')).id, { requestId })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('refuses to pay an amount other than the one shown, and moves nothing', async () => {
    const small = await f.order('CONFIRMED', '80'), open = await f.order('CONFIRMED', '50');
    const deposit = await f.receive('200', { salesOrderId: small.id });
    await f.deliver(small);
    await runFinancialTransaction(tx => putDepositOnOrder(tx, { advanceId: deposit.id, salesOrderId: open.id, userId: f.admin.id, requestId: randomUUID() }));
    await expect(cancel(deposit.id, { refund: '200.00' })).rejects.toMatchObject({ code: 'DEPOSIT_CHANGED', message: expect.stringContaining('$120.00') });
    expect([await box(), await f.owed(open), (await refunds(deposit.id)).length]).toEqual(['500.00', '0.00', 0]);
    const requestId = randomUUID(), first = await cancel(deposit.id, { refund: '120.00', requestId });
    expect(first.refunded).toBe('120.00');
    expect(await cancel(deposit.id, { refund: '120.00', requestId })).toEqual(first);
    expect(await box()).toBe('380.00');
  });

  it('pays once when two different requests race', async () => {
    const deposit = await f.receive('200');
    const results = await Promise.allSettled([cancel(deposit.id), cancel(deposit.id)]);
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
    expect(await box()).toBe('300.00');
  });

  it('refuses a deposit used on a delivered invoice', async () => {
    const sale = await f.order('CONFIRMED', '200');
    const deposit = await f.receive('200', { salesOrderId: sale.id });
    await f.deliver(sale);
    await expect(cancel(deposit.id)).rejects.toMatchObject({ code: 'DEPOSIT_USED' });
    expect(await box()).toBe('500.00');
  });

  it('refunds only what a delivered invoice did not use', async () => {
    const sale = await f.order('CONFIRMED', '50');
    const deposit = await f.receive('80', { salesOrderId: sale.id });
    await f.deliver(sale);
    expect((await cancel(deposit.id)).refunded).toBe('30.00');
    expect(await f.owed(sale)).toBe('0.00');
  });

  it('keeps the deposit on its invoice when the box is short', async () => {
    const sale = await f.order('CONFIRMED', '900');
    const deposit = await f.receive('600', { salesOrderId: sale.id });
    await expect(cancel(deposit.id)).rejects.toThrow('This box does not hold enough money for the refund. Choose another box.');
    expect(await f.owed(sale)).toBe('300.00');
    expect(await box()).toBe('500.00');
  });

  it('refuses an uncleared cheque and a non-admin', async () => {
    const cheque = await f.receiveCheque('50'), cash = await f.receive('50');
    await expect(cancel(cheque.id)).rejects.toThrow(/clear/i);
    await expect(cancel(cash.id, { userId: f.accountant.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await box()).toBe('500.00');
  });

  it('refuses a deposit of another branch', async () => {
    const deposit = await f.receive('50');
    await expect(runFinancialTransaction(tx => cancelDeposit(tx, { advanceId: deposit.id, branchId: f.foreignBranch.id, userId: f.admin.id, boxId: f.cashUsd.id,
      requestId: randomUUID() }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
