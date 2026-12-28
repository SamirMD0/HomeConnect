import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The routes run on a client that counts its statements, so "no query per row" is measured. */
const counted = vi.hoisted(() => ({ queries: [] as string[] }));
vi.mock('../../lib/prisma', async original => {
  const { PrismaClient: Client } = await import('@prisma/client');
  const prisma = new Client({ log: [{ emit: 'event', level: 'query' }] });
  // `SELECT 1` is the client testing a connection it just opened, not work of the service.
  prisma.$on('query', event => { if (event.query !== 'SELECT 1') counted.queries.push(event.query); });
  return { ...await original<object>(), prisma };
});

import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { app } from '../../app';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { DebtsService } from '../financial/debts/debts.service';
import { TreasuryService } from './treasury.service';

describe.runIf(treasuryDbEnabled)('expense, cheque and exchange routes', () => {
  let f: TreasuryFixture, rateId: string, customerId: string;
  const today = () => todayInBusinessTimezone();
  beforeEach(async () => {
    f = await treasuryFixture();
    rateId = (await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000',
      effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id, note: 'Owned exchange test rate' } })).id;
    for (const [boxId, countedBalance] of [[f.cashUsd.id, '1000'], [f.cashLbp.id, '0'], [f.bankUsd.id, '500']]) await runFinancialTransaction(tx => TreasuryService.openBox(tx,
      { branchId: f.branch.id, userId: f.admin.id, boxId, countedBalance, businessDate: today() }));
    customerId = (await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic customer', phone: randomUUID(), createdBy: f.admin.id } })).id;
  }, 60000);
  afterEach(async () => { if (rateId) await f.db.exchangeRate.delete({ where: { id: rateId } }); await f?.close(); }, 60000);

  const auth = () => ({ Authorization: `Bearer ${jwt.sign({ userId: f.admin.id, role: 'ADMIN' }, process.env.JWT_SECRET!)}`, 'X-Branch-Scope': f.branch.id });
  const post = (path: string, body: object = {}) => request(app).post(`/api/v1/treasury/${path}`).set(auth()).send(body);
  const get = (path: string) => request(app).get(`/api/v1/treasury/${path}`).set(auth());
  const rent = async () => (await f.db.expenseCategory.findUniqueOrThrow({ where: { seedKey: 'rent' } })).id;
  const expense = async (extra: object = {}) => ({ categoryId: await rent(), boxId: f.cashUsd.id, amount: '1', currency: 'USD', businessDate: today(), requestId: randomUUID(), ...extra });
  const exchange = (extra: object = {}) => ({ fromBoxId: f.cashUsd.id, toBoxId: f.cashLbp.id, fromAmount: '1', toAmount: '90000', businessDate: today(), requestId: randomUUID(), ...extra });
  const balance = async (id: string) => (await f.db.cashBox.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);

  const debt = () => f.db.debt.create({ data: { branchId: f.branch.id, customerId, description: 'Cheque debt', originalAmount: '10',
    baseOriginalAmount: '10', dueDate: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
  const details = (extra: object = {}) => ({ number: randomUUID(), bankName: 'Synthetic Bank', partyName: 'Drawer', issueDate: today(), dueDate: today(), ...extra });
  const receive = async (cheque: object = details()) => {
    const owed = await debt();
    await DebtsService.recordDebtPayment(owed.id, { amount: '10', currency: 'USD', paymentDate: today(), paymentMethod: 'CHECK',
      idempotencyKey: randomUUID(), cheque: cheque as never }, { userId: f.admin.id, role: 'ADMIN' }, f.scope);
    return (await f.db.cheque.findFirstOrThrow({ where: { branchId: f.branch.id, number: (cheque as { number: string }).number }, orderBy: { createdAt: 'desc' } })).id;
  };

  it('saves an expense and its reversal with no note, and a retry records it once', async () => {
    const body = await expense();
    const first = await post('expenses', body), again = await post('expenses', { ...body, note: '  ' });
    expect([first.status, first.body.data.note, again.body.data.id]).toEqual([201, 'Expense recorded', first.body.data.id]);
    expect(await balance(f.cashUsd.id)).toBe('999.00');
    const reversed = await post(`expenses/${first.body.data.id}/reverse`);
    expect([reversed.status, reversed.body.data.reversalReason]).toEqual([200, 'Expense reversed']);
    expect((await post(`expenses/${first.body.data.id}/reverse`, { reason: '' })).status).toBe(200);
    expect(await balance(f.cashUsd.id)).toBe('1000.00');
  });

  it('still refuses a wrong amount and writes nothing', async () => {
    const refused = await post('expenses', await expense({ amount: '0' }));
    expect([refused.status, refused.body.error.message]).toEqual([400, 'Expense amount must be positive']);
    expect((await post('currency-exchanges', exchange({ toAmount: '0' }))).status).toBe(400);
    expect(await balance(f.cashUsd.id)).toBe('1000.00');
  });

  it('says plainly that the box does not hold enough, when recording and when taking it back', async () => {
    const short = await post('expenses', await expense({ amount: '5000' }));
    expect([short.status, short.body.error.message]).toEqual([400, expect.stringContaining('This box does not hold enough money')]);
    const exchanged = await post('currency-exchanges', exchange({ fromAmount: '5000', toAmount: '450000000' }));
    expect(exchanged.body.error.message).toContain('This box does not hold enough money');
    const saved = await post('currency-exchanges', exchange());
    expect((await post('expenses', await expense({ boxId: f.cashLbp.id, amount: '50000', currency: 'LBP' }))).status).toBe(201);
    const back = await post(`currency-exchanges/${saved.body.data.id}/reverse`);
    expect([back.status, back.body.error.message]).toEqual([400, expect.stringContaining('no longer holds enough money')]);
  });

  it('answers one expense with its box', async () => {
    const saved = await post('expenses', await expense());
    expect((await get(`expenses/${saved.body.data.id}`)).body.data.boxId).toBe(f.cashUsd.id);
  });

  it('says what a bounce takes back while the cheque is open, and nothing once it is done', async () => {
    const id = await receive();
    expect((await get(`cheques/${id}`)).body.data.undo).toEqual({ owed: [{ label: 'Cheque debt', amount: '10.00', currency: 'USD' }], deposit: null });
    await post(`cheques/${id}/bounce`, { businessDate: today() });
    expect((await get(`cheques/${id}`)).body.data.undo).toBeNull();
  });

  it('names the deposit a returned cheque removes', async () => {
    const number = randomUUID();
    const kept = await post(`customers/${customerId}/advances`, { amount: '30', currency: 'USD', businessDate: today(), paymentMethod: 'CHECK',
      requestId: randomUUID(), cheque: details({ number }) });
    expect(kept.status).toBe(201);
    const { id } = await f.db.cheque.findFirstOrThrow({ where: { number } });
    expect((await get(`cheques/${id}`)).body.data.undo).toEqual({ owed: [], deposit: { amount: '30.00', currency: 'USD' } });
  });

  it('lists cheques with only the columns shown', async () => {
    await receive();
    const [row] = (await get('cheques?page=1')).body.data.rows;
    expect(Object.keys(row).sort()).toEqual(['amount', 'bankName', 'currency', 'customer', 'direction', 'dueDate', 'id', 'number', 'partyName', 'status', 'supplier']);
  });

  it('saves an exchange and its reversal with no note', async () => {
    const saved = await post('currency-exchanges', exchange({ reason: '' }));
    expect([saved.status, saved.body.data.reason]).toEqual([201, 'Currency exchanged']);
    const read = await get(`currency-exchanges/${saved.body.data.id}`);
    expect([read.body.data.id, read.body.data.vouchers.length]).toEqual([saved.body.data.id, 2]);
    const reversed = await post(`currency-exchanges/${saved.body.data.id}/reverse`);
    expect([reversed.status, reversed.body.data.reversalReason]).toEqual([200, 'Currency exchange reversed']);
    expect((await get(`currency-exchanges/${randomUUID()}`)).status).toBe(404);
  });

  it('bounces and returns a received cheque with no note', async () => {
    const bounced = await receive(), returned = await receive();
    expect((await post(`cheques/${bounced}/bounce`, { businessDate: today(), bankFee: { amount: '1', boxId: f.bankUsd.id, note: '' } })).status).toBe(200);
    expect((await post(`cheques/${returned}/return`, { businessDate: today() })).status).toBe(200);
    const read = await get(`cheques/${bounced}`);
    expect(read.body.data.history.map((row: { reason: string | null }) => row.reason)).toContain('Cheque bounced');
    expect((await get(`cheques/${returned}`)).body.data.history.at(-1).reason).toBe('Cheque returned to customer');
    const again = await post(`cheques/${returned}/return`, { businessDate: today() });
    expect([again.status, again.body.error.code]).toEqual([409, 'CHEQUE_STATE_CONFLICT']);
  }, 30000);

  it('refuses a repeated cheque number until the box is ticked', async () => {
    const cheque = details();
    await receive(cheque);
    await expect(receive(cheque)).rejects.toMatchObject({ code: 'CHEQUE_DUPLICATE_REASON_REQUIRED' });
    await receive({ ...cheque, allowDuplicate: true });
    const stored = await f.db.cheque.findMany({ where: { branchId: f.branch.id, number: cheque.number }, orderBy: { createdAt: 'asc' } });
    expect(stored.map(row => row.duplicateReason)).toEqual([null, 'Repeat cheque number confirmed']);
  });

  it('keeps the register view inside the chosen direction', async () => {
    await receive();
    expect((await get('cheques?direction=OUT&view=UNDEPOSITED&page=1')).body.data.total).toBe(0);
    expect((await get('cheques?direction=IN&view=UNDEPOSITED&page=1')).body.data.total).toBe(1);
  });

  it('adds a category once when the same request is sent twice', async () => {
    const body = { nameEn: `Water ${randomUUID()}`, nameAr: 'مياه', requestId: randomUUID() };
    const first = await post('expense-categories', body), again = await post('expense-categories', body);
    expect([first.status, again.body.data.id]).toEqual([201, first.body.data.id]);
    expect((await post('expense-categories', { ...body, nameEn: 'Other' })).status).toBe(409);
    await f.db.expenseCategory.delete({ where: { id: first.body.data.id } });
  });

  it('reads each list a page at a time with the same number of queries for 1 row and 50', async () => {
    const measure = async (path: string) => {
      counted.queries.length = 0;
      const answer = await get(path);
      expect(answer.status).toBe(200);
      return { queries: counted.queries.length, total: answer.body.data.total, rows: answer.body.data.rows.length };
    };
    const paths = ['expenses?page=1&pageSize=50', 'cheques?page=1&pageSize=50', 'currency-exchanges?page=1&pageSize=50'];
    const add = async () => {
      expect((await post('expenses', await expense())).status).toBe(201);
      expect((await post('currency-exchanges', exchange())).status).toBe(201);
      await receive();
    };
    await add();
    const one = [];
    for (const path of paths) one.push(await measure(path));
    for (let row = 1; row < 50; row += 1) await add();
    const fifty = [];
    for (const path of paths) fifty.push(await measure(path));
    expect(one.map(row => [row.rows, row.total])).toEqual([[1, 1], [1, 1], [1, 1]]);
    expect(fifty.map(row => [row.rows, row.total])).toEqual([[50, 50], [50, 50], [50, 50]]);
    expect(fifty.map(row => row.queries)).toEqual(one.map(row => row.queries));
    console.log('queries', fifty.map(row => row.queries));
    const small = await get('expenses?page=2&pageSize=20');
    expect([small.body.data.rows.length, small.body.data.page, small.body.data.total]).toEqual([20, 2, 50]);
    // The phone sync still gets the whole list.
    expect((await get('cheques')).body.data).toHaveLength(50);
  }, 300000);
});
