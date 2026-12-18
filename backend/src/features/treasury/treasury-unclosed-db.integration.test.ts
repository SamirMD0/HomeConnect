import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../app';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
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
  const close = (date: string, countedBalance: string) => runFinancialTransaction(tx => TreasuryService.closeDay(tx, {
    branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, businessDate: date, countedBalance }));
  const unclosed = async (user = f.admin) => (await runFinancialTransaction(tx => badges(tx, user.id, f.scope))).unclosed;

  it('lists each unclosed day with its box, branch and the cash the box should hold, oldest first', async () => {
    const d3 = dayBefore(today(), 3), d1 = dayBefore(today(), 1);
    await fund(d3, '100'); await fund(d3, '20'); await fund(d1, '30');
    await fund(today(), '5');
    const rows = (await unclosed()).filter(row => row.boxId === f.cashUsd.id);
    expect(rows).toEqual([
      expect.objectContaining({ businessDate: d3, boxName: 'Cash USD', boxKind: 'BRANCH_CASH', currency: 'USD', branchId: f.branch.id, branchName: f.branch.name,
        openingBalance: '0.00', moneyIn: '120.00', moneyOut: '0.00', expectedBalance: '120.00', movements: 2, closableNow: true }),
      expect.objectContaining({ businessDate: d1, openingBalance: '120.00', moneyIn: '30.00', expectedBalance: '150.00', closableNow: false }),
    ]);
    // Today is not a past day; staff do not get the list.
    expect(rows.some(row => row.businessDate === today())).toBe(false);
    expect(await unclosed(f.employee)).toEqual([]);
  }, 60000);

  it('closes days in order: a later day waits for the earlier one, which no longer disappears unseen', async () => {
    const d3 = dayBefore(today(), 3), d1 = dayBefore(today(), 1);
    await fund(d3, '100'); await fund(d1, '30');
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
    await fund(d3, '100'); await fund(d2, '10'); await fund(d1, '30');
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
});
