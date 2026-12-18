import { COUNT_DIFFERENCE_REASON } from './treasury-close';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DebtsService } from '../financial/debts/debts.service';
import { PaymentsService } from '../financial/payments/payments.service';
import { TreasuryService } from './treasury.service';

describe.runIf(treasuryDbEnabled)('treasury daily counts and closed dates', () => {
  let f: TreasuryFixture;
  beforeEach(async () => { f = await treasuryFixture(); }, 60000);
  afterEach(async () => { await f.close(); }, 60000);
  const today = () => todayInBusinessTimezone();
  const base = () => ({ branchId: f.branch.id, userId: f.admin.id, businessDate: today() });
  const seed = (date = today(), branch = false, amount = '100') => runFinancialTransaction(tx => TreasuryService.receive(tx, { ...base(), businessDate: date,
    userId: branch ? f.admin.id : f.employee.id, sourceType: 'TEST_FUNDING', sourceId: randomUUID(), amount, currency: 'USD', exchangeRate: '1', method: branch ? 'OTHER' : 'CASH', boxId: branch ? f.cashUsd.id : undefined }));
  const close = (boxId: string, countedBalance: string, reason?: string, date = today(), userId = f.employee.id) =>
    runFinancialTransaction(tx => TreasuryService.closeDay(tx, { ...base(), userId, boxId, businessDate: date, countedBalance, reason }));
  /** A branch cash box needs its first count before any day can be closed. */
  const open = (date = today()) => runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), businessDate: date, boxId: f.cashUsd.id, countedBalance: '0' }));
  const balance = async (id: string) => (await f.db.cashBox.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);

  it('closes an exact custody count without a zero adjustment and replays once', async () => {
    const boxId = (await seed()).toBoxId!;
    const first = await close(boxId, '100');
    expect([first.expectedBalance.toFixed(2), first.countedBalance.toFixed(2), first.difference.toFixed(2)]).toEqual(['100.00', '100.00', '0.00']);
    expect(first.adjustmentVoucherId).toBeNull();
    expect((await close(boxId, '100')).id).toBe(first.id);
    await expect(close(boxId, '99', 'Different count')).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
  });

  it('refuses a stale count preview after new money arrived', async () => {
    const boxId = (await seed()).toBoxId!;
    const version = (await f.db.cashBox.findUniqueOrThrow({ where: { id: boxId } })).version;
    await seed(today(), false, '20');
    await expect(runFinancialTransaction(tx => TreasuryService.closeDay(tx, { ...base(), userId: f.employee.id, boxId, countedBalance: '100', expectedVersion: version }))).rejects.toMatchObject({ code: 'TREASURY_COUNT_CHANGED' });
    expect(await balance(boxId)).toBe('120.00');
    expect(await f.db.treasuryDailyClose.count({ where: { boxId } })).toBe(0);
  });

  it.each([['90', '-10.00'], ['110', '10.00']])('closes counted=%s with an adjustment and only a shortage when below expected', async (counted, difference) => {
    const boxId = (await seed()).toBoxId!;
    // 2.10.2: closing never asks for a reason; a difference without one gets a fixed reason.
    const saved = await close(boxId, counted);
    expect(saved.reason).toBe(COUNT_DIFFERENCE_REASON);
    // The same count again is the same close.
    expect((await close(boxId, counted)).id).toBe(saved.id);
    expect(saved.difference.toFixed(2)).toBe(difference);
    expect(await balance(boxId)).toBe(`${counted}.00`);
    const voucher = await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: saved.adjustmentVoucherId! } });
    expect(voucher.type).toBe('ADJUSTMENT');
    const shortages = await f.db.staffShortage.findMany({ where: { branchId: f.branch.id } });
    if (counted === '90') {
      expect(shortages).toHaveLength(1); expect(shortages[0].userId).toBe(f.employee.id); expect(shortages[0].amount.toFixed(2)).toBe('10.00');
    } else expect(shortages).toHaveLength(0);
  });

  it('assigns a branch shortage to the current keeper who counts it', async () => {
    await open(); await seed(today(), true);
    await f.db.cashBoxKeeper.create({ data: { boxId: f.cashUsd.id, userId: f.accountant.id, grantedById: f.admin.id } });
    await close(f.cashUsd.id, '90', 'Synthetic branch shortage', today(), f.accountant.id);
    const shortage = await f.db.staffShortage.findFirstOrThrow({ where: { branchId: f.branch.id } });
    expect(shortage.userId).toBe(f.accountant.id);
  });

  it('prevents guessing another custody or an unkept branch box and rechecks branch access', async () => {
    const boxId = (await seed()).toBoxId!;
    await expect(close(boxId, '100', undefined, today(), f.accountant.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(close(f.cashUsd.id, '0', undefined, today(), f.employee.id)).rejects.toMatchObject({ statusCode: 404 });
    await f.db.userBranchAccess.delete({ where: { userId_branchId: { userId: f.employee.id, branchId: f.branch.id } } });
    await expect(close(boxId, '100')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('counts the earlier date independently of later entries and preserves those later movements', async () => {
    await open('2026-01-01'); await seed('2026-01-01', true);
    await seed('2026-01-02', true, '40');
    const saved = await close(f.cashUsd.id, '90', 'Earlier synthetic count', '2026-01-01', f.admin.id);
    expect([saved.openingBalance.toFixed(2), saved.expectedBalance.toFixed(2), saved.difference.toFixed(2)]).toEqual(['0.00', '100.00', '-10.00']);
    expect(await balance(f.cashUsd.id)).toBe('130.00');
    const next = await close(f.cashUsd.id, '130', undefined, '2026-01-02', f.admin.id);
    expect([next.openingBalance.toFixed(2), next.expectedBalance.toFixed(2), next.difference.toFixed(2)]).toEqual(['90.00', '130.00', '0.00']);
    expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: saved.adjustmentVoucherId! } })).businessDate.toISOString().slice(0, 10)).toBe('2026-01-01');
  });

  it('locks incoming and outgoing receipts, payouts, transfers and adjustments on closed dates', async () => {
    await open('2026-01-01'); await seed('2026-01-01', true);
    await close(f.cashUsd.id, '100', undefined, '2026-01-01', f.admin.id);
    const command = { ...base(), businessDate: '2026-01-01', sourceType: 'TEST_CLOSED', sourceId: randomUUID(), amount: '1', currency: 'USD' as const, exchangeRate: '1' };
    const attempts = [
      (tx: Parameters<typeof TreasuryService.receive>[0]) => TreasuryService.receive(tx, { ...command, method: 'OTHER', boxId: f.cashUsd.id }),
      (tx: Parameters<typeof TreasuryService.pay>[0]) => TreasuryService.pay(tx, { ...command, method: 'CASH_USD', boxId: f.cashUsd.id }),
      (tx: Parameters<typeof TreasuryService.transfer>[0]) => TreasuryService.transfer(tx, { ...command, fromBoxId: f.cashUsd.id, toBoxId: f.bankUsd.id, requestId: randomUUID() }),
      (tx: Parameters<typeof TreasuryService.transfer>[0]) => TreasuryService.transfer(tx, { ...command, fromBoxId: f.bankUsd.id, toBoxId: f.cashUsd.id, requestId: randomUUID() }),
      (tx: Parameters<typeof TreasuryService.adjustBox>[0]) => TreasuryService.adjustBox(tx, { ...command, boxId: f.cashUsd.id, reason: 'Synthetic late entry', requestId: randomUUID() }),
    ];
    for (const attempt of attempts) await expect(runFinancialTransaction(attempt)).rejects.toMatchObject({ code: 'TREASURY_DATE_CLOSED' });
    expect(await balance(f.cashUsd.id)).toBe('100.00');
  });

  it('makes two different daily counts compete for one close and one adjustment', async () => {
    const boxId = (await seed()).toBoxId!;
    const results = await Promise.allSettled(['90', '95'].map(counted => close(boxId, counted, 'Synthetic concurrent count')));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await f.db.treasuryDailyClose.count({ where: { boxId } })).toBe(1);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'ADJUSTMENT' } })).toBe(1);
    expect(await f.db.staffShortage.count({ where: { branchId: f.branch.id } })).toBe(1);
  });

  it('confirms a pending handover on today after its requested day was closed', async () => {
    const boxId = (await seed('2026-01-01')).toBoxId!;
    const pending = await runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...base(), userId: f.employee.id, businessDate: '2026-01-01', fromBoxId: boxId, toBoxId: f.cashUsd.id, amount: '100', requestId: randomUUID() }));
    await close(boxId, '100', undefined, '2026-01-01');
    const posted = await runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, { ...base(), voucherId: pending.id, decision: 'CONFIRM' }));
    expect(posted.businessDate.toISOString().slice(0, 10)).toBe(today());
    expect(await balance(boxId)).toBe('0.00');
    expect(await balance(f.cashUsd.id)).toBe('100.00');
  });

  it('refuses a count that would consume pending handover cash and rejects future closes', async () => {
    const boxId = (await seed()).toBoxId!;
    await runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...base(), userId: f.employee.id, fromBoxId: boxId, toBoxId: f.cashUsd.id, amount: '100', requestId: randomUUID() }));
    await expect(close(boxId, '90', 'Synthetic shortage')).rejects.toThrow(/reserved/i);
    await expect(close(boxId, '100', undefined, '2099-01-01')).rejects.toThrow(/future/i);
    expect(await f.db.treasuryDailyClose.count({ where: { boxId } })).toBe(0);
  });

  it('posts later payment corrections on today rather than rewriting a closed day', async () => {
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic closed correction', phone: randomUUID(), createdBy: f.admin.id } });
    const actor = { userId: f.admin.id, role: 'ADMIN' };
    const debt = await DebtsService.createDebt(customer.id, { amount: '1000', description: 'Synthetic obligation', dueDate: '2099-01-01' }, actor);
    await DebtsService.recordDebtPayment(debt.id, { amount: '100', paymentDate: '2026-01-01', paymentMethod: 'CASH', idempotencyKey: randomUUID() }, actor, f.scope);
    const payment = await f.db.payment.findFirstOrThrow({ where: { branchId: f.branch.id } });
    const original = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: payment.id } });
    await close(original.toBoxId!, '100', undefined, '2026-01-01', f.admin.id);
    await PaymentsService.correctPayment(payment.id, { paymentDate: '2026-01-01', paymentMethod: 'CASH', reason: 'Synthetic closed-date correction', sourceScreen: 'API' }, actor, f.scope);
    const current = await f.db.treasuryVoucher.findMany({ where: { sourceId: payment.id, status: 'POSTED' } });
    expect(current).toHaveLength(2);
    expect(current.every(voucher => voucher.businessDate.toISOString().slice(0, 10) === today())).toBe(true);
    expect(await balance(original.toBoxId!)).toBe('100.00');
  });
});
