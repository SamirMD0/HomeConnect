import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../app';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { closeDaysMatched } from './treasury-close';
import { badges } from './treasury-reads';
import { TreasuryService } from './treasury.service';

vi.unmock('../../lib/user-session-status');

const dayBefore = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);

/** 2.10.2: unclosed past days per box and branch, closed oldest first, with no reason prompt. */
describe.runIf(treasuryDbEnabled)('unclosed past days', () => {
  let f: TreasuryFixture;
  beforeEach(async () => { f = await treasuryFixture(); }, 60000);
  afterEach(async () => { await f.close(); }, 60000);
  const today = () => todayInBusinessTimezone();
  const token = (user: { id: string; role: string }) => jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!);
  /** Money into the branch cash box on a given day (an admin's OTHER receipt into a chosen box). */
  const fund = (date: string, amount: string) => runFinancialTransaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.admin.id,
    businessDate: date, sourceType: 'TEST_FUNDING', sourceId: randomUUID(), amount, currency: 'USD', exchangeRate: '1', method: 'OTHER', boxId: f.cashUsd.id }));
  const pay = (date: string, amount: string, boxId = f.cashUsd.id) => runFinancialTransaction(tx => TreasuryService.pay(tx, { branchId: f.branch.id, userId: f.admin.id,
    businessDate: date, sourceType: 'TEST_PAYOUT', sourceId: randomUUID(), amount, currency: 'USD', exchangeRate: '1', method: 'CASH_USD', boxId }));
  const open = (date: string, countedBalance: string, boxId = f.cashUsd.id) => runFinancialTransaction(tx => TreasuryService.openBox(tx, {
    branchId: f.branch.id, userId: f.admin.id, boxId, businessDate: date, countedBalance, reason: 'Synthetic first count' }));
  const closeAll = (through: string, boxId = f.cashUsd.id) => runFinancialTransaction(tx => closeDaysMatched(tx, { branchId: f.branch.id, userId: f.admin.id, boxId, through }));
  const balance = async (id = f.cashUsd.id) => (await f.db.cashBox.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);
  const all = async () => runFinancialTransaction(tx => badges(tx, f.admin.id, f.scope));
  const close = (date: string, countedBalance: string) => runFinancialTransaction(tx => TreasuryService.closeDay(tx, {
    branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, businessDate: date, countedBalance }));
  const unclosed = async (user = f.admin) => (await runFinancialTransaction(tx => badges(tx, user.id, f.scope))).unclosed;

  it('lists each unclosed day with its box, branch and the cash the box should hold, oldest first', async () => {
    const d3 = dayBefore(today(), 3), d1 = dayBefore(today(), 1);
    await open(d3, '0'); await fund(d3, '100'); await fund(d3, '20'); await fund(d1, '30');
    await fund(today(), '5');
    const rows = (await unclosed()).filter(row => row.boxId === f.cashUsd.id);
    expect(rows).toEqual([
      expect.objectContaining({ businessDate: d3, boxName: 'Cash USD', boxKind: 'BRANCH_CASH', currency: 'USD', branchId: f.branch.id, branchName: f.branch.name,
        openingBalance: '0.00', moneyIn: '120.00', moneyOut: '0.00', expectedBalance: '120.00', movements: 3, closableNow: true }),
      expect.objectContaining({ businessDate: d1, openingBalance: '120.00', moneyIn: '30.00', expectedBalance: '150.00', closableNow: false }),
    ]);
    // Today is not a past day; staff do not get the list.
    expect(rows.some(row => row.businessDate === today())).toBe(false);
    expect(await unclosed(f.employee)).toEqual([]);
  }, 60000);

  it('closes days in order: a later day waits for the earlier one, which no longer disappears unseen', async () => {
    const d3 = dayBefore(today(), 3), d1 = dayBefore(today(), 1);
    await open(d3, '0'); await fund(d3, '100'); await fund(d1, '30');
    await expect(close(d1, '130')).rejects.toMatchObject({ code: 'TREASURY_EARLIER_DAY_OPEN', message: expect.stringContaining(d3) });
    await close(d3, '100');
    expect((await unclosed()).map(row => [row.businessDate, row.closableNow])).toEqual([[d1, true]]);
    // A count below what is expected is recorded without asking for a reason.
    const saved = await close(d1, '125');
    expect(saved.difference.toFixed(2)).toBe('-5.00');
    expect(saved.reason).toMatch(/Count difference/);
    expect(await unclosed()).toEqual([]);
  }, 60000);

  it('an admin closes every unclosed day of a box at once when the cash matched; staff cannot', async () => {
    const d3 = dayBefore(today(), 3), d2 = dayBefore(today(), 2), d1 = dayBefore(today(), 1);
    await open(d3, '0'); await fund(d3, '100'); await fund(d2, '10'); await fund(d1, '30');
    const post = (user: { id: string; role: string }, through: string) => request(app).post(`/api/v1/treasury/boxes/${f.cashUsd.id}/close-days`)
      .set('Authorization', `Bearer ${token(user)}`).set('X-Branch-Scope', f.branch.id).send({ through });
    await f.db.cashBoxKeeper.create({ data: { boxId: f.cashUsd.id, userId: f.employee.id, grantedById: f.admin.id } });
    expect((await post(f.employee, d1)).status).toBe(403);
    const done = await post(f.admin, d2);
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect(done.body.data).toMatchObject({ closed: 2, days: [d3, d2] });
    expect((await unclosed()).map(row => row.businessDate)).toEqual([d1]);
    const closes = await f.db.treasuryDailyClose.findMany({ where: { boxId: f.cashUsd.id }, orderBy: { businessDate: 'asc' } });
    expect(closes.map(row => [row.expectedBalance.toFixed(2), row.countedBalance.toFixed(2), row.difference.toFixed(2)])).toEqual([['100.00', '100.00', '0.00'], ['110.00', '110.00', '0.00']]);
    // Nothing to close is fine; a future day is refused.
    expect((await post(f.admin, d2)).body.data).toMatchObject({ closed: 0 });
    expect((await post(f.admin, '2999-01-01')).status).toBe(400);
  }, 60000);

  it('the first count is the starting line: older days are not listed, do not block and cannot be closed', async () => {
    const d3 = dayBefore(today(), 3), d2 = dayBefore(today(), 2), d1 = dayBefore(today(), 1);
    await pay(d3, '50'); await fund(d1, '10');
    await open(today(), '200');
    expect(await all()).toMatchObject({ unclosed: [], uncounted: [], unclosedDays: 0 });
    for (const [date, counted] of [[d3, '0'], [d3, '-50'], [d2, '0'], [d1, '0']])
      await expect(close(date, counted)).rejects.toMatchObject({ code: 'TREASURY_BEFORE_OPENING', message: expect.stringContaining(today()) });
    expect(await closeAll(d1)).toMatchObject({ closed: 0 });
    expect(await balance()).toBe('200.00');
    expect((await close(today(), '200')).difference.toFixed(2)).toBe('0.00');
    expect(await balance()).toBe('200.00');
  }, 60000);

  it('uses the opening count business date, not the moment it was typed', async () => {
    const d3 = dayBefore(today(), 3), d2 = dayBefore(today(), 2), d1 = dayBefore(today(), 1);
    await fund(d3, '70');
    await open(d2, '100');
    await fund(d1, '5');
    expect((await unclosed()).map(row => [row.businessDate, row.expectedBalance, row.closableNow])).toEqual([[d2, '100.00', true], [d1, '105.00', false]]);
    await expect(close(d3, '70')).rejects.toMatchObject({ code: 'TREASURY_BEFORE_OPENING' });
    expect(await closeAll(d1)).toMatchObject({ closed: 2, days: [d2, d1] });
    expect(await balance()).toBe('105.00');
  }, 60000);

  it('a box never counted lists no days, asks for its first count and refuses every close', async () => {
    const d1 = dayBefore(today(), 1);
    expect((await all()).uncounted).toEqual([]);
    await fund(d1, '30');
    const state = await all();
    expect(state).toMatchObject({ unclosed: [], unclosedDays: 0, total: 0, uncounted: [{ boxId: f.cashUsd.id, boxName: 'Cash USD', branchName: f.branch.name }] });
    for (const date of [d1, today()]) await expect(close(date, '30')).rejects.toMatchObject({ code: 'TREASURY_COUNT_FIRST', message: expect.stringContaining('Count this box first') });
    await expect(closeAll(d1)).rejects.toMatchObject({ code: 'TREASURY_COUNT_FIRST' });
    expect(await runFinancialTransaction(tx => badges(tx, f.employee.id, f.scope))).toMatchObject({ unclosed: [], uncounted: [] });
    expect(await balance()).toBe('30.00');
  }, 60000);

  it('custody is counted from creation; an old one below zero needs its correcting count first', async () => {
    const d2 = dayBefore(today(), 2), d1 = dayBefore(today(), 1);
    const custody = (openedAt: Date | null, owner: string) => f.db.cashBox.create({ data: { branchId: f.branch.id, name: `Custody ${owner}`, kind: 'CUSTODY', currency: 'USD', ownerUserId: owner, openedAt, openedById: openedAt ? f.admin.id : null } });
    const normal = await custody(new Date(), f.employee.id), old = await custody(null, f.accountant.id);
    const move = (boxId: string, date: string, amount: string) => runFinancialTransaction(tx => TreasuryService.receive(tx, { branchId: f.branch.id, userId: f.admin.id,
      businessDate: date, sourceType: 'TEST_FUNDING', sourceId: randomUUID(), amount, currency: 'USD', exchangeRate: '1', method: 'OTHER', boxId }));
    await move(normal.id, d1, '15');
    // An old custody box went below zero before 2.9 refused it: written directly, as no service can do it now.
    const voucher = await move(old.id, d2, '40');
    await f.db.treasuryEntry.updateMany({ where: { voucherId: voucher.id, boxId: old.id }, data: { amount: '-40' } });
    await f.db.cashBox.update({ where: { id: old.id }, data: { balance: '-40' } });
    const before = await all();
    expect(before.unclosed.map(row => [row.boxId, row.businessDate])).toEqual([[normal.id, d1]]);
    expect(before.uncounted.map(row => row.boxId)).toEqual([old.id]);
    const closeOld = (date: string, counted: string) => runFinancialTransaction(tx => TreasuryService.closeDay(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: old.id, businessDate: date, countedBalance: counted }));
    await expect(closeOld(d2, '0')).rejects.toMatchObject({ code: 'TREASURY_COUNT_FIRST' });
    await open(today(), '5', old.id);
    expect((await all()).uncounted).toEqual([]);
    await expect(closeOld(d2, '0')).rejects.toMatchObject({ code: 'TREASURY_BEFORE_OPENING' });
    await closeOld(today(), '5');
    expect(await balance(old.id)).toBe('5.00');
  }, 60000);

  it('a counted box with a day below zero closes it with the next covered day and invents no money', async () => {
    const d4 = dayBefore(today(), 4), d3 = dayBefore(today(), 3), d2 = dayBefore(today(), 2), d1 = dayBefore(today(), 1);
    await open(d4, '20'); await fund(d1, '100');
    await pay(d3, '50'); // Dated before the money that covers it: 20 - 50 = -30 at the end of d3.
    const rows = await unclosed();
    expect(rows.map(row => [row.businessDate, row.expectedBalance, row.closableNow, row.belowZeroDays])).toEqual([[d4, '20.00', true, []], [d1, '70.00', false, [d3]]]);
    expect(rows[1]).toMatchObject({ openingBalance: '20.00', moneyIn: '100.00', moneyOut: '50.00', movements: 2 });
    await close(d4, '20');
    // Neither the day itself nor an empty day still below zero can be closed, whatever is typed.
    for (const [date, counted] of [[d3, '0'], [d3, '-30'], [d2, '0']]) await expect(close(date, counted)).rejects.toMatchObject({ code: 'TREASURY_DAY_BELOW_ZERO' });
    expect(await closeAll(d1)).toMatchObject({ closed: 1, days: [d1] });
    expect(await balance()).toBe('70.00');
    expect(await unclosed()).toEqual([]);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'ADJUSTMENT' } })).toBe(0);
    await expect(close(d3, '0')).rejects.toMatchObject({ code: 'TREASURY_DATE_CLOSED' });
  }, 60000);

  it('a day below zero covered only today does not block closing today; an overdraft bank still lists its days', async () => {
    const d1 = dayBefore(today(), 1);
    await open(dayBefore(today(), 2), '0'); await close(dayBefore(today(), 2), '0');
    await fund(today(), '100'); await pay(d1, '40');
    expect(await unclosed()).toEqual([]);
    await close(today(), '60');
    expect(await balance()).toBe('60.00');
    await f.db.cashBox.update({ where: { id: f.bankUsd.id }, data: { allowNegative: true } });
    await open(d1, '-25', f.bankUsd.id);
    expect((await unclosed()).map(row => [row.boxId, row.expectedBalance])).toEqual([[f.bankUsd.id, '-25.00']]);
    expect(await closeAll(d1, f.bankUsd.id)).toMatchObject({ closed: 1 });
    expect(await balance(f.bankUsd.id)).toBe('-25.00');
  }, 60000);
});
