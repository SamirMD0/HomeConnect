import { Prisma, ServiceAuditAction, type ServiceJobStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import type { BranchScope } from '../branches/branch-scope';
import { assertRecordInScope } from '../branches/parent-branch';
import { TERMINAL_SERVICE_STATUSES, isTerminalServiceStatus } from '../service/domain/service-status';
import { ServiceJobsService } from '../service/service-jobs/service-jobs.service';
import { serviceJobPhotoCounts } from '../service/service-jobs/service-job-photos';

/** A phone keeps closed service jobs for this many days after they closed; open jobs always. */
export const SERVICE_JOB_DAYS = 90;
export const serviceJobCutoff = (now = new Date()) => new Date(now.getTime() - SERVICE_JOB_DAYS * 86400000);

/**
 * When a job closed: delivered, exchanged or not repairable set completedAt;
 * cancelled sets cancelledAt. Older rows without either fall back to updatedAt.
 * The migration's rename trigger uses the same COALESCE.
 */
export const serviceJobClosedAt = (job: { completedAt: Date | null; cancelledAt: Date | null; updatedAt: Date }) =>
  job.completedAt ?? job.cancelledAt ?? job.updatedAt;

/** Closed jobs whose closing time falls in [from, to): the same COALESCE, spelled for Prisma. */
/** Closed jobs from `from` (and before `to`, when given: Postgres refuses a far-future sentinel date). */
export function closedBetween(from: Date, to?: Date): Prisma.ServiceJobWhereInput {
  const range = to ? { gte: from, lt: to } : { gte: from };
  return { status: { in: [...TERMINAL_SERVICE_STATUSES] }, OR: [
    { completedAt: range },
    { completedAt: null, cancelledAt: range },
    { completedAt: null, cancelledAt: null, updatedAt: range },
  ] };
}

/** Which jobs a snapshot copies: every open job, and jobs closed since the cutoff. The live feed sends every change. */
export const serviceJobSnapshotWhere = (now = new Date()): Prisma.ServiceJobWhereInput => ({ OR: [
  { status: { notIn: [...TERMINAL_SERVICE_STATUSES] } },
  closedBetween(serviceJobCutoff(now)),
] });

const STATUS_ACTIONS = [ServiceAuditAction.CREATE, ServiceAuditAction.CHANGE_STATUS, ServiceAuditAction.CANCEL, ServiceAuditAction.REOPEN];

/**
 * A service job as the PC's job page reads it (`ServiceJobsService.get`), trimmed
 * for the phone. Every branch user may open a job on the PC, so the record has no
 * minRole. The estimate and final charge are what the customer is asked to pay
 * (shown to every role on the PC; only admins may change them), not costs: the PC
 * keeps no parts cost on a job. Photos stay on the PC: only how many per stage.
 */
export async function loadServiceJob(id: string, scope: BranchScope, now = new Date()) {
  await assertRecordInScope('serviceJob', id, scope);
  const job = await ServiceJobsService.get(id);
  if (isTerminalServiceStatus(job.status) && serviceJobClosedAt(job) < serviceJobCutoff(now)) return null;
  const [photos, last] = await Promise.all([
    serviceJobPhotoCounts(id),
    prisma.serviceAudit.findFirst({
      where: { serviceJobId: id, action: { in: STATUS_ACTIONS } },
      orderBy: { changedAt: 'desc' }, select: { action: true, afterValues: true, changedAt: true, changedByName: true },
    }),
  ]);
  const lastStatus = (last?.afterValues as { status?: ServiceJobStatus } | null)?.status ?? job.status;
  return {
    id: job.id, branchId: job.branchId, jobNumber: job.jobNumber,
    customer: { id: job.customer.id, name: job.customer.name, phone: job.customer.phone },
    product: job.product ? { id: job.product.id, name: job.product.name, model: job.product.model, brand: job.product.brand, barcode: job.product.barcode } : null,
    manualProduct: job.manualProductName ? { name: job.manualProductName, model: job.manualProductModel, brand: job.manualProductBrand, notes: job.manualProductNotes } : null,
    quantity: job.quantity, serialNumber: job.serialNumber, issueDescription: job.issueDescription, accessoriesReceived: job.accessoriesReceived,
    requestType: job.requestType, requestedPartName: job.requestedPartName,
    routingDecision: job.routingDecision, companyName: job.companyName,
    // Names only, for the job page and the phone's status page.
    repairBy: job.repairBy ? { id: job.repairBy.id, fullName: job.repairBy.fullName } : null,
    supplier: job.supplier ? { id: job.supplier.id, name: job.supplier.name } : null,
    status: job.status,
    warrantyStatus: job.warrantyStatus, warrantyProvider: job.warrantyProvider, warrantyExpiresAt: job.warrantyExpiresAt,
    estimatedPrice: job.estimatedPrice, finalPrice: job.finalPrice, currency: job.currency,
    notes: job.notes,
    serviceCreatedDate: job.serviceCreatedDate, homeVisitScheduledDate: job.homeVisitScheduledDate,
    sentToCompanyDate: job.sentToCompanyDate, receivedFromCompanyDate: job.receivedFromCompanyDate,
    returnedToCustomerDate: job.returnedToCustomerDate, returnedToCompanyDate: job.returnedToCompanyDate,
    returnNote: job.returnNote ? { amount: job.returnNote.amount, currency: job.returnNote.currency, status: job.returnNote.status } : null,
    createdByName: job.createdBy.fullName, createdAt: job.createdAt.toISOString(), updatedAt: job.updatedAt.toISOString(),
    closedAt: isTerminalServiceStatus(job.status) ? serviceJobClosedAt(job).toISOString() : null,
    cancelledReason: job.cancelledReason,
    photos,
    lastChange: last ? { status: lastStatus, at: last.changedAt.toISOString(), byName: last.changedByName } : null,
  };
}
export type ServiceJobSyncData = NonNullable<Awaited<ReturnType<typeof loadServiceJob>>>;
