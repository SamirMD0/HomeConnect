import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../app';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { BranchesService } from '../branches/branches.service';
import { TreasuryService } from './treasury.service';

vi.unmock('../../lib/user-session-status');

describe.runIf(treasuryDbEnabled)('treasury HTTP scope and current access', () => {
  let f: TreasuryFixture;
  let employeeBox: string, accountantBox: string, foreignBox: string;
  let employeeVoucher: string, accountantVoucher: string;
  const today = () => todayInBusinessTimezone();
  const token = (user: {id: string; role: string}) => jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!);
  const auth = (user = f.admin, branch = f.branch.id) => ({ Authorization: `Bearer ${token(user)}`, 'X-Branch-Scope': branch });
  const get = (path: string, user = f.admin, branch = f.branch.id) => request(app).get(`/api/v1/treasury${path}`).set(auth(user, branch));
  const post = (path: string, body: object, user = f.admin, branch = f.branch.id) => request(app).post(`/api/v1/treasury${path}`).set(auth(user, branch)).send(body);
  const receive = (userId: string, amount = '100', businessDate = today()) => runFinancialTransaction(tx => TreasuryService.receive(tx, { userId, branchId: f.branch.id, businessDate, sourceType: 'TEST_FUNDING', sourceId: randomUUID(), amount, currency: 'USD', exchangeRate: '1', method: 'CASH' }));
  beforeEach(async () => {
    f = await treasuryFixture();
    const a = await receive(f.employee.id), b = await receive(f.accountant.id, '50');
    employeeBox = a.toBoxId!; accountantBox = b.toBoxId!; employeeVoucher = a.id; accountantVoucher = b.id;
    foreignBox = (await f.db.cashBox.create({ data: { branchId: f.foreignBranch.id, name: 'Foreign synthetic cash', kind: 'BRANCH_CASH', currency: 'USD' } })).id;
  }, 60000);
  afterEach(async () => { await f.close(); }, 60000);

  it('records expenses without a password and blocks employee lists and guessed expense vouchers', async () => {
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id,
      countedBalance: '1000', businessDate: today() }));
    const category = await f.db.expenseCategory.findUniqueOrThrow({ where: { seedKey: 'rent' } });
    const input = { categoryId: category.id, boxId: f.cashUsd.id, currency: 'USD', amount: '100', businessDate: today(), note: 'Synthetic rent', requestId: randomUUID() };
    const created = await post('/expenses', input);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect((await get('/expenses')).body.data.map((row: { id: string }) => row.id)).toContain(created.body.data.id);
    expect((await get('/expenses', f.employee)).status).toBe(403);
    expect((await post('/expenses', { ...input, requestId: randomUUID() }, f.employee)).status).toBe(403);
    expect((await post(`/expenses/${created.body.data.id}/reverse`, { reason: 'Wrong branch' }, f.admin, f.foreignBranch.id)).status).toBe(404);
    await post(`/boxes/${f.cashUsd.id}/keepers`, { userId: f.employee.id });
    const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceType: 'EXPENSE', sourceId: created.body.data.id } });
    expect((await get(`/vouchers/${voucher.id}`, f.employee)).status).toBe(404);
    const statement = await get(`/boxes/${f.cashUsd.id}/statement`, f.employee);
    const privateEntry = statement.body.data.entries.find((row: { voucherId: string }) => row.voucherId === voucher.id);
    expect(privateEntry.voucher.sourceType).toBe('RESTRICTED');
    expect(privateEntry.voucher.sourceId).toBeNull();
    const movements = await get(`/reports/movements?from=${today()}&to=${today()}`, f.employee);
    expect(movements.body.data.entries.find((row: { voucherId: string }) => row.voucherId === voucher.id).sourceId).toBeNull();
    expect((await post(`/expenses/${created.body.data.id}/reverse`, { reason: 'Correct the bill' })).status).toBe(200);
  });

  it('keeps owner withdrawals and capital admin-only over HTTP, in both the category list and recording', async () => {
    const kinds = (rows: Array<{ kind: string }>) => new Set(rows.map(row => row.kind));
    const adminList = await get('/expense-categories'), accountantList = await get('/expense-categories', f.accountant);
    expect([adminList.status, accountantList.status]).toEqual([200, 200]);
    expect(kinds(adminList.body.data)).toEqual(new Set(['EXPENSE', 'OWNER_WITHDRAWAL', 'CAPITAL_IN']));
    expect(kinds(accountantList.body.data)).toEqual(new Set(['EXPENSE']));
    for (const seedKey of ['owner_withdrawal', 'capital_in']) {
      const category = await f.db.expenseCategory.findUniqueOrThrow({ where: { seedKey } });
      const refused = await post('/expenses', { categoryId: category.id, boxId: accountantBox, currency: 'USD', amount: '10',
        businessDate: today(), note: 'Synthetic owner money', requestId: randomUUID() }, f.accountant);
      expect(refused.status).toBe(403);
      expect(refused.body.error.message).toMatch(/Only an admin may record owner withdrawals or capital/);
    }
    expect(await f.db.expense.count({ where: { createdById: f.accountant.id } })).toBe(0);
    const power = await f.db.expenseCategory.findUniqueOrThrow({ where: { seedKey: 'power' } });
    const ordinary = await post('/expenses', { categoryId: power.id, boxId: accountantBox, currency: 'USD', amount: '10',
      businessDate: today(), note: 'Synthetic generator fuel', requestId: randomUUID() }, f.accountant);
    expect(ordinary.status, JSON.stringify(ordinary.body)).toBe(201);
  });

  it.each(['employee', 'accountant'] as const)('limits %s reads to own custody and refuses guessed boxes, vouchers and shortages', async role => {
    const user = f[role], own = role === 'employee' ? employeeBox : accountantBox, other = role === 'employee' ? accountantBox : employeeBox;
    const list = await get('/boxes', user);
    expect(list.status).toBe(200);
    expect(list.body.data.map((box: {id: string}) => box.id)).toEqual([own]);
    expect((await get(`/boxes/${own}/statement`, user)).status).toBe(200);
    expect((await get(`/boxes/${other}/statement`, user)).status).toBe(404);
    expect((await get(`/vouchers/${role === 'employee' ? accountantVoucher : employeeVoucher}`, user)).status).toBe(404);
    expect((await get('/shortages', user)).status).toBe(403);
    expect((await get(`/shortages/${randomUUID()}`, user)).status).toBe(403);
  });

  it('keeps the cheque register and deposit decisions admin-only, including guessed ids', async () => {
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic cheque HTTP customer', phone: randomUUID(), createdBy: f.admin.id } });
    const { DebtsService } = await import('../financial/debts/debts.service.js');
    const debt = await DebtsService.createDebt(customer.id, { amount: '500', description: 'Cheque HTTP debt', dueDate: today() }, { userId: f.admin.id, role: 'ADMIN' });
    await DebtsService.recordDebtPayment(debt.id, { amount: '500', currency: 'USD', paymentDate: today(), paymentMethod: 'CHECK', idempotencyKey: randomUUID(),
      cheque: { number: randomUUID(), bankName: 'Synthetic bank', partyName: 'Drawer', issueDate: today(), dueDate: today() } }, { userId: f.employee.id, role: 'EMPLOYEE' }, f.scope);
    const cheque = await f.db.cheque.findFirstOrThrow({ where: { customerId: customer.id } });
    expect((await get('/cheques')).status).toBe(200);
    for (const user of [f.employee, f.accountant]) {
      expect((await get('/cheques', user)).status).toBe(403);
      expect((await get(`/cheques/${cheque.id}`, user)).status).toBe(403);
      expect((await post(`/cheques/${cheque.id}/deposit`, { bankBoxId: f.bankUsd.id, businessDate: today() }, user)).status).toBe(403);
    }
    expect((await get(`/cheques/${cheque.id}`, f.admin, f.foreignBranch.id)).status).toBe(404);
    expect((await post(`/cheques/${cheque.id}/deposit`, { bankBoxId: f.bankUsd.id, businessDate: today() })).status).toBe(200);
    const deposited = await f.db.cheque.findUniqueOrThrow({ where: { id: cheque.id } });
    await post(`/boxes/${f.bankUsd.id}/keepers`, { userId: f.employee.id });
    expect((await get(`/vouchers/${deposited.depositVoucherId}`, f.employee)).status).toBe(404);
    expect((await post(`/handovers/${deposited.depositVoucherId}/confirm`, {})).status).toBe(404);
    expect((await post(`/cheques/${cheque.id}/clear`, { businessDate: today() })).status).toBe(200);
  });

  it('records paired currency exchanges and keeps their rows and vouchers hidden from staff keepers', async () => {
    const rate = await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '90000',
      effectiveFrom: new Date(`${today()}T00:00:00Z`), createdById: f.admin.id } });
    try {
      await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id,
        countedBalance: '100', businessDate: today() }));
      const input = { fromBoxId: f.cashUsd.id, toBoxId: f.cashLbp.id, fromAmount: '100', toAmount: '9100000', businessDate: today(),
        reason: 'Synthetic exchange', requestId: randomUUID() };
      const recorded = await post('/currency-exchanges', input);
      expect(recorded.status, JSON.stringify(recorded.body)).toBe(201);
      const id = recorded.body.data.id;
      expect((await get(`/currency-exchanges/${id}`)).status).toBe(200);
      expect((await get(`/currency-exchanges/${id}`, f.admin, f.foreignBranch.id)).status).toBe(404);
      await post(`/boxes/${f.cashUsd.id}/keepers`, { userId: f.employee.id });
      const voucher = await f.db.treasuryVoucher.findFirstOrThrow({ where: { sourceType: 'CURRENCY_EXCHANGE', sourceId: id } });
      expect((await get(`/vouchers/${voucher.id}`, f.employee)).status).toBe(404);
      expect((await get('/currency-exchanges', f.accountant)).status).toBe(403);
      expect((await post('/currency-exchanges', { ...input, requestId: randomUUID() }, f.accountant)).status).toBe(403);
      expect((await post(`/currency-exchanges/${id}/reverse`, { reason: 'Wrong dealer quote' })).status).toBe(200);
    } finally { await f.db.exchangeRate.delete({ where: { id: rate.id } }); }
  });

  it('lets branch staff record and apply an advance while reserving refunds for current admins', async () => {
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Synthetic advance HTTP customer', phone: randomUUID(), createdBy: f.admin.id } });
    const { DebtsService } = await import('../financial/debts/debts.service.js');
    const debt = await DebtsService.createDebt(customer.id, { amount: '10', description: 'Advance HTTP debt', dueDate: today() }, { userId: f.admin.id, role: 'ADMIN' });
    const recorded = await post(`/customers/${customer.id}/advances`, { amount: '25', currency: 'USD', businessDate: today(), paymentMethod: 'CASH', requestId: randomUUID() }, f.employee);
    expect(recorded.status, JSON.stringify(recorded.body)).toBe(201);
    const advanceId = recorded.body.data.id;
    expect((await post(`/customers/${customer.id}/advances/${advanceId}/apply`, { debtId: debt.id, amount: '10', requestId: randomUUID() }, f.accountant)).status).toBe(200);
    expect((await get(`/customers/${customer.id}/advances`, f.employee)).body.data.held.USD).toBe('15.00');
    expect((await get(`/customers/${customer.id}/advances`, f.admin, f.foreignBranch.id)).status).toBe(404);
    const refund = { amount: '5', boxId: f.cashUsd.id, businessDate: today(), reason: 'Synthetic advance refund', requestId: randomUUID() };
    expect((await post(`/customers/${customer.id}/advances/${advanceId}/refund`, refund, f.employee)).status).toBe(403);
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, countedBalance: '100', businessDate: today() }));
    expect((await post(`/customers/${customer.id}/advances/${advanceId}/refund`, refund)).status).toBe(200);
    expect((await get(`/customers/${customer.id}/advances`, f.employee)).body.data.held.USD).toBe('10.00');
  });

  it('lets a named keeper receive a pending handover without exposing the sender custody statement', async () => {
    expect((await post(`/boxes/${f.cashUsd.id}/keepers`, { userId: f.accountant.id })).status).toBe(200);
    const sent = await post('/handovers', { fromBoxId: employeeBox, toBoxId: f.cashUsd.id, amount: '100', businessDate: today(), requestId: randomUUID() }, f.employee);
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const pending = await get('/handovers', f.accountant);
    expect(pending.status).toBe(200); expect(pending.body.data.map((row: {id: string}) => row.id)).toContain(sent.body.data.id);
    expect(pending.body.data[0].canDecide).toBe(true);
    expect(pending.body.data[0].fromBoxId).toBeNull();
    expect(pending.body.data[0].fromBox).not.toHaveProperty('balance');
    const list = await get('/boxes', f.accountant);
    expect(list.body.data.map((box: {id: string}) => box.id).sort()).toEqual([accountantBox, f.cashUsd.id].sort());
    expect((await get(`/boxes/${employeeBox}/statement`, f.accountant)).status).toBe(404);
    const confirmed = await post(`/handovers/${sent.body.data.id}/confirm`, {}, f.accountant);
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: f.cashUsd.id } })).balance.toFixed(2)).toBe('100.00');
    await f.db.cashBoxKeeper.delete({ where: { boxId_userId: { boxId: f.cashUsd.id, userId: f.accountant.id } } });
    expect((await get(`/boxes/${f.cashUsd.id}/statement`, f.accountant)).status).toBe(404);
  });

  it('enforces current roles after demotion even with an old admin token', async () => {
    const old = token(f.admin);
    expect((await get('/boxes')).status).toBe(200);
    await f.db.user.update({ where: { id: f.admin.id }, data: { role: 'EMPLOYEE' } });
    await f.db.userBranchAccess.create({ data: { userId: f.admin.id, branchId: f.branch.id, grantedById: f.admin.id } });
    const headers = { Authorization: `Bearer ${old}`, 'X-Branch-Scope': f.branch.id };
    const list = await request(app).get('/api/v1/treasury/boxes').set(headers);
    expect(list.status).toBe(200); expect(list.body.data).toHaveLength(0);
    expect((await request(app).get('/api/v1/treasury/shortages').set(headers)).status).toBe(403);
    expect((await request(app).post(`/api/v1/treasury/boxes/${f.cashUsd.id}/open`).set(headers).send({ countedBalance: '0', businessDate: today() })).status).toBe(403);
  });

  it('refuses inactive users and revoked branch grants immediately after a successful read', async () => {
    expect((await get('/boxes', f.employee)).status).toBe(200);
    await f.db.user.update({ where: { id: f.employee.id }, data: { isActive: false } });
    expect((await get('/boxes', f.employee)).status).toBe(401);
    expect((await get('/boxes', f.accountant)).status).toBe(200);
    await f.db.userBranchAccess.delete({ where: { userId_branchId: { userId: f.accountant.id, branchId: f.branch.id } } });
    expect((await get('/boxes', f.accountant)).status).toBe(403);
  });

  it('keeps All scope read-only, including one accessible branch, and preserves foreign branch boundaries', async () => {
    const all = await get('/boxes', f.admin, 'all');
    expect(all.status).toBe(200); expect(all.body.data.map((box: {id: string}) => box.id)).toContain(foreignBox);
    expect(all.body.meta.canWrite).toBe(false);
    expect((await post(`/boxes/${f.cashUsd.id}/adjustments`, { amount: '10', reason: 'Synthetic adjustment', requestId: randomUUID(), businessDate: today() }, f.admin, 'all')).status).toBe(409);
    const staff = await get('/boxes', f.employee, 'all');
    expect(staff.status).toBe(200); expect(staff.body.meta.canWrite).toBe(false);
    expect((await post('/handovers', { fromBoxId: employeeBox, toBoxId: f.cashUsd.id, amount: '10', businessDate: today(), requestId: randomUUID() }, f.employee, 'all')).status).toBe(409);
    expect((await get(`/boxes/${foreignBox}/statement`)).status).toBe(404);
  });

  it('allows admin boxes and eligible keepers without granting staff box administration', async () => {
    const body = { name: 'Synthetic LBP bank', kind: 'BANK', currency: 'LBP', allowNegative: true };
    expect((await post('/boxes', body, f.employee)).status).toBe(403);
    const created = await post('/boxes', body);
    expect(created.status, JSON.stringify(created.body)).toBe(201); expect(created.body.data.openedAt).toBeNull();
    expect((await post('/boxes', { ...body, kind: 'CUSTODY' })).status).toBe(400);
    expect((await post('/boxes', { ...body, kind: 'BRANCH_CASH' })).status).toBe(400);
    expect((await post(`/boxes/${foreignBox}/keepers`, { userId: f.accountant.id }, f.admin, f.foreignBranch.id)).status).toBe(403);
    expect((await post(`/boxes/${employeeBox}/keepers`, { userId: f.accountant.id })).status).toBe(400);
  });

  it('settles a scoped shortage once with a receipt into the receiving admin custody', async () => {
    await runFinancialTransaction(tx => TreasuryService.closeDay(tx, { branchId: f.branch.id, userId: f.employee.id, boxId: employeeBox, businessDate: today(), countedBalance: '90', reason: 'Synthetic shortage' }));
    const shortage = await f.db.staffShortage.findFirstOrThrow({ where: { branchId: f.branch.id } });
    expect((await get('/shortages')).body.data.map((row: {id: string}) => row.id)).toContain(shortage.id);
    const input = { businessDate: today(), method: 'CASH' };
    expect((await post(`/shortages/${shortage.id}/settle`, input, f.employee)).status).toBe(403);
    const first = await post(`/shortages/${shortage.id}/settle`, input);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect((await post(`/shortages/${shortage.id}/settle`, input)).status).toBe(200);
    const vouchers = await f.db.treasuryVoucher.findMany({ where: { sourceType: 'SHORTAGE_SETTLEMENT', sourceId: shortage.id } });
    expect(vouchers).toHaveLength(1); expect(vouchers[0].amount.toFixed(2)).toBe('10.00');
    expect((await f.db.cashBox.findUniqueOrThrow({ where: { id: vouchers[0].toBoxId! } })).ownerUserId).toBe(f.admin.id);
    expect((await f.db.staffShortage.findUniqueOrThrow({ where: { id: shortage.id } })).settledAt).toBeTruthy();
    const foreign = await f.db.staffShortage.create({ data: { branchId: f.foreignBranch.id, userId: f.employee.id, currency: 'USD', amount: '1', source: 'UNRECOVERED_REFUND', sourceId: randomUUID(), reason: 'Synthetic foreign shortage', createdById: f.admin.id } });
    expect((await get(`/shortages/${foreign.id}`)).status).toBe(404);
    expect((await post(`/shortages/${foreign.id}/settle`, input)).status).toBe(404);
  });

  it('reads destinations, statements, previews and badges without creating or changing money', async () => {
    const snapshot = async () => [await f.db.cashBox.count(), await f.db.treasuryVoucher.count(), await f.db.treasuryEntry.count(), await f.db.treasuryDailyClose.count(), await f.db.staffShortage.count(), await f.db.adminVerificationLog.count()];
    const before = await snapshot();
    for (const path of ['/destinations?currency=LBP', '/boxes', `/boxes/${employeeBox}/statement`, `/boxes/${employeeBox}/close-preview?date=${today()}`, '/daily-closes', '/badges']) expect((await get(path, f.employee)).status).toBe(200);
    expect(await snapshot()).toEqual(before);
  });

  it('keeps a statement running balance correct across pages and date filters', async () => {
    await receive(f.employee.id, '10', '2026-01-01'); await receive(f.employee.id, '20');
    const values: string[] = [];
    for (const page of [1, 2, 3]) {
      const result = await get(`/boxes/${employeeBox}/statement?page=${page}&pageSize=1`, f.employee);
      expect(result.status).toBe(200); values.push(result.body.data.entries[0].runningBalance);
    }
    expect(values).toEqual(['10.00', '110.00', '130.00']);
    const filtered = await get(`/boxes/${employeeBox}/statement?from=${today()}&to=${today()}`, f.employee);
    expect(filtered.body.data.openingBalance).toBe('10.00'); expect(filtered.body.data.closingBalance).toBe('130.00');
  });

  it('scopes report reads and keeps reconciliation and staff shortages admin-only', async () => {
    const dates = `?from=${today()}&to=${today()}`;
    const own = await get('/reports/balances', f.employee);
    expect(own.status).toBe(200); expect(own.body.data.boxes.map((box: {id: string}) => box.id)).toEqual([employeeBox]);
    expect((await get(`/reports/movements${dates}`, f.employee)).status).toBe(200);
    expect((await get(`/reports/closes${dates}`, f.employee)).status).toBe(200);
    expect((await get(`/reports/shortages${dates}`, f.employee)).status).toBe(403);
    expect((await get(`/reports/reconciliation${dates}`, f.accountant)).status).toBe(403);
    expect((await get(`/reports/reconciliation${dates}`)).status).toBe(200);
  });

  it('seeds the original unopened boxes and two counted zero cheque wallets atomically for a new branch', async () => {
    const branch = await BranchesService.create({ code: randomUUID().slice(0, 10), name: `Synthetic ${randomUUID()}`, isActive: false }, { userId: f.admin.id, role: 'ADMIN' });
    f.ownedBranchIds.push(branch.id);
    const boxes = await f.db.cashBox.findMany({ where: { branchId: branch.id } });
    expect(boxes.map(box => `${box.kind}:${box.currency}`).sort()).toEqual(['BANK:USD', 'BRANCH_CASH:LBP', 'BRANCH_CASH:USD', 'CHEQUE_WALLET:LBP', 'CHEQUE_WALLET:USD']);
    expect(boxes.filter(box => box.kind !== 'CHEQUE_WALLET').every(box => !box.openedAt && box.balance.eq(0))).toBe(true);
    expect(boxes.filter(box => box.kind === 'CHEQUE_WALLET').every(box => box.openedAt && box.openedById === f.admin.id && box.balance.eq(0))).toBe(true);
    expect(await f.db.treasuryVoucher.count({ where: { branchId: branch.id } })).toBe(0);
  });
});
