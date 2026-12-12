import { DebtsService } from '../debts/debts.service';
import { PaymentsService } from '../payments/payments.service';
import { randomUUID } from 'crypto';
import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../../lib/prisma';
import { isIsolatedTestDatabase } from '../../../test/database';
import { businessDateToPrisma, todayInBusinessTimezone } from '../domain/business-date';
import { addDays } from './collections.domain';
import { CollectionsService } from './collections.service';
import { collectionsRoutes } from './collections.routes';
import { ReceivablesService } from '../receivables/receivables.service';
import { receivablesQuerySchema } from '../receivables/receivables.validator';
import { ReportRowsService } from '../../reports/rows/report-rows.service';
import { deleteTreasuryRowsFor } from '../../../test/treasury-cleanup';

// Runs with the other financial database suites in test:ci (RUN_COLLECTIONS_DB_TESTS still works locally).
const enabled = process.env.RUN_FINANCIAL_DB_TESTS === '1' || process.env.RUN_COLLECTIONS_DB_TESTS === '1';
if (enabled && !isIsolatedTestDatabase(process.env.DATABASE_URL)) throw new Error('Collections DB tests require a guarded test database');

describe.skipIf(!enabled)('collections persistence, branch scope and API', () => {
  const today = todayInBusinessTimezone();
  const scope = { mode: 'single' as const, branchIds: [] as string[] };
  let userId: string, customerId: string, foreignId: string, foreignBranch: string, debtId: string;
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = { userId, role: String(req.headers['x-test-role'] ?? 'EMPLOYEE') }; req.branchScope = scope; next(); });
  app.use('/collections', collectionsRoutes);
  app.use(((error, _req, res, _next) => res.status(error.statusCode ?? 500).json({ message: error.message })) as ErrorRequestHandler);
  beforeAll(async () => {
    const user = await prisma.user.create({ data: { username: `collections_${randomUUID()}`, fullName: 'Collections tester', password: 'unused', role: 'ADMIN' } }); userId = user.id;
    const branch = await prisma.branch.create({ data: { code: `C_${randomUUID().slice(0, 8)}`, name: 'Collections branch', createdById: userId } }); scope.branchIds = [branch.id];
    foreignBranch = (await prisma.branch.create({ data: { code: `C_${randomUUID().slice(0, 8)}`, name: 'Other branch', createdById: userId } })).id;
    customerId = (await prisma.customer.create({ data: { branchId: branch.id, name: 'Rami', phone: '70123456', createdBy: userId } })).id;
    foreignId = (await prisma.customer.create({ data: { branchId: foreignBranch, name: 'Other customer', phone: '70000000', createdBy: userId } })).id;
    debtId = (await prisma.debt.create({ data: { branchId: branch.id, customerId, createdById: userId, description: 'Fixture', originalAmount: '100.10', baseOriginalAmount: '100.10', dueDate: businessDateToPrisma(addDays(today, -10)) } })).id;
  });
  beforeEach(async () => {
    await prisma.debt.update({ where: { id: debtId }, data: { status: 'UNPAID' } });
    await prisma.paymentPromise.deleteMany({ where: { createdById: userId } });
    await prisma.collectionFollowUp.deleteMany({ where: { createdById: userId } });
    await prisma.paymentAllocation.deleteMany({ where: { payment: { createdById: userId } } });
    await prisma.financialCorrectionAudit.deleteMany({ where: { customerId } });
    await prisma.payment.deleteMany({ where: { createdById: userId } });
  });
  afterAll(async () => {
    if (!userId) return;
    await prisma.paymentPromise.deleteMany({ where: { createdById: userId } });
    await prisma.collectionFollowUp.deleteMany({ where: { createdById: userId } });
    await prisma.paymentAllocation.deleteMany({ where: { payment: { createdById: userId } } });
    await prisma.financialCorrectionAudit.deleteMany({ where: { customerId } });
    await prisma.payment.deleteMany({ where: { createdById: userId } });
    await prisma.debt.deleteMany({ where: { createdById: userId } });
    await prisma.customer.deleteMany({ where: { createdBy: userId } });
    await deleteTreasuryRowsFor(prisma, { branchIds: [...scope.branchIds, foreignBranch], userIds: [userId] });
    await prisma.branch.deleteMany({ where: { id: { in: [...scope.branchIds, foreignBranch] } } });
    await prisma.adminVerificationLog.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
  });
  const logPromise = (amount = '100.10') => CollectionsService.log({ customerId, channel: 'CALL', outcome: 'PROMISED', promise: { amount, date: addDays(today, 7) } }, userId, scope);

  it('replaces the prior OPEN promise, including concurrent logging', async () => {
    await logPromise();
    await Promise.all([logPromise('50.00'), logPromise('60.00')]);
    const promises = await prisma.paymentPromise.findMany({ where: { customerId } });
    expect(promises).toHaveLength(3);
    expect(promises.filter(p => p.status === 'OPEN')).toHaveLength(1);
    expect(promises.filter(p => p.status === 'REPLACED')).toHaveLength(2);
  });
  it('automatically keeps a promise, then reopens it after a void, idempotently', async () => {
    await logPromise();
    const payment = await prisma.payment.create({ data: { customerId, branchId: scope.branchIds[0], createdById: userId, totalAmount: '8958950', baseAmount: '100.10', currency: 'LBP', paymentDate: businessDateToPrisma(today) } });
    await CollectionsService.refreshPromises(scope);
    const kept = await prisma.paymentPromise.findFirstOrThrow({ where: { customerId } });
    expect(kept.status).toBe('KEPT'); expect(kept.paidTowardAmount.toFixed(2)).toBe('100.10');
    await CollectionsService.refreshPromises(scope);
    expect((await prisma.paymentPromise.findUniqueOrThrow({ where: { id: kept.id } })).resolvedOn).toEqual(kept.resolvedOn);
    await prisma.payment.update({ where: { id: payment.id }, data: { voidedAt: new Date() } });
    await CollectionsService.refreshPromises(scope);
    expect((await prisma.paymentPromise.findUniqueOrThrow({ where: { id: kept.id } })).status).toBe('OPEN');
  });
  it('refreshes promises in the actual debt-payment and payment-void flows', async () => {
    await logPromise();
    const user = { userId, role: 'ADMIN' as const };
    await DebtsService.recordDebtPayment(debtId, { amount: '100.10', currency: 'USD', paymentDate: today, paymentMethod: 'CASH' }, user, scope);
    expect((await prisma.paymentPromise.findFirstOrThrow({ where: { customerId } })).status).toBe('KEPT');
    const payment = await prisma.payment.findFirstOrThrow({ where: { customerId } });
    await PaymentsService.voidPayment(payment.id, { reason: 'Test receipt void', sourceScreen: 'CUSTOMER_PROFILE' }, user, scope);
    expect((await prisma.paymentPromise.findFirstOrThrow({ where: { customerId } })).status).toBe('OPEN');
  });
  it('logs a forgotten call late: past promise date, counted payments, and it stays the open promise', async () => {
    await logPromise();
    const call = addDays(today, -6), promised = addDays(today, -2);
    const late = await CollectionsService.log({ customerId, channel: 'CALL', outcome: 'PROMISED', contactedOn: call, promise: { amount: '100.10', date: promised } }, userId, scope);
    expect(late.businessDate).toEqual(businessDateToPrisma(call));
    await prisma.payment.create({ data: { customerId, branchId: scope.branchIds[0], createdById: userId, totalAmount: '100.10', baseAmount: '100.10', currency: 'USD', paymentDate: businessDateToPrisma(addDays(today, -4)) } });
    await CollectionsService.refreshPromises(scope);
    const promises = await prisma.paymentPromise.findMany({ where: { customerId }, orderBy: { createdAt: 'asc' } });
    expect(promises.map(p => p.status).sort()).toEqual(['KEPT', 'REPLACED']);
    expect(promises.find(p => p.status === 'KEPT')?.followUpId).toBe(late.id);
  });
  it('validates late logging dates', async () => {
    const post = (body: Record<string, unknown>) => request(app).post('/collections/follow-ups').set('x-test-role', 'ADMIN').send({ customerId, ...body });
    expect((await post({ outcome: 'NO_ANSWER', contactedOn: addDays(today, 1) })).status).toBe(400);
    expect((await post({ outcome: 'NO_ANSWER', contactedOn: addDays(today, -61) })).status).toBe(400);
    expect((await post({ outcome: 'PROMISED', contactedOn: addDays(today, -3), promise: { amount: '10.00', date: addDays(today, -5) } })).status).toBe(400);
    expect((await post({ outcome: 'PROMISED', promise: { amount: '10.00', date: addDays(today, -1) } })).status).toBe(400);
    expect((await post({ outcome: 'NO_ANSWER', contactedOn: addDays(today, -3) })).status).toBe(200);
  });
  it('never lets collections refresh failure reject a payment success path', async () => {
    const failure = vi.spyOn(CollectionsService, 'refreshPromises').mockRejectedValueOnce(new Error('unavailable'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(CollectionsService.refreshAfterPayment(scope)).resolves.toBeUndefined();
    failure.mockRestore(); consoleError.mockRestore();
  });
  it('supports accountant logging, employee reading and admin-only void without password', async () => {
    const body = { customerId, outcome: 'NO_ANSWER' };
    expect((await request(app).post('/collections/follow-ups').send(body)).status).toBe(403);
    const posted = await request(app).post('/collections/follow-ups').set('x-test-role', 'ACCOUNTANT').send(body);
    expect(posted.status).toBe(200); expect(posted.body.data.channel).toBe('CALL');
    const id = posted.body.data.id;
    expect((await request(app).post(`/collections/follow-ups/${id}/void`).set('x-test-role', 'ACCOUNTANT')).status).toBe(403);
    expect((await request(app).get(`/collections/customers/${customerId}`)).status).toBe(200);
    expect((await request(app).post(`/collections/follow-ups/${id}/void`).set('x-test-role', 'ADMIN').send({})).status).toBe(200);
    expect((await request(app).get(`/collections/customers/${foreignId}`)).status).toBe(404);
    expect((await request(app).post('/collections/follow-ups').set('x-test-role', 'ADMIN').send({ ...body, customerId: foreignId })).status).toBe(404);
  });
  it.each([
    { outcome: 'CALL_BACK' }, { outcome: 'CALL_BACK', callBackOn: '2020-01-01' }, { outcome: 'PROMISED' },
    { outcome: 'PROMISED', promise: { amount: '0', date: today } }, { outcome: 'PROMISED', promise: { amount: '101.00', date: today } },
    { outcome: 'REMINDED', callBackOn: today }, { outcome: 'PROMISED', promise: { amount: '1.00', date: '2026-02-30' } },
  ])('validates %j', async invalid => {
    expect((await request(app).post('/collections/follow-ups').set('x-test-role', 'ACCOUNTANT').send({ customerId, ...invalid })).status).toBe(400);
  });
  it('filters receivables and returns counts across chips before pagination, within branch', async () => {
    const contact = await CollectionsService.log({ customerId, channel: 'CALL', outcome: 'NO_ANSWER' }, userId, scope);
    await prisma.collectionFollowUp.update({ where: { id: contact.id }, data: { businessDate: businessDateToPrisma(addDays(today, -2)), contactedAt: new Date(`${addDays(today, -2)}T10:00:00Z`) } });
    const report = await ReceivablesService.getReceivables(receivablesQuerySchema.parse({ followUp: 'contactToday' }), scope);
    expect(report.items.map(item => item.customer.id)).toEqual([customerId]);
    expect(report.followUpCounts.contactToday).toBe(1); expect(report.followUpCounts.noAnswer).toBe(1);
    expect(report.items[0]).toMatchObject({ followUpReason: 'No answer retry', outstanding: '100.10', openPromise: null });
    const promised = await ReceivablesService.getReceivables(receivablesQuerySchema.parse({ followUp: 'promised' }), scope);
    expect(promised.items).toEqual([]); expect(promised.followUpCounts.contactToday).toBe(1);
    expect((await ReceivablesService.getReceivables(receivablesQuerySchema.parse({}), { mode: 'single', branchIds: [foreignBranch] })).followUpCounts.contactToday).toBe(0);
  });
  it('keeps a current-month future promise open instead of predicting a broken promise', async () => {
    await logPromise();
    const date = new Date(`${today}T12:00:00Z`);
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    const report = await CollectionsService.monthlyReport(`${today.slice(0, 7)}-01`, last, scope);
    expect(report.rows[0].status).toContain('Promised $100.10');
    expect(report.rows[0].broken).toBe(0);
  });
  it('reconstructs last month independently of this month’s follow-ups and current promise status', async () => {
    const follow = await CollectionsService.log({ customerId, channel: 'CALL', outcome: 'PROMISED', promise: { amount: '40.00', date: addDays(today, 7) } }, userId, scope);
    await prisma.collectionFollowUp.update({ where: { id: follow.id }, data: { businessDate: new Date('2026-11-01'), contactedAt: new Date('2026-11-01T10:00:00Z') } });
    await prisma.paymentPromise.updateMany({ where: { followUpId: follow.id }, data: { createdAt: new Date('2026-11-01T10:00:00Z'), promisedDate: new Date('2026-11-15'), status: 'BROKEN', resolvedOn: new Date('2026-11-16') } });
    await logPromise('20.00');
    const report = await CollectionsService.monthlyReport('2026-11-01', '2026-11-30', scope);
    expect(report.rows[0]).toMatchObject({ contacts: 1, promised: '40.00', kept: '0.00', broken: 1, status: 'Broke promise · 2026-11-15' });
  });
  it('returns monthly rows, exact summaries and the agreed CSV columns', async () => {
    await logPromise();
    await prisma.payment.create({ data: { customerId, branchId: scope.branchIds[0], createdById: userId, totalAmount: '100.10', baseAmount: '100.10', paymentDate: businessDateToPrisma(today) } });
    const query = { period: 'custom' as const, from: `${today.slice(0, 7)}-01`, to: today };
    const report = await ReportRowsService.get('collections-follow-up', query, {}, scope);
    expect(report.data.rows).toHaveLength(1);
    expect(report.data.rows[0]).toMatchObject({ contacts: 1, noAnswer: 0, promised: '100.10', kept: '100.10', broken: 0, collected: '100.10', status: 'Promise kept' });
    expect(report.data.summary).toEqual({ customersContacted: 1, promisedAmount: '100.10', keptAmount: '100.10', brokePromise: 0, unreachable: 0 });
    const csv = await ReportRowsService.exportCsv('collections-follow-up', query, {}, scope);
    expect(csv.csv.replace('\uFEFF', '').split('\r\n')[0]).toBe('Branch,Customer,Phone,Contacts,No answer,Promised,Kept,Broken,Collected,Status at month end');
  });
});
