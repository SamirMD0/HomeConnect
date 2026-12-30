import { Prisma, Role, ServiceJobStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { repository, writeAudit, verify, tx } = vi.hoisted(() => {
  const transaction = {
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
    supplier: { findFirst: vi.fn() },
    customer: { findFirst: vi.fn() },
    product: { findFirst: vi.fn() },
  };
  return { repository: { findById: vi.fn(), update: vi.fn() }, writeAudit: vi.fn(), verify: vi.fn(), tx: transaction };
});

vi.mock('./service-jobs.repository', () => ({ ServiceJobsRepository: repository }));
vi.mock('../audit/service-audit', () => ({ writeServiceAudit: writeAudit }));
vi.mock('../audit/service-audit.repository', () => ({ ServiceAuditRepository: { list: vi.fn() } }));
vi.mock('../../../lib/admin-verification', () => ({ verifyAdminPassword: verify }));
vi.mock('../../financial/infrastructure/transaction', () => ({ runFinancialTransaction: (operation: (client: unknown) => unknown) => operation(tx) }));
vi.mock('../../../lib/prisma', () => ({ prisma: {}, transactionModel: {}, activityLogModel: {} }));

const createIn = vi.hoisted(() => vi.fn());
vi.mock('../../suppliers/transactions/supplier-transactions.service', () => ({ SupplierTransactionsService: { createIn } }));

import { ServiceJobsService } from './service-jobs.service';
const phase3bScope = { mode: 'all' as const, branchIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] };
vi.mock('../../branches/parent-branch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../branches/parent-branch')>()),
  assertRecordInScope: vi.fn().mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
}));


const admin = { userId: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN, username: 'admin' };
const employee = { ...admin, userId: '22222222-2222-4222-8222-222222222222', role: Role.EMPLOYEE };
const context = { requestId: 'request-1', ipAddress: '127.0.0.1' };
const jobId = '33333333-3333-4333-8333-333333333333';

const jobOf = (overrides: Record<string, unknown> = {}) => ({
  id: jobId, jobNumber: 'SV-2026-0001',
  customerId: '44444444-4444-4444-8444-444444444444', productId: null,
  manualProductName: 'مروحة', manualProductModel: null, manualProductBrand: null, manualProductNotes: null,
  requestType: 'WORKSHOP_DROP_OFF', issueDescription: 'Does not start', requestedPartName: null,
  routingDecision: null, companyName: null, sentToCompanyDate: null, receivedFromCompanyDate: null,
  warrantyStatus: 'NOT_APPLICABLE', warrantyNotes: null, warrantyProvider: null, warrantyExpiresAt: null,
  estimatedPrice: null, finalPrice: null, priceNotes: null,
  serviceCreatedDate: new Date('2026-08-01T00:00:00Z'), homeVisitScheduledDate: null, returnedToCustomerDate: null,
  status: ServiceJobStatus.RECEIVED, notes: null, completedAt: null,
  cancelledAt: null, cancelledById: null, cancelledReason: null,
  createdById: admin.userId, updatedById: null,
  createdAt: new Date('2026-08-01T00:00:00Z'), updatedAt: new Date('2026-08-01T00:00:00Z'),
  customer: null, product: null, createdBy: { fullName: 'Admin User', username: 'admin' }, updatedBy: null,
  ...overrides,
});

const lastAudit = () => writeAudit.mock.calls.at(-1)?.[0];

