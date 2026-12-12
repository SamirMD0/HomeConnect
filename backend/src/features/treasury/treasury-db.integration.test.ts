import { randomUUID } from 'node:crypto';
import { Currency, PaymentMethod } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';

describe.runIf(treasuryDbEnabled)('treasury posting in real Serializable transactions', () => {
  let f: TreasuryFixture;
  beforeEach(async () => { f = await treasuryFixture(); }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);
  const command = () => ({ userId: f.employee.id, branchId: f.branch.id, amount: '100', currency: Currency.USD,
    exchangeRate: '1', businessDate: todayInBusinessTimezone(), method: PaymentMethod.CASH,
    sourceType: 'TEST_RECEIPT', sourceId: randomUUID() });

  it('puts a cash receipt in the receiving user custody and reconciles entries to balance', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    const voucher = await runFinancialTransaction(tx => TreasuryService.receive(tx, command()));
    expect(voucher.number).toBe(`RV-${todayInBusinessTimezone().slice(0, 4)}-000001`);
    const box = await f.db.cashBox.findUniqueOrThrow({ where: { id: voucher.toBoxId! } });
    expect([box.kind, box.ownerUserId, box.currency, box.balance.toFixed(2)]).toEqual(['CUSTODY', f.employee.id, 'USD', '100.00']);
    const entries = await f.db.treasuryEntry.findMany({ where: { voucherId: voucher.id } });
    expect(entries.map(entry => entry.amount.toFixed(2))).toEqual(['100.00']);
  });

  it('replays one source event once and refuses a conflicting amount without another voucher', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    const input = command();
    const first = await runFinancialTransaction(tx => TreasuryService.receive(tx, input));
    const replay = await runFinancialTransaction(tx => TreasuryService.receive(tx, input));
    expect(replay.id).toBe(first.id);
    await expect(runFinancialTransaction(tx => TreasuryService.receive(tx, { ...input, amount: '101' }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: first.toBoxId! } })).balance.toFixed(2)).toBe('100.00');
  });

  it('rolls back entries, balances and voucher numbers with the parent document', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    await expect(runFinancialTransaction(async tx => { await TreasuryService.receive(tx, command()); throw new Error('business document failed'); })).rejects.toThrow('business document failed');
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(0);
    expect(await f.db.treasuryEntry.count({ where: { branchId: f.branch.id } })).toBe(0);
    const next = await runFinancialTransaction(tx => TreasuryService.receive(tx, command()));
    expect(next.number).toBe(`RV-${todayInBusinessTimezone().slice(0, 4)}-000001`);
  });

  it('refuses a changed or invalid USD snapshot even when the source already exists', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    const input = command();
    await runFinancialTransaction(tx => TreasuryService.receive(tx, input));
    await expect(runFinancialTransaction(tx => TreasuryService.receive(tx, { ...input, exchangeRate: '1.0000001' }))).rejects.toThrow(/six decimal/i);
    await expect(runFinancialTransaction(tx => TreasuryService.receive(tx, { ...input, baseUsd: '99' }))).rejects.toThrow(/USD/i);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(1);
  });

  it('uses LBP custody for cash and a bank for cards, refusing a missing currency bank', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    const lbp = await runFinancialTransaction(tx => TreasuryService.receive(tx, { ...command(), amount: '45000', currency: Currency.LBP, exchangeRate: '90000' }));
    const box = await f.db.cashBox.findUniqueOrThrow({ where: { id: lbp.toBoxId! } });
    expect([box.kind, box.currency, box.balance.toFixed(0), lbp.baseUsd.toFixed(2)]).toEqual(['CUSTODY', 'LBP', '45000', '0.50']);
    const card = await runFinancialTransaction(tx => TreasuryService.receive(tx, { ...command(), method: PaymentMethod.CARD }));
    expect(card.toBoxId).toBe(f.bankUsd.id);
    await expect(runFinancialTransaction(tx => TreasuryService.receive(tx, { ...command(), currency: Currency.LBP, exchangeRate: '90000', method: PaymentMethod.CARD }))).rejects.toThrow(/bank box/i);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(2);
  });

  it('posts two simultaneous receipts by the same person without losing cash or a number', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    const vouchers = await Promise.all([command(), command()].map(input => runFinancialTransaction(tx => TreasuryService.receive(tx, input))));
    expect(vouchers.map(row => row.number).sort()).toEqual([`RV-${todayInBusinessTimezone().slice(0, 4)}-000001`, `RV-${todayInBusinessTimezone().slice(0, 4)}-000002`]);
    const box = await f.db.cashBox.findUniqueOrThrow({ where: { id: vouchers[0].toBoxId! } });
    expect(box.balance.toFixed(2)).toBe('200.00');
    expect((await f.db.treasuryEntry.aggregate({ where: { boxId: box.id }, _sum: { amount: true } }))._sum.amount!.toFixed(2)).toBe('200.00');
  });

  it('refuses an inaccessible branch and an admin box choice after demotion', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    await expect(runFinancialTransaction(tx => TreasuryService.receive(tx, { ...command(), branchId: f.foreignBranch.id }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'EMPLOYEE' } });
    await f.db.userBranchAccess.create({ data: { userId: f.admin.id, branchId: f.branch.id, grantedById: f.admin.id } });
    await expect(runFinancialTransaction(tx => TreasuryService.receive(tx, { ...command(), userId: f.admin.id, method: PaymentMethod.OTHER, boxId: f.cashUsd.id }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id } })).toBe(0);
  });

  it('blocks spending reserved cash and releases it after rejection', async () => {
    const { TreasuryService } = await import('./treasury.service.js');
    const received = await runFinancialTransaction(tx => TreasuryService.receive(tx, command()));
    const pending = await f.db.treasuryVoucher.create({ data: { branchId: f.branch.id, number: 'TV-2026-000001', year: 2026, sequence: 1, type: 'TRANSFER', status: 'PENDING', businessDate: new Date(`${todayInBusinessTimezone()}T00:00:00Z`), amount: '100', currency: 'USD', exchangeRate: '1', baseUsd: '100', fromBoxId: received.toBoxId, toBoxId: f.cashUsd.id, sourceType: 'TEST_HANDOVER', sourceId: randomUUID(), sourceDirection: 'TRANSFER', sourceFingerprint: '0'.repeat(64), createdById: f.employee.id } });
    const payment = { ...command(), sourceType: 'CUSTOMER_REFUND', method: 'CASH_USD' as const, amount: '1', requireCashOnHand: true };
    await expect(runFinancialTransaction(tx => TreasuryService.pay(tx, payment))).rejects.toThrow(/hold enough cash/i);
    await f.db.treasuryVoucher.update({ where: { id: pending.id }, data: { status: 'REJECTED', rejectedAt: new Date(), rejectedById: f.admin.id, rejectReason: 'Not received' } });
    await runFinancialTransaction(tx => TreasuryService.pay(tx, payment));
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: received.toBoxId! } })).balance.toFixed(2)).toBe('99.00');
  });
});
