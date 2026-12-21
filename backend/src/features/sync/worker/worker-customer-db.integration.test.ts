import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../app';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../../test/treasury-fixture';
import { CustomersService } from '../../../services/customers.service';
import { applyAction, applyClaimedActions, type ClaimedAction } from './worker-actions';

vi.unmock('../../../lib/user-session-status');

/**
 * Quick add of a customer from the phone (New repair, New sale), through the PC's real
 * HTTP routes: the same phone digits in the branch are the same customer, never a duplicate.
 */
describe.runIf(treasuryDbEnabled)('customer.create quick add through real PC HTTP on a test database', () => {
  let f: TreasuryFixture;
  let server: Server | undefined;
  const actionIds: string[] = [];
  const savedPort = process.env.PORT;
  const outcomes = new Map<string, { status: string; result: Record<string, unknown> }>();
  const relay = { request: async (path: string, result?: unknown) => {
    const id = /\/outbox\/([^/]+)\/result$/.exec(path)?.[1];
    if (id) outcomes.set(id, result as { status: string; result: Record<string, unknown> });
    return {} as never;
  } };
  const action = (type: string, payload: unknown, user = f.employee, branchId = f.branch.id): ClaimedAction => {
    const id = randomUUID(); actionIds.push(id);
    return { id, type, payload, userId: user.id, branchId, attempts: 1, hasBlob: false, receivedAt: new Date().toISOString() };
  };
  const apply = async (claimed: ClaimedAction) => { await applyAction(claimed, relay, Date.now() + 30000); return outcomes.get(claimed.id); };
  const token = (user: { id: string; role: string }) => jwt.sign({ userId: user.id, role: user.role }, process.env.JWT_SECRET!);
  const post = (body: object, user: { id: string; role: string } = f.employee, branchId = f.branch.id) =>
    request(app).post('/api/v1/customers').set('Authorization', `Bearer ${token(user)}`).set('X-Branch-Scope', branchId).send(body);
  const customersWith = (digits: string, branchId = f.branch.id) =>
    f.db.$queryRaw<Array<{ id: string }>>`SELECT id FROM customers WHERE "branchId" = ${branchId}::uuid AND hc_phone_normalize(phone) = ${digits}`;
  const job = { manualProductName: 'Synthetic fridge', issueDescription: 'Does not cool', requestType: 'WORKSHOP_DROP_OFF' };

  beforeEach(async () => {
    f = await treasuryFixture();
    outcomes.clear();
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    process.env.PORT = String((server.address() as { port: number }).port);
  }, 60000);
  afterEach(async () => {
    if (server) { await new Promise<void>((resolve, reject) => server!.close((error) => (error ? reject(error) : resolve()))); server = undefined; }
    if (savedPort === undefined) delete process.env.PORT; else process.env.PORT = savedPort;
    const branchIds = [f.branch.id, f.foreignBranch.id];
    const jobs = await f.db.serviceJob.findMany({ where: { branchId: { in: branchIds } }, select: { id: true } });
    await f.db.serviceAudit.deleteMany({ where: { serviceJobId: { in: jobs.map((row) => row.id) } } });
    await f.db.serviceJob.deleteMany({ where: { branchId: { in: branchIds } } });
    const customers = await f.db.customer.findMany({ where: { branchId: { in: branchIds } }, select: { id: true } });
    await f.db.syncChange.deleteMany({ where: { entityId: { in: [...customers.map((row) => row.id), ...jobs.map((row) => row.id)] } } });
    await f.db.syncAppliedAction.deleteMany({ where: { actionId: { in: actionIds.splice(0) } } });
    await f.close();
  }, 60000);

  it('staff create a customer in the phone branch; it syncs to phones; a replay is the same customer', async () => {
    const add = action('customer.create', { name: 'Rami Haddad', phone: '03 123 456', address: 'Tripoli' });
    const outcome = await apply(add);
    expect(outcome).toMatchObject({ status: 'applied', result: { name: 'Rami Haddad', phone: '03 123 456', matched: false } });
    const created = await f.db.customer.findUniqueOrThrow({ where: { id: outcome!.result.id as string } });
    expect(created).toMatchObject({ branchId: f.branch.id, address: 'Tripoli', createdBy: f.employee.id, creditLimit: null });
    // The record reaches the phones through the sync feed.
    expect(await f.db.syncChange.count({ where: { entity: 'customer', entityId: created.id } })).toBeGreaterThan(0);
    // The bell tells the phone user.
    expect(await f.db.userNotification.count({ where: { userId: f.employee.id, entityId: add.id } })).toBe(1);

    // The worker lost the answer and the PC is asked again: no second customer.
    await f.db.syncAppliedAction.delete({ where: { actionId: add.id } });
    outcomes.clear();
    expect(await apply(add)).toMatchObject({ status: 'applied', result: { id: created.id, matched: true } });
    expect(await customersWith('03123456')).toHaveLength(1);
  }, 60000);

  it('the same digits, typed another way, answer the existing customer; another branch has its own', async () => {
    const existing = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Rami Haddad', phone: '03-123-456', createdBy: f.admin.id } });
    const outcome = await apply(action('customer.create', { name: 'Rami H.', phone: '03 123456' }));
    expect(outcome).toMatchObject({ status: 'applied', result: { id: existing.id, name: 'Rami Haddad', phone: '03-123-456', matched: true } });
    expect(await customersWith('03123456')).toHaveLength(1);
    // Customers belong to a branch: the same number in the other branch is a new customer there.
    const other = await apply(action('customer.create', { name: 'Rami Haddad', phone: '03123456' }, f.admin, f.foreignBranch.id));
    expect(other).toMatchObject({ status: 'applied', result: { matched: false } });
    expect(other!.result.id).not.toBe(existing.id);
  }, 60000);

  it('two phones that queued the same number offline get one customer, in one batch or at the same moment', async () => {
    const first = action('customer.create', { name: 'Nour Saleh', phone: '70 111 222' });
    const second = action('customer.create', { name: 'Nour S', phone: '+70-111-222' }, f.accountant);
    await applyClaimedActions({ request: async (path: string, result?: unknown) => (path === '/outbox/claim' ? [first, second] : relay.request(path, result)) },
      Date.now() + 30000);
    expect(outcomes.get(first.id)).toMatchObject({ status: 'applied', result: { matched: false } });
    expect(outcomes.get(second.id)).toMatchObject({ status: 'applied', result: { id: outcomes.get(first.id)!.result.id, matched: true } });
    expect(await customersWith('70111222')).toHaveLength(1);

    // At the same moment (a LAN phone and the worker): the lock makes them meet the same row.
    const both = await Promise.all(['71 000 001', '71000001', '71-000-001'].map((phone, index) =>
      CustomersService.createOrMatchCustomer({ name: `Same number ${index}`, phone, createdBy: f.employee.id }, f.scope)));
    expect(new Set(both.map((row) => row.id)).size).toBe(1);
    expect(both.filter((row) => !row.matched)).toHaveLength(1);
    expect(await customersWith('71000001')).toHaveLength(1);
  }, 60000);

  it('a repair for a quick-added customer opens on the customer the PC created or matched', async () => {
    const existing = await f.db.customer.create({ data: { branchId: f.branch.id, name: 'Maya', phone: '76 555 444', createdBy: f.admin.id } });
    const add = action('customer.create', { name: 'Maya K', phone: '76555444' });
    const repair = action('service_job.create', { ...job, customerActionId: add.id });
    // The repair reaches the PC first: it waits, nothing is written.
    expect(await apply(repair)).toBeUndefined();
    expect(await f.db.serviceJob.count({ where: { branchId: f.branch.id } })).toBe(0);
    await apply(add);
    expect(await apply(repair)).toMatchObject({ status: 'applied' });
    const opened = await f.db.serviceJob.findFirstOrThrow({ where: { branchId: f.branch.id } });
    expect(opened).toMatchObject({ customerId: existing.id, idempotencyKey: repair.id, status: 'RECEIVED' });
  }, 60000);

  it('a refused customer refuses its repair with a clear reason, and nothing is written', async () => {
    const add = action('customer.create', { name: 'Bad <b>', phone: '76 999 888' });
    const added = await apply(add);
    expect(added).toMatchObject({ status: 'refused' });
    const repair = action('service_job.create', { ...job, customerActionId: add.id });
    expect(await apply(repair)).toEqual({ status: 'refused', result: { code: 'PARENT_REFUSED',
      message: 'The shop PC refused the new customer, so this repair was not saved. Add the customer again, then redo the repair.' } });
    expect(await f.db.serviceJob.count({ where: { branchId: f.branch.id } })).toBe(0);
    // The bell says both were refused.
    const notes = await f.db.userNotification.findMany({ where: { userId: f.employee.id }, select: { kind: true, title: true } });
    expect(notes).toEqual(expect.arrayContaining([
      { kind: 'ACTION_REFUSED', title: 'New customer Bad <b>: refused by the PC' },
      { kind: 'ACTION_REFUSED', title: 'New repair job Synthetic fridge: refused by the PC' },
    ]));
  }, 60000);

  it('on the shop Wi-Fi the phone asks the same route: 201 new, 200 matched; the desktop keeps refusing a duplicate', async () => {
    const created = await post({ name: 'Hadi', phone: '81 200 300', matchPhone: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data).toMatchObject({ name: 'Hadi', matched: false, branchId: f.branch.id });
    const again = await post({ name: 'Hadi again', phone: '81-200-300', matchPhone: true }, f.accountant);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ id: created.body.data.id, name: 'Hadi', matched: true });
    // A credit limit is the PC's to set: ignored on the quick add.
    const limited = await post({ name: 'Limit', phone: '81 999 000', creditLimit: '500', matchPhone: true });
    expect(limited.status).toBe(201);
    expect(limited.body.data.creditLimit).toBeNull();
    // Too few digits cannot be matched.
    expect((await post({ name: 'Short', phone: 'ab-1234', matchPhone: true })).status).toBe(400);
    // The desktop's own create (no matchPhone) is unchanged: the same phone is refused.
    expect((await post({ name: 'Hadi', phone: '81 200 300' }, f.admin)).status).toBe(400);
  }, 60000);
});
