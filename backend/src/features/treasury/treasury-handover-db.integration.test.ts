import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { TreasuryService } from './treasury.service';
import { reservedCash } from './treasury-posting';

describe.runIf(treasuryDbEnabled)('treasury opening adjustments and confirmed handover', () => {
  let f: TreasuryFixture;
  beforeEach(async () => { f = await treasuryFixture(); }, 60000);
  afterEach(async () => { await f.close(); }, 60000);
  const date = () => todayInBusinessTimezone();
  const base = () => ({ branchId: f.branch.id, userId: f.admin.id, businessDate: date() });
  const balance = async (id: string) => (await f.db.cashBox.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);
  const seed = async (amount = '100', branch = false) => runFinancialTransaction(tx => TreasuryService.receive(tx, { ...base(), userId: branch ? f.admin.id : f.employee.id, amount, currency: 'USD', exchangeRate: '1', method: branch ? 'OTHER' : 'CASH', boxId: branch ? f.cashUsd.id : undefined, sourceType: 'TEST_FUNDING', sourceId: randomUUID() }));
  const transfer = (fromBoxId: string, amount = '100') => ({ ...base(), userId: f.employee.id, fromBoxId, toBoxId: f.cashUsd.id, amount, requestId: randomUUID() });
  const decide = (voucherId: string, decision: 'CONFIRM' | 'REJECT' = 'CONFIRM') => ({ ...base(), voucherId, decision, reason: decision === 'REJECT' ? 'Synthetic rejection' : undefined });

  it('opens once by reconciling expected cash to the count, including zero difference', async () => {
    await seed('100', true);
    const input = { ...base(), boxId: f.cashUsd.id, countedBalance: '90' };
    const first = await runFinancialTransaction(tx => TreasuryService.openBox(tx, input));
    expect([first.type, first.amount.toFixed(2), first.fromBoxId]).toEqual(['OPENING', '10.00', f.cashUsd.id]);
    expect(await balance(f.cashUsd.id)).toBe('90.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).openedAt).toBeTruthy();
    expect((await runFinancialTransaction(tx => TreasuryService.openBox(tx, input))).id).toBe(first.id);
    await expect(runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...input, countedBalance: '91' }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    const zero = await runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), boxId: f.bankUsd.id, countedBalance: '0' }));
    expect(zero.amount.toFixed(2)).toBe('0.00');
    await expect(runFinancialTransaction(tx => TreasuryService.pay(tx, { ...base(), sourceType: 'TEST_PAYOUT', sourceId: randomUUID(), amount: '91', currency: 'USD', exchangeRate: '1', method: 'CASH_USD', boxId: f.cashUsd.id }))).rejects.toThrow(/below zero/i);
  });

  it.each(['employee', 'accountant'] as const)('keeps opening and adjustments admin-only for %s', async role => {
    await expect(runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), userId: f[role].id, boxId: f.cashUsd.id, countedBalance: '10' }))).rejects.toMatchObject({ statusCode: 403 });
    await expect(runFinancialTransaction(tx => TreasuryService.adjustBox(tx, { ...base(), userId: f[role].id, boxId: f.cashUsd.id, amount: '10', reason: 'Synthetic count', requestId: randomUUID() }))).rejects.toMatchObject({ statusCode: 403 });
  });

  it('posts signed, reasoned adjustments once and detects conflicting replay', async () => {
    const input = { ...base(), boxId: f.cashUsd.id, amount: '20', reason: 'Synthetic count adjustment', requestId: randomUUID() };
    await expect(runFinancialTransaction(tx => TreasuryService.adjustBox(tx, { ...input, reason: '' }))).rejects.toThrow(/reason/i);
    const first = await runFinancialTransaction(tx => TreasuryService.adjustBox(tx, input));
    expect((await runFinancialTransaction(tx => TreasuryService.adjustBox(tx, input))).id).toBe(first.id);
    await expect(runFinancialTransaction(tx => TreasuryService.adjustBox(tx, { ...input, amount: '21' }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await runFinancialTransaction(tx => TreasuryService.adjustBox(tx, { ...input, requestId: randomUUID(), amount: '-5' }));
    expect(await balance(f.cashUsd.id)).toBe('15.00');
    await expect(runFinancialTransaction(tx => TreasuryService.adjustBox(tx, { ...input, requestId: randomUUID(), amount: '0' }))).rejects.toThrow(/positive|zero/i);
  });

  it('reconciles an unopened negative box and permits overdraft only on an enabled bank', async () => {
    const payout = { ...base(), sourceType: 'TEST_PAYOUT', sourceId: randomUUID(), amount: '50', currency: 'USD' as const, exchangeRate: '1', method: 'CASH_USD' as const, boxId: f.cashUsd.id };
    await runFinancialTransaction(tx => TreasuryService.pay(tx, payout));
    expect(await balance(f.cashUsd.id)).toBe('-50.00');
    const opening = await runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), boxId: f.cashUsd.id, countedBalance: '20' }));
    expect(opening.amount.toFixed(2)).toBe('70.00');
    expect(await balance(f.cashUsd.id)).toBe('20.00');
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), boxId: f.bankUsd.id, countedBalance: '0' }));
    await expect(runFinancialTransaction(tx => TreasuryService.pay(tx, { ...payout, sourceId: randomUUID(), method: 'BANK_TRANSFER', boxId: f.bankUsd.id }))).rejects.toThrow(/below zero/i);
    await f.db.cashBox.update({ where: { id: f.bankUsd.id }, data: { allowNegative: true } });
    await runFinancialTransaction(tx => TreasuryService.pay(tx, { ...payout, sourceId: randomUUID(), method: 'BANK_TRANSFER', boxId: f.bankUsd.id }));
    expect(await balance(f.bankUsd.id)).toBe('-50.00');
  });

  it('makes two opening counts compete for one opening voucher', async () => {
    const results = await Promise.allSettled(['40', '50'].map(countedBalance => runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), boxId: f.cashUsd.id, countedBalance }))));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'OPENING' } })).toBe(1);
  });

  it('refuses a stale opening preview after a new receipt', async () => {
    const version = (await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).version;
    await seed('100', true);
    await expect(runFinancialTransaction(tx => TreasuryService.openBox(tx, { ...base(), boxId: f.cashUsd.id, countedBalance: '0', expectedVersion: version }))).rejects.toMatchObject({ code: 'TREASURY_COUNT_CHANGED' });
    expect(await balance(f.cashUsd.id)).toBe('100.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).openedAt).toBeNull();
  });

  it('reserves a handover without moving it, then lets a current keeper confirm once', async () => {
    const from = (await seed()).toBoxId!;
    const input = transfer(from);
    const pending = await runFinancialTransaction(tx => TreasuryService.transfer(tx, input));
    expect(pending.status).toBe('PENDING');
    expect((await runFinancialTransaction(tx => TreasuryService.transfer(tx, input))).id).toBe(pending.id);
    expect([await balance(from), await balance(f.cashUsd.id)]).toEqual(['100.00', '0.00']);
    expect((await runFinancialTransaction(tx => reservedCash(tx, from))).toFixed(2)).toBe('100.00');
    await expect(runFinancialTransaction(tx => TreasuryService.pay(tx, { ...base(), userId: f.employee.id, sourceType: 'CUSTOMER_REFUND', sourceId: randomUUID(), amount: '1', currency: 'USD', exchangeRate: '1', method: 'CASH_USD' }))).rejects.toThrow(/enough cash|reserved/i);
    await f.db.cashBoxKeeper.create({ data: { boxId: f.cashUsd.id, userId: f.accountant.id, grantedById: f.admin.id } });
    const command = { ...decide(pending.id), userId: f.accountant.id };
    await Promise.all([1, 2].map(() => runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, command))));
    expect([await balance(from), await balance(f.cashUsd.id)]).toEqual(['0.00', '100.00']);
    expect(await f.db.treasuryEntry.count({ where: { voucherId: pending.id } })).toBe(2);
    expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: pending.id } })).confirmedById).toBe(f.accountant.id);
  });

  it('rejects with a reason, releases the reservation and replays without another movement', async () => {
    const from = (await seed()).toBoxId!;
    const pending = await runFinancialTransaction(tx => TreasuryService.transfer(tx, transfer(from)));
    await expect(runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, { ...decide(pending.id, 'REJECT'), reason: '' }))).rejects.toThrow(/reason/i);
    await runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, decide(pending.id, 'REJECT')));
    await runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, decide(pending.id, 'REJECT')));
    expect((await runFinancialTransaction(tx => reservedCash(tx, from))).toFixed(2)).toBe('0.00');
    expect(await f.db.treasuryEntry.count({ where: { voucherId: pending.id } })).toBe(0);
    await expect(runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, decide(pending.id)))).rejects.toMatchObject({ statusCode: 409 });
    expect([await balance(from), await balance(f.cashUsd.id)]).toEqual(['100.00', '0.00']);
  });

  it('rechecks sender ownership, receiver branch grants and keeper assignment', async () => {
    const from = (await seed()).toBoxId!;
    await expect(runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...transfer(from), userId: f.accountant.id }))).rejects.toMatchObject({ statusCode: 403 });
    const pending = await runFinancialTransaction(tx => TreasuryService.transfer(tx, transfer(from)));
    await expect(runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, { ...decide(pending.id), userId: f.accountant.id }))).rejects.toMatchObject({ statusCode: 403 });
    await f.db.cashBoxKeeper.create({ data: { boxId: f.cashUsd.id, userId: f.accountant.id, grantedById: f.admin.id } });
    await f.db.userBranchAccess.delete({ where: { userId_branchId: { userId: f.accountant.id, branchId: f.branch.id } } });
    await expect(runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, { ...decide(pending.id), userId: f.accountant.id }))).rejects.toMatchObject({ statusCode: 403 });
    expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('PENDING');
  });

  it('removes a demoted admin receiver right immediately', async () => {
    const from = (await seed()).toBoxId!;
    const pending = await runFinancialTransaction(tx => TreasuryService.transfer(tx, transfer(from)));
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'EMPLOYEE' } });
    await f.db.userBranchAccess.create({ data: { userId: f.admin.id, branchId: f.branch.id, grantedById: f.admin.id } });
    await expect(runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, decide(pending.id)))).rejects.toMatchObject({ statusCode: 403 });
    expect((await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('PENDING');
  });

  it('lets only one concurrent reservation consume the same spendable cash', async () => {
    const from = (await seed()).toBoxId!;
    const results = await Promise.allSettled([1, 2].map(() => runFinancialTransaction(tx => TreasuryService.transfer(tx, transfer(from, '80')))));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await runFinancialTransaction(tx => reservedCash(tx, from))).toFixed(2)).toBe('80.00');
    expect(await balance(from)).toBe('100.00');
  });

  it('races a refund against handover without spending reserved cash twice', async () => {
    const from = (await seed()).toBoxId!;
    const results = await Promise.allSettled([
      runFinancialTransaction(tx => TreasuryService.transfer(tx, transfer(from, '80'))),
      runFinancialTransaction(tx => TreasuryService.pay(tx, { ...base(), userId: f.employee.id, sourceType: 'CUSTOMER_REFUND', sourceId: randomUUID(), amount: '50', currency: 'USD', exchangeRate: '1', method: 'CASH_USD' })),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const box = await f.db.cashBox.findUniqueOrThrow({ where: { id: from } });
    expect(box.balance.minus(await runFinancialTransaction(tx => reservedCash(tx, from))).gte(0)).toBe(true);
  });

  it('makes confirm and reject compete for one pending decision', async () => {
    const from = (await seed()).toBoxId!;
    const pending = await runFinancialTransaction(tx => TreasuryService.transfer(tx, transfer(from)));
    const results = await Promise.allSettled(['CONFIRM', 'REJECT'].map(decision => runFinancialTransaction(tx => TreasuryService.decideTransfer(tx, decide(pending.id, decision as 'CONFIRM' | 'REJECT')))));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const final = await f.db.treasuryVoucher.findUniqueOrThrow({ where: { id: pending.id } });
    expect([await balance(from), await balance(f.cashUsd.id)]).toEqual(final.status === 'POSTED' ? ['0.00', '100.00'] : ['100.00', '0.00']);
    expect((await runFinancialTransaction(tx => reservedCash(tx, from))).toFixed(2)).toBe('0.00');
  });

  it('posts admin branch-bank transfers immediately and rolls both boxes back on a closed date', async () => {
    await seed('100', true);
    const input = { ...base(), fromBoxId: f.cashUsd.id, toBoxId: f.bankUsd.id, amount: '40', requestId: randomUUID() };
    await expect(runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...input, userId: f.employee.id }))).rejects.toMatchObject({ statusCode: 403 });
    const posted = await runFinancialTransaction(tx => TreasuryService.transfer(tx, input));
    expect(posted.status).toBe('POSTED');
    expect((await runFinancialTransaction(tx => TreasuryService.transfer(tx, input))).id).toBe(posted.id);
    expect([await balance(f.cashUsd.id), await balance(f.bankUsd.id)]).toEqual(['60.00', '40.00']);
    await expect(runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...input, requestId: randomUUID(), toBoxId: f.cashLbp.id }))).rejects.toThrow(/currency|box/i);
    await f.db.cashBox.update({ where: { id: f.bankUsd.id }, data: { closedThrough: new Date(`${date()}T00:00:00Z`) } });
    await expect(runFinancialTransaction(tx => TreasuryService.transfer(tx, { ...input, requestId: randomUUID() }))).rejects.toMatchObject({ code: 'TREASURY_DATE_CLOSED' });
    expect([await balance(f.cashUsd.id), await balance(f.bankUsd.id)]).toEqual(['60.00', '40.00']);
  });
});
