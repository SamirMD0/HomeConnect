import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../app';
import { depositFixture, type DepositFixture } from '../../../test/deposit-fixture';
import { treasuryDbEnabled } from '../../../test/treasury-fixture';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { TreasuryService } from '../treasury.service';
import type { DepositPage, DepositRow } from './deposit-list';

vi.unmock('../../../lib/user-session-status');

describe.runIf(treasuryDbEnabled)('deposits list and actions over HTTP', () => {
  let f: DepositFixture;
  beforeEach(async () => {
    f = await depositFixture();
    await runFinancialTransaction(tx => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, countedBalance: '500', businessDate: f.today }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);

  type User = { id: string; role: string };
  const auth = (user: User, branch: string) => ({ Authorization: `Bearer ${jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!)}`, 'X-Branch-Scope': branch });
  const get = (path: string, user: User = f.admin, branch = f.branch.id) => request(app).get(`/api/v1/treasury${path}`).set(auth(user, branch));
  const post = (path: string, body: object = {}, user: User = f.admin, branch = f.branch.id) => request(app).post(`/api/v1/treasury${path}`).set(auth(user, branch)).send(body);
  const list = async (query = 'status=ALL', user: User = f.admin, branch = f.branch.id) => {
    const res = await get(`/deposits?${query}`, user, branch);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data as DepositPage;
  };
  const row = async (id: string, query = 'status=ALL') => (await list(query)).items.find(item => item.id === id) as DepositRow;
  const addItem = (salesOrderId: string, name: string) => f.db.salesOrderItem.create({ data: { salesOrderId, manualProductName: name, productNameSnapshot: name, unitPrice: '1', lineTotal: '1',
    baseUnitPrice: '1', baseLineTotal: '1', taxRateSnapshot: '0', unitPriceExVat: '1', vatAmount: '0', lineTotalIncVat: '1' } });
  const cancel = (id: string, requestId: string = randomUUID()) => post(`/deposits/${id}/cancel`, { boxId: f.cashUsd.id, requestId });
  async function oldPrepaid(amount: string, item = 'Old synthetic washer') {
    const day = new Date('2026-01-05T00:00:00Z');
    const debt = await f.db.debt.create({ data: { branchId: f.branch.id, customerId: f.customerId, kind: 'PREPAID_PURCHASE', description: item, originalAmount: '900', baseOriginalAmount: '900',
      recognitionDate: day, dueDate: day, createdById: f.admin.id } });
    const payment = await f.db.payment.create({ data: { branchId: f.branch.id, customerId: f.customerId, totalAmount: amount, baseAmount: amount, paymentDate: day, paymentMethod: 'OTHER', createdById: f.admin.id, treasuryExcludedReason: 'CUSTOMER_IMPORT' } });
    await f.db.paymentAllocation.create({ data: { paymentId: payment.id, debtId: debt.id, amount, paymentAmount: amount } });
    return { prepaid: await f.db.prepaidPurchase.create({ data: { debtId: debt.id } }), debt };
  }

  it('lists new deposits and old prepaid purchases together, newest first', async () => {
    const { prepaid } = await oldPrepaid('70'), first = await f.receive('100'), second = await f.receive('200');
    const page = await list();
    expect(page.items.map(item => [item.kind, item.id])).toEqual([['DEPOSIT', second.id], ['DEPOSIT', first.id], ['OLD_PREPAID', prepaid.id]]);
    expect(page.items[2]).toMatchObject({ amount: '70.00', left: '70.00', status: 'HELD', imported: true, date: '2026-01-05', refund: { USD: '70.00' },
      invoice: { orderId: null, number: null, label: 'Old synthetic washer', delivered: false }, can: { useOnInvoice: false, removeFromInvoice: false, cancel: true, deliver: true, convert: true } });
    expect(page.pagination).toEqual({ page: 1, pageSize: 25, total: 3, totalPages: 1 });
    expect(page.summary).toEqual({ held: { USD: '370.00', LBP: '0' }, count: 3 });
  });

  it('shows each case from the approved table', async () => {
    const open = await f.order('CONFIRMED', '500'); await addItem(open.id, 'Fridge'); await addItem(open.id, 'Fan');
    const onInvoice = await f.receive('200', { salesOrderId: open.id }), free = await f.receive('100');
    const washer = await f.order('CONFIRMED', '150'), used = await f.receive('150', { salesOrderId: washer.id });
    const small = await f.order('CONFIRMED', '50'), partly = await f.receive('80', { salesOrderId: small.id });
    await f.deliver(washer); await f.deliver(small);
    const refunded = await f.receive('50');
    expect((await cancel(refunded.id)).status).toBe(200);
    const cheque = await f.receiveCheque('40'), bounced = await f.receiveCheque('30');
    await f.bounce(bounced);

    expect(await row(onInvoice.id)).toMatchObject({ status: 'HELD', amount: '200.00', left: '200.00', refund: { USD: '200.00' }, invoice: { orderId: open.id, number: open.orderNumber, delivered: false },
      can: { useOnInvoice: false, removeFromInvoice: true, cancel: true, deliver: false, convert: false } });
    expect((await row(onInvoice.id)).invoice!.label).toMatch(/^(Fridge|Fan) \+1$/);
    expect(await row(free.id)).toMatchObject({ status: 'HELD', invoice: null, can: { useOnInvoice: true, removeFromInvoice: false, cancel: true } });
    expect(await row(used.id)).toMatchObject({ status: 'USED', left: '0.00', refund: {}, invoice: { orderId: washer.id, delivered: true }, can: { useOnInvoice: false, removeFromInvoice: false, cancel: false } });
    expect(await row(partly.id)).toMatchObject({ status: 'PARTLY_USED', amount: '80.00', left: '30.00', refund: { USD: '30.00' }, can: { useOnInvoice: true, removeFromInvoice: false, cancel: true } });
    expect(await row(refunded.id)).toMatchObject({ status: 'REFUNDED', left: '0.00', refund: {}, can: { useOnInvoice: false, cancel: false } });
    expect(await row(cheque.id)).toMatchObject({ status: 'HELD', can: { cancel: false } });
    expect(await row(bounced.id)).toMatchObject({ status: 'VOIDED', left: '0.00', can: { cancel: false, useOnInvoice: false } });

    const ids = async (status: string) => (await list(`status=${status}`)).items.map(item => item.id).sort();
    expect(await ids('HELD')).toEqual([onInvoice.id, free.id, partly.id, cheque.id].sort());
    expect(await ids('USED')).toEqual([used.id]);
    expect(await ids('REFUNDED')).toEqual([refunded.id, bounced.id].sort());
  });

  it('says how much of a deposit is on no invoice yet', async () => {
    const sale = await f.order('CONFIRMED', '50'), partly = await f.receive('80', { salesOrderId: sale.id }), whole = await f.receive('100');
    const draft = await f.order('DRAFT', '500'), reserved = await f.receive('60', { salesOrderId: draft.id });
    expect(await row(partly.id)).toMatchObject({ amount: '80.00', left: '80.00', free: '30.00' });
    expect(await row(whole.id)).toMatchObject({ free: '100.00' });
    expect(await row(reserved.id)).toMatchObject({ left: '60.00', free: '0.00', can: { useOnInvoice: false } });
  });

  it('says which sale an open balance belongs to', async () => {
    const sale = await f.order('CONFIRMED', '500'), day = new Date('2026-01-05T00:00:00Z');
    const { debtId } = await f.db.salesOrder.findUniqueOrThrow({ where: { id: sale.id } });
    const plain = await f.db.debt.create({ data: { branchId: f.branch.id, customerId: f.customerId, description: 'Old debt', originalAmount: '90', baseOriginalAmount: '90', recognitionDate: day, dueDate: day, createdById: f.admin.id } });
    const targets = (await get(`/customers/${f.customerId}/advance-targets`)).body.data as Array<{ kind: string; id: string; salesOrderId: string | null }>;
    expect(targets.map(({ kind, id, salesOrderId }) => [kind, id, salesOrderId]).sort()).toEqual([['debt', debtId, sale.id], ['debt', plain.id, null], ['sale', sale.id, sale.id]].sort());
  });

  it('totals every matching deposit, not only the page', async () => {
    for (let i = 0; i < 3; i += 1) await f.receive('100');
    await f.receive('895000', { currency: 'LBP' });
    const page = await list('pageSize=1&page=2');
    expect(page.items).toHaveLength(1);
    expect(page.summary).toEqual({ held: { USD: '300.00', LBP: '895000' }, count: 4 });
    expect(page.pagination).toEqual({ page: 2, pageSize: 1, total: 4, totalPages: 4 });
  });

  it('shows a refunded old prepaid purchase once, and flags one cancelled without a refund', async () => {
    const { prepaid } = await oldPrepaid('70'), requestId = randomUUID();
    const body = { boxIds: { USD: f.cashUsd.id }, requestId };
    expect((await post(`/deposits/old/${prepaid.id}/cancel`, body, f.accountant)).status).toBe(403);
    const res = await post(`/deposits/old/${prepaid.id}/cancel`, body);
    expect([res.status, res.body.data.refunded]).toEqual([200, { USD: '70.00' }]);
    const page = await list();
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ kind: 'DEPOSIT', status: 'REFUNDED', amount: '70.00', imported: true, invoice: { orderId: null, label: 'Old synthetic washer' } });

    const earlier = await oldPrepaid('30');
    await f.db.debt.update({ where: { id: earlier.debt.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: f.admin.id, cancelReason: 'Old cancel' } });
    const held = await list('');
    expect(held.items).toMatchObject([{ id: earlier.prepaid.id, status: 'REFUND_NOT_RECORDED', refund: { USD: '30.00' }, can: { cancel: true, deliver: false, convert: false } }]);
    expect(held.summary).toEqual({ held: { USD: '0.00', LBP: '0' }, count: 0 });
  });

  it('finds a deposit by customer, phone, invoice number and item', async () => {
    const owner = await f.customer('Maya 100% Haddad'), { phone } = await f.db.customer.findUniqueOrThrow({ where: { id: owner } });
    const sale = await f.order('DRAFT', '500', owner); await addItem(sale.id, 'Copper kettle');
    const deposit = await f.receive('20', { customerId: owner, salesOrderId: sale.id });
    await f.receive('10');
    for (const search of ['maya', '100%', phone, sale.orderNumber, 'kettle']) {
      const page = await list(`status=ALL&search=${encodeURIComponent(search)}`);
      expect(page.items.map(item => item.id), search).toEqual([deposit.id]);
      expect(page.summary.count).toBe(1);
    }
    expect((await list(`status=ALL&customerId=${owner}`)).items).toHaveLength(1);
  });

  it('offers only undelivered invoices with a balance', async () => {
    const draft = await f.order('DRAFT', '100'), open = await f.order('CONFIRMED', '500'), done = await f.order('CONFIRMED', '90'), covered = await f.order('CONFIRMED', '40');
    await f.deliver(done); await f.receive('40', { salesOrderId: covered.id }); await f.receive('200', { salesOrderId: open.id });
    await f.order('CONFIRMED', '70', await f.customer('Someone else'));
    const res = await get(`/deposits/invoices?customerId=${f.customerId}`, f.employee);
    expect(res.status).toBe(200);
    expect(res.body.data.map((invoice: { id: string; balance: string; status: string }) => [invoice.id, invoice.balance, invoice.status]).sort())
      .toEqual([[draft.id, '100.00', 'DRAFT'], [open.id, '300.00', 'CONFIRMED']].sort());
  });

  it('lets staff add and use but not release or cancel', async () => {
    const sale = await f.order('CONFIRMED', '500');
    const added = await post(`/customers/${f.customerId}/advances`, { amount: '200', currency: 'USD', paymentMethod: 'CASH', requestId: randomUUID(), salesOrderId: sale.id }, f.employee);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(await f.owed(sale)).toBe('300.00');
    const id = added.body.data.id as string;
    expect((await list('status=ALL', f.employee)).items[0]!.can).toEqual({ useOnInvoice: false, removeFromInvoice: false, cancel: false, deliver: false, convert: false });
    expect((await post(`/deposits/${id}/release`, {}, f.employee)).status).toBe(403);
    expect((await post(`/deposits/${id}/cancel`, { boxId: f.cashUsd.id, requestId: randomUUID() }, f.employee)).status).toBe(403);
    expect((await post(`/deposits/${id}/release`)).status).toBe(200);
    expect(await f.owed(sale)).toBe('500.00');
    const requestId = randomUUID(), use = { salesOrderId: sale.id, requestId };
    expect((await post(`/deposits/${id}/use`, use, f.employee)).status).toBe(200);
    expect((await post(`/deposits/${id}/use`, use, f.employee)).status).toBe(200);
    expect([await f.owed(sale), await f.uses(id)]).toEqual(['300.00', 1]);
    expect((await post(`/deposits/${(await f.receive('10')).id}/use`, use, f.employee)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('removes a deposit only from the invoice named, and a repeat is harmless', async () => {
    const first = await f.order('CONFIRMED', '500'), second = await f.order('CONFIRMED', '500'), deposit = await f.receive('200', { salesOrderId: first.id });
    expect((await post(`/deposits/${deposit.id}/release`, { salesOrderId: second.id })).body.error.code).toBe('DEPOSIT_CHANGED');
    expect(await f.owed(first)).toBe('300.00');
    for (const released of [1, 0]) {
      const res = await post(`/deposits/${deposit.id}/release`, { salesOrderId: first.id });
      expect([res.status, res.body.data.released.length]).toEqual([200, released]);
    }
    expect(await f.owed(first)).toBe('500.00');
  });

  it('refunds over HTTP only the amount the screen showed', async () => {
    const deposit = await f.receive('200'), { prepaid } = await oldPrepaid('70'), body = { boxId: f.cashUsd.id, requestId: randomUUID() };
    expect((await post(`/deposits/${deposit.id}/cancel`, { ...body, refund: '150.00' })).body.error.code).toBe('DEPOSIT_CHANGED');
    expect((await post(`/deposits/${deposit.id}/cancel`, { ...body, refund: (await row(deposit.id)).refund.USD })).status).toBe(200);
    const old = { boxIds: { USD: f.cashUsd.id }, requestId: randomUUID() };
    expect((await post(`/deposits/old/${prepaid.id}/cancel`, { ...old, refund: { USD: '60.00' } })).body.error.code).toBe('DEPOSIT_CHANGED');
    expect((await post(`/deposits/old/${prepaid.id}/cancel`, { ...old, refund: { USD: '70.00' } })).status).toBe(200);
  });

  it('hides another branch', async () => {
    const deposit = await f.receive('100');
    expect((await list('status=ALL', f.admin, f.foreignBranch.id)).items).toEqual([]);
    expect((await get('/deposits', f.employee, f.foreignBranch.id)).status).toBe(403);
    expect((await get(`/deposits/invoices?customerId=${f.customerId}`, f.admin, f.foreignBranch.id)).status).toBe(404);
    for (const [action, body] of [['release', {}], ['use', { salesOrderId: randomUUID(), requestId: randomUUID() }], ['cancel', { boxId: f.cashUsd.id, requestId: randomUUID() }]] as const) {
      expect((await post(`/deposits/${deposit.id}/${action}`, body, f.admin, f.foreignBranch.id)).status, action).toBe(404);
    }
  });

  it('asks for a branch before writing in All branches', async () => {
    const deposit = await f.receive('100');
    expect((await list('status=ALL', f.admin, 'all')).items.map(item => item.id)).toContain(deposit.id);
    const res = await post(`/deposits/${deposit.id}/cancel`, { boxId: f.cashUsd.id, requestId: randomUUID() }, f.admin, 'all');
    expect([res.status, res.body.error.code]).toEqual([409, 'BRANCH_SELECTION_REQUIRED']);
  });
});