describe('service job security and audit policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.user.findUnique.mockResolvedValue({ fullName: 'Admin User', username: 'admin' });
    tx.customer.findFirst.mockResolvedValue({ id: '44444444-4444-4444-8444-444444444444' });
    tx.product.findFirst.mockResolvedValue(null);
    const existing = jobOf();
    repository.findById.mockResolvedValue(existing);
    repository.update.mockImplementation((_id: string, data: Record<string, unknown>) => Promise.resolve({ ...existing, ...data }));
  });

  // The regression this whole checkpoint hinges on: before v1.8.1 a non-sensitive
  // update wrote NO audit row at all, so relaxing the branch naively would have
  // removed audit coverage instead of only removing friction.
  it('writes an audit row for a NON-sensitive update', async () => {
    await ServiceJobsService.update(jobId, { notes: 'Left at the counter' }, employee, context, phase3bScope);
    expect(writeAudit).toHaveBeenCalledTimes(1);
    expect(lastAudit()).toMatchObject({
      recordType: 'SERVICE_JOB', recordId: jobId, serviceJobId: jobId, action: 'UPDATE_DETAILS',
      changedById: employee.userId, changedByName: 'Admin User', changedByUsername: 'admin',
      reason: 'Service job updated / تم تحديث طلب الصيانة',
      beforeValues: { notes: null }, afterValues: { notes: 'Left at the counter' },
    });
  });

  it('lets staff correct the quantity, and writes the old and new one in the history', async () => {
    repository.findById.mockResolvedValue(jobOf({ quantity: 1 }));
    repository.update.mockResolvedValue(jobOf({ quantity: 3 }));
    await ServiceJobsService.update(jobId, { quantity: 3 }, employee, context, phase3bScope);
    expect(repository.update.mock.calls.at(-1)![1]).toMatchObject({ quantity: 3 });
    expect(lastAudit()).toMatchObject({ beforeValues: { quantity: 1 }, afterValues: { quantity: 3 } });
  });

  it('writes an audit row for a sensitive admin update, with no password', async () => {
    await ServiceJobsService.update(jobId, { finalPrice: '75.00' }, admin, context, phase3bScope);
    expect(writeAudit).toHaveBeenCalledTimes(1);
    expect(lastAudit()).toMatchObject({ action: 'CHANGE_PRICE', reason: 'Service job pricing updated / تم تحديث تسعير طلب الصيانة' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('derives the reason from the audit action', async () => {
    await ServiceJobsService.update(jobId, { warrantyStatus: 'UNDER_WARRANTY' }, admin, context, phase3bScope);
    expect(lastAudit()).toMatchObject({ action: 'CHANGE_WARRANTY', reason: 'Service job warranty updated / تم تحديث ضمان طلب الصيانة' });

    await ServiceJobsService.update(jobId, { routingDecision: 'WORKSHOP' }, admin, context, phase3bScope);
    expect(lastAudit()).toMatchObject({ action: 'CHANGE_ROUTING', reason: 'Service job routing updated / تم تحديث توجيه طلب الصيانة' });
  });

  it('keeps sensitive fields admin-only', async () => {
    await expect(ServiceJobsService.update(jobId, { finalPrice: '75.00' }, employee, context, phase3bScope)).rejects.toThrow();
    expect(repository.update).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
  });

  it('still lets an employee edit the non-sensitive fields they could edit before', async () => {
    await ServiceJobsService.update(jobId, { notes: 'Left at the counter' }, employee, context, phase3bScope);
    await ServiceJobsService.update(jobId, { requestedPartName: 'Motor' }, employee, context, phase3bScope);
    expect(repository.update).toHaveBeenCalledTimes(2);
    expect(writeAudit).toHaveBeenCalledTimes(2);
  });

  it('audits a routine forward status change made by an employee, with no password', async () => {
    await ServiceJobsService.changeStatus(jobId, { status: ServiceJobStatus.INSPECTION_PENDING }, employee, context);
    expect(lastAudit()).toMatchObject({
      action: 'CHANGE_STATUS',
      reason: 'Status changed from RECEIVED to INSPECTION_PENDING / تم تغيير الحالة من RECEIVED إلى INSPECTION_PENDING',
      beforeValues: { status: 'RECEIVED' }, afterValues: { status: 'INSPECTION_PENDING' },
    });
    expect(verify).not.toHaveBeenCalled();
  });

  it('keeps non-routine status changes admin-only but password-free', async () => {
    repository.findById.mockResolvedValue(jobOf({ status: ServiceJobStatus.READY_FOR_PICKUP }));
    const backwards = { status: ServiceJobStatus.INSPECTION_PENDING };
    await expect(ServiceJobsService.changeStatus(jobId, backwards, employee, context)).rejects.toThrow();

    await ServiceJobsService.changeStatus(jobId, backwards, admin, context);
    expect(lastAudit()).toMatchObject({ action: 'CHANGE_STATUS' });
    expect(verify).not.toHaveBeenCalled();
  });

  it.each([['EMPLOYEE', Role.EMPLOYEE], ['ACCOUNTANT', Role.ACCOUNTANT]])('lets an %s hand back a job that is ready for pickup, dated and audited', async (_name, role) => {
    const staff = { ...employee, role };
    repository.findById.mockResolvedValue(jobOf({ status: ServiceJobStatus.READY_FOR_PICKUP }));
    await ServiceJobsService.changeStatus(jobId, { status: ServiceJobStatus.DELIVERED_TO_CUSTOMER, returnedToCustomerDate: '2026-12-14' }, staff, context);
    expect(repository.update).toHaveBeenCalledWith(jobId, expect.objectContaining({
      status: 'DELIVERED_TO_CUSTOMER', returnedToCustomerDate: expect.any(Date), completedAt: expect.any(Date), updatedById: staff.userId,
    }), expect.anything());
    expect(repository.update.mock.calls.at(-1)![1]).not.toHaveProperty('finalPrice');
    expect(lastAudit()).toMatchObject({ action: 'CHANGE_STATUS', changedById: staff.userId,
      beforeValues: { status: 'READY_FOR_PICKUP' }, afterValues: { status: 'DELIVERED_TO_CUSTOMER' } });
  });

  it('keeps every other final move, cancel, reopen and the final price admin-only for staff', async () => {
    repository.findById.mockResolvedValue(jobOf({ status: ServiceJobStatus.READY_FOR_PICKUP }));
    for (const status of [ServiceJobStatus.PRODUCT_EXCHANGE, ServiceJobStatus.NOT_REPAIRABLE])
      await expect(ServiceJobsService.changeStatus(jobId, { status, returnedToCustomerDate: '2026-12-14' }, employee, context)).rejects.toThrow();
    repository.findById.mockResolvedValue(jobOf({ status: ServiceJobStatus.IN_WORKSHOP_REPAIR }));
    await expect(ServiceJobsService.changeStatus(jobId, { status: ServiceJobStatus.DELIVERED_TO_CUSTOMER, returnedToCustomerDate: '2026-12-14' }, employee, context)).rejects.toThrow();
    await expect(ServiceJobsService.cancel(jobId, { reason: 'Customer cancelled job' }, employee, context)).rejects.toThrow();
    repository.findById.mockResolvedValue(jobOf({ status: ServiceJobStatus.DELIVERED_TO_CUSTOMER }));
    await expect(ServiceJobsService.reopen(jobId, { status: ServiceJobStatus.RECEIVED, reason: 'Reopened by request' }, employee, context)).rejects.toThrow();
    await expect(ServiceJobsService.update(jobId, { finalPrice: '30.00' }, employee, context, phase3bScope)).rejects.toThrow();
    expect(repository.update).not.toHaveBeenCalled();
  });

  describe('who repairs it, which supplier, what it costs', () => {
    const repairById = '55555555-5555-4555-8555-555555555555';
    const supplierId = '66666666-6666-4666-8666-666666666666';
    const saved = () => repository.update.mock.calls.at(-1)![1];

    it('records the admin who takes a workshop repair, and refuses anybody else', async () => {
      tx.user.findFirst.mockResolvedValueOnce(null);
      await expect(ServiceJobsService.changeStatus(jobId, { status: 'IN_WORKSHOP_REPAIR', repairById }, employee, context)).rejects.toThrow('active admin');
      expect(repository.update).not.toHaveBeenCalled();
      tx.user.findFirst.mockResolvedValue({ id: repairById });
      await ServiceJobsService.changeStatus(jobId, { status: 'IN_WORKSHOP_REPAIR', repairById }, employee, context);
      expect(tx.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: repairById, role: 'ADMIN', isActive: true, deletedAt: null } }));
      expect(saved()).toMatchObject({ repairById, routingDecision: 'WORKSHOP' });
    });

    it("links a warranty repair to a supplier of the job's branch only", async () => {
      repository.findById.mockResolvedValue(jobOf({ branchId: 'branch-a', warrantyStatus: 'UNKNOWN' }));
      const sent = { status: ServiceJobStatus.SENT_TO_COMPANY, sentToCompanyDate: '2026-08-02', warrantyStatus: 'UNDER_WARRANTY' as const, supplierId };
      tx.supplier.findFirst.mockResolvedValueOnce(null);
      await expect(ServiceJobsService.changeStatus(jobId, sent, employee, context)).rejects.toThrow('supplier of this branch');
      tx.supplier.findFirst.mockResolvedValue({ id: supplierId, name: 'Beko Lebanon' });
      await ServiceJobsService.changeStatus(jobId, sent, employee, context);
      expect(tx.supplier.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: supplierId, branchId: 'branch-a', isActive: true } }));
      expect(saved()).toMatchObject({ supplierId, companyName: 'Beko Lebanon', routingDecision: 'COMPANY', warrantyStatus: 'UNDER_WARRANTY' });
      expect(lastAudit().afterValues).toMatchObject({ companyName: 'Beko Lebanon', warrantyStatus: 'UNDER_WARRANTY' });
    });

    it('takes the cost of a paid repair; only an admin changes one already given', async () => {
      repository.findById.mockResolvedValue(jobOf({ warrantyStatus: 'UNKNOWN' }));
      const paid = { status: ServiceJobStatus.SENT_TO_COMPANY, sentToCompanyDate: '2026-08-02', warrantyStatus: 'NO_WARRANTY' as const, estimatedPrice: '25.5' };
      await ServiceJobsService.changeStatus(jobId, paid, employee, context);
      expect(String(saved().estimatedPrice)).toBe('25.5');
      expect(String(saved().baseEstimatedPrice)).toBe('25.5');
      repository.update.mockClear();
      repository.findById.mockResolvedValue(jobOf({ warrantyStatus: 'NO_WARRANTY', estimatedPrice: new Prisma.Decimal('30.00') }));
      await expect(ServiceJobsService.changeStatus(jobId, paid, employee, context)).rejects.toThrow();
      expect(repository.update).not.toHaveBeenCalled();
      await ServiceJobsService.changeStatus(jobId, { ...paid, estimatedPrice: '30' }, employee, context);
      expect(saved()).not.toHaveProperty('estimatedPrice');
    });

    it('still takes the status alone, as phones send it', async () => {
      await ServiceJobsService.changeStatus(jobId, { status: 'IN_WORKSHOP_REPAIR' }, employee, context);
      expect(saved()).not.toHaveProperty('repairById');
      expect(tx.user.findFirst).not.toHaveBeenCalled();
    });

    it('returns the product to the company with a debit note in its account, in the same save', async () => {
      const back = { status: ServiceJobStatus.RETURNED_TO_COMPANY, returnedToCompanyDate: '2026-08-05', supplierId, returnAmount: '40.50' };
      repository.findById.mockResolvedValue(jobOf({ branchId: 'branch-a', quantity: 2, serialNumber: 'SN9', manualProductName: 'Fridge', manualProductModel: 'RT38' }));
      tx.supplier.findFirst.mockResolvedValue({ id: supplierId, name: 'Beko Lebanon' });
      createIn.mockResolvedValue({ id: 'note-1' });
      await expect(ServiceJobsService.changeStatus(jobId, back, employee, context)).rejects.toThrow();
      expect(createIn).not.toHaveBeenCalled();
      await ServiceJobsService.changeStatus(jobId, back, admin, context);
      expect(createIn).toHaveBeenCalledWith(tx, supplierId, {
        type: 'SUPPLIER_CREDIT', amount: '40.50', currency: 'USD', transactionDate: '2026-08-05',
        description: 'Debit note: returned 2 × Fridge RT38', reference: 'SV-2026-0001', notes: 'Serial number: SN9',
      }, admin, context, { mode: 'single', branchIds: ['branch-a'] });
      expect(saved()).toMatchObject({ status: 'RETURNED_TO_COMPANY', supplierId, returnNoteId: 'note-1', returnedToCompanyDate: new Date('2026-08-05T00:00:00Z') });
      expect(saved()).not.toHaveProperty('completedAt');
    });

    it('writes no second debit note while one stands, asks for what is missing, and refuses a day before the job', async () => {
      const back = { status: ServiceJobStatus.RETURNED_TO_COMPANY, returnedToCompanyDate: '2026-08-05' };
      await expect(ServiceJobsService.changeStatus(jobId, back, admin, context)).rejects.toThrow('Choose the supplier');
      repository.findById.mockResolvedValue(jobOf({ supplierId }));
      await expect(ServiceJobsService.changeStatus(jobId, back, admin, context)).rejects.toThrow('amount of the debit note');
      await expect(ServiceJobsService.changeStatus(jobId, { ...back, returnedToCompanyDate: '2026-07-01' }, admin, context)).rejects.toThrow('earlier');
      const note = { id: 'note-1', supplierId, amount: new Prisma.Decimal('40.00'), currency: 'USD', status: 'ACTIVE' };
      repository.findById.mockResolvedValue(jobOf({ supplierId, returnNote: note }));
      await expect(ServiceJobsService.changeStatus(jobId, { ...back, returnAmount: '10' }, admin, context)).rejects.toThrow('already has a debit note');
      await ServiceJobsService.changeStatus(jobId, back, admin, context);
      expect(createIn).not.toHaveBeenCalled();
      expect(saved()).not.toHaveProperty('returnNoteId');
    });

    it('sends a job again after it came back: the old dates give way and stay in the history', async () => {
      repository.findById.mockResolvedValue(jobOf({
        status: ServiceJobStatus.INSPECTION_PENDING, sentToCompanyDate: new Date('2026-08-02T00:00:00Z'),
        receivedFromCompanyDate: new Date('2026-08-05T00:00:00Z'), returnedToCustomerDate: new Date('2026-08-06T00:00:00Z'),
      }));
      await ServiceJobsService.changeStatus(jobId, { status: 'SENT_TO_COMPANY', sentToCompanyDate: '2026-08-10' }, employee, context);
      expect(saved()).toMatchObject({ sentToCompanyDate: new Date('2026-08-10T00:00:00Z'), receivedFromCompanyDate: null, returnedToCustomerDate: null });
      expect(lastAudit().beforeValues).toMatchObject({ receivedFromCompanyDate: '2026-08-05', returnedToCustomerDate: '2026-08-06' });
    });
  });

  it('cancels and reopens without a password, keeping a typed reason', async () => {
    await ServiceJobsService.cancel(jobId, { reason: 'Customer cancelled job', accountPassword: 'secret' }, admin, context);
    expect(verify).not.toHaveBeenCalled();
    expect(lastAudit()).toMatchObject({ action: 'CANCEL', reason: 'Customer cancelled job' });

    repository.findById.mockResolvedValue(jobOf({ status: ServiceJobStatus.CANCELLED }));
    await ServiceJobsService.reopen(jobId, { status: ServiceJobStatus.RECEIVED, reason: 'Reopened by request', accountPassword: 'secret' }, admin, context);
    expect(verify).not.toHaveBeenCalled();
    expect(lastAudit()).toMatchObject({ action: 'REOPEN', reason: 'Reopened by request' });
  });
});
