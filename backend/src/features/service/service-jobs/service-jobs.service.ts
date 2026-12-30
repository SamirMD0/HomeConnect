import { notifyRepairCreated } from '../../notifications/created-notices';
import { writeBranch, type BranchScope } from '../../branches/branch-scope';
import { assertRecordInScope } from '../../branches/parent-branch';
import {
  Prisma,
  Role,
  ServiceAuditAction,
  ServiceAuditRecordType,
  ServiceJobStatus,
  ServiceRequestType,
  ServiceRoutingDecision,
  WarrantyStatus,
} from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import {
  businessDateToPrisma,
  prismaDateToBusinessDate,
  todayInBusinessTimezone,
} from '../../financial/domain/business-date';
import { moneyToApiString, parseMoney } from '../../financial/domain/money';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { assertServiceAdmin, containsSensitiveServiceJobFields } from '../authorization/service-policy';
import { serviceJobUpdateReason, serviceStatusChangeReason } from '../audit/audit-reasons';
import { writeServiceAudit } from '../audit/service-audit';
import { SupplierTransactionsService } from '../../suppliers/transactions/supplier-transactions.service';
import { ServiceAuditRepository } from '../audit/service-audit.repository';
import {
  assertServiceDateOrder,
  assertStatusTransitionAllowed,
  isOpenServiceStatus,
  isRoutineForwardTransition,
  isStaffHandBack,
  isTerminalServiceStatus,
  requiredDateForTransition,
} from '../domain/service-status';
import { RequestContext, ServiceMutationUser } from '../domain/service-types';
import { ServiceJobRecord, ServiceJobsRepository } from './service-jobs.repository';
import {
  CancelServiceJobInput,
  ChangeServiceStatusInput,
  CreateServiceJobInput,
  ReopenServiceJobInput,
  ServiceAuditQueryInput,
  ServiceJobListQueryInput,
  UpdateServiceJobInput,
} from './service-jobs.validator';

export class ServiceJobsService {
  static async create(input: CreateServiceJobInput, user: ServiceMutationUser, context: RequestContext, scope: BranchScope) {
    writeBranch(scope);
    validateInputDates(input);
    const repeat = await repeatedCreate(input, user);
    if (repeat) return repeat;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await runFinancialTransaction(async (tx) => {
          await assertRecordInScope('customer', input.customerId, scope, tx);
          await assertReferences(input.customerId, input.productId, tx);
          const year = Number(input.serviceCreatedDate.slice(0, 4));
          const jobNumber = await ServiceJobsRepository.nextJobNumber(year, tx);
          const job = await ServiceJobsRepository.create(createData(input, user.userId, jobNumber), tx);
          await writeServiceAudit({
            recordType: ServiceAuditRecordType.SERVICE_JOB,
            recordId: job.id,
            serviceJobId: job.id,
            action: ServiceAuditAction.CREATE,
            changedById: user.userId,
            changedByName: job.createdBy.fullName,
            changedByUsername: job.createdBy.username,
            reason: 'Service job created',
            beforeValues: {},
            afterValues: serviceJobSnapshot(job),
            requestId: context.requestId,
            ipAddress: context.ipAddress,
          }, tx);
          await notifyRepairCreated(tx, job, user.userId);
          return serializeServiceJob(job);
        });
      } catch (error) {
        if (isJobNumberCollision(error) && attempt < 2) continue;
        // Two copies of one create at once: the loser answers with the winner's job.
        const raced = isIdempotencyCollision(error) ? await repeatedCreate(input, user) : null;
        if (raced) return raced;
        throw error;
      }
    }
    throw new ValidationError('Unable to allocate a service job number');
  }

  static async list(query: ServiceJobListQueryInput, scope: BranchScope) {
    const result = await ServiceJobsRepository.list(query, scope);
    return {
      items: result.items.map(serializeServiceJob),
      total: result.total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  static async get(id: string) {
    const job = await ServiceJobsRepository.findById(id);
    if (!job) throw new NotFoundError('Service job not found');
    return serializeServiceJob(job);
  }

  static async update(
    id: string,
    input: UpdateServiceJobInput,
    user: ServiceMutationUser,
    context: RequestContext, scope: BranchScope
  ) {
    const fields = Object.keys(input);
    if (!fields.length) throw new ValidationError('At least one service job field is required');
    // The field policy still decides WHO may edit what. It no longer decides
    // whether a password is demanded, and it no longer decides whether the change
    // is audited — every update is audited now.
    if (containsSensitiveServiceJobFields(fields)) requireSensitiveRole(user);

    return runFinancialTransaction(async (tx) => {
      const existing = await ServiceJobsRepository.findById(id, tx);
      if (!existing) throw new NotFoundError('Service job not found');
      writeBranch(scope);
      await assertRecordInScope('serviceJob', id, scope, tx);
      if (input.repairById) await assertRepairer(input.repairById, tx);
      const merged = mergedJobValues(existing, input);
      await assertRecordInScope('customer', merged.customerId, scope, tx);
      assertJobBusinessRules(merged);
      validateInputDates(merged);
      await assertReferences(merged.customerId, merged.productId, tx);
      const data = updateData(input, user.userId);
      // A service centre typed over the chosen supplier is no longer that supplier.
      if (input.companyName !== undefined && (input.companyName ?? null) !== existing.companyName) data.supplierId = null;
      const updated = await ServiceJobsRepository.update(id, data, tx);
      const action = actionForFields(fields);
      const actor = await loadActor(user.userId, tx);
      await writeServiceAudit({
        recordType: ServiceAuditRecordType.SERVICE_JOB, recordId: id, serviceJobId: id,
        action, changedById: user.userId,
        changedByName: actor.fullName, changedByUsername: actor.username,
        reason: serviceJobUpdateReason(action), beforeValues: changedSnapshot(existing, fields),
        afterValues: changedSnapshot(updated, fields), requestId: context.requestId,
        ipAddress: context.ipAddress,
      }, tx);
      return serializeServiceJob(updated);
    });
  }

  static async changeStatus(
    id: string,
    input: ChangeServiceStatusInput,
    user: ServiceMutationUser,
    context: RequestContext
  ) {
    return runFinancialTransaction(async (tx) => {
      const existing = await ServiceJobsRepository.findById(id, tx);
      if (!existing) throw new NotFoundError('Service job not found');
      assertStatusTransitionAllowed(existing.status, input.status);
      // Backward and non-routine transitions stay ADMIN-only; the transition rules
      // themselves already refuse anything illegal. The password added nothing the
      // role check and the audit row do not already cover. The one exception is the
      // hand-back (ready for pickup to returned): it sets only the status and the
      // return date, never a price, and the audit row names who handed it back.
      if (!isRoutineForwardTransition(existing.status, input.status) && !isStaffHandBack(existing.status, input.status))
        requireSensitiveRole(user);
      // An open job is not with the customer, and a device sent (again) is not back yet:
      // dates of an earlier round would refuse this one. The history keeps them.
      const sending = input.status === ServiceJobStatus.SENT_TO_COMPANY;
      if (sending && input.receivedFromCompanyDate === undefined && existing.receivedFromCompanyDate) input = { ...input, receivedFromCompanyDate: null };
      if (isOpenServiceStatus(input.status) && input.returnedToCustomerDate === undefined && existing.returnedToCustomerDate) input = { ...input, returnedToCustomerDate: null };
      const returning = input.status === ServiceJobStatus.RETURNED_TO_COMPANY;
      const kept = (field: 'sentToCompanyDate' | 'receivedFromCompanyDate' | 'returnedToCustomerDate') =>
        input[field] === undefined ? dateOrNull(existing[field]) : input[field];
      const dates = {
        serviceCreatedDate: prismaDateToBusinessDate(existing.serviceCreatedDate),
        sentToCompanyDate: kept('sentToCompanyDate'),
        receivedFromCompanyDate: kept('receivedFromCompanyDate'),
        returnedToCustomerDate: kept('returnedToCustomerDate'),
        returnedToCompanyDate: returning ? input.returnedToCompanyDate : null,
      };
      const requiredDate = requiredDateForTransition(existing.status, input.status);
      if (requiredDate && !dates[requiredDate]) {
        throw new ValidationError(`${requiredDate} is required for this status change`, { field: requiredDate });
      }
      validateInputDates(dates);
      const details = await repairDetails(existing, input, user, tx);
      if (returning) Object.assign(details, await returnToCompany(existing, input, user, context, tx));
      const data: Prisma.ServiceJobUncheckedUpdateInput = {
        status: input.status,
        ...details,
        updatedById: user.userId,
        ...(input.sentToCompanyDate !== undefined ? { sentToCompanyDate: dateOrDb(input.sentToCompanyDate) } : {}),
        ...(input.receivedFromCompanyDate !== undefined ? { receivedFromCompanyDate: dateOrDb(input.receivedFromCompanyDate) } : {}),
        ...(input.returnedToCustomerDate !== undefined ? { returnedToCustomerDate: dateOrDb(input.returnedToCustomerDate) } : {}),
        ...(input.status === ServiceJobStatus.DELIVERED_TO_CUSTOMER || input.status === ServiceJobStatus.PRODUCT_EXCHANGE || input.status === ServiceJobStatus.NOT_REPAIRABLE
          ? { completedAt: new Date() } : {}),
      };
      const updated = await ServiceJobsRepository.update(id, data, tx);
      const actor = await loadActor(user.userId, tx);
      await writeServiceAudit({
        recordType: ServiceAuditRecordType.SERVICE_JOB, recordId: id, serviceJobId: id,
        action: ServiceAuditAction.CHANGE_STATUS, changedById: user.userId,
        changedByName: actor.fullName, changedByUsername: actor.username,
        reason: serviceStatusChangeReason(existing.status, input.status),
        ...statusSnapshots(existing, updated),
        requestId: context.requestId, ipAddress: context.ipAddress,
      }, tx);
      return serializeServiceJob(updated);
    });
  }

  static async cancel(id: string, input: CancelServiceJobInput, user: ServiceMutationUser, context: RequestContext) {
    assertServiceAdmin(user);
    return runFinancialTransaction(async (tx) => {
      const existing = await ServiceJobsRepository.findById(id, tx);
      if (!existing) throw new NotFoundError('Service job not found');
      if (isTerminalServiceStatus(existing.status)) throw new ValidationError('Final service job cannot be cancelled');
      const updated = await ServiceJobsRepository.update(id, {
        status: ServiceJobStatus.CANCELLED, cancelledAt: new Date(), cancelledById: user.userId,
        cancelledReason: input.reason, updatedById: user.userId,
      }, tx);
      await auditTerminal(existing, updated, ServiceAuditAction.CANCEL, input.reason, user.userId, context, tx);
      return serializeServiceJob(updated);
    });
  }

  static async reopen(id: string, input: ReopenServiceJobInput, user: ServiceMutationUser, context: RequestContext) {
    assertServiceAdmin(user);
    return runFinancialTransaction(async (tx) => {
      const existing = await ServiceJobsRepository.findById(id, tx);
      if (!existing) throw new NotFoundError('Service job not found');
      if (!isTerminalServiceStatus(existing.status)) throw new ValidationError('Only final service jobs can be reopened');
      const updated = await ServiceJobsRepository.update(id, {
        status: input.status, completedAt: null, cancelledAt: null,
        cancelledById: null, cancelledReason: null, returnedToCustomerDate: null, updatedById: user.userId,
      }, tx);
      await auditTerminal(existing, updated, ServiceAuditAction.REOPEN, input.reason, user.userId, context, tx);
      return serializeServiceJob(updated);
    });
  }

  static async audit(id: string, query: ServiceAuditQueryInput) {
    const job = await this.get(id);
    const rows = await ServiceAuditRepository.list(ServiceAuditRecordType.SERVICE_JOB, id, (query.page - 1) * query.pageSize, query.pageSize);
    return rows.map(row => ({ ...row, branchId: job.branchId }));
  }

  static repairers() { return ServiceJobsRepository.repairers(); }

  static async suppliers(id: string, search?: string) {
    return ServiceJobsRepository.suppliers((await this.get(id)).branchId, search);
  }

  static async summary(scope: BranchScope) {
    const today = businessDateToPrisma(todayInBusinessTimezone());
    const overdueBefore = new Date(today); overdueBefore.setUTCDate(overdueBefore.getUTCDate() - 30);
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const nextMonthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
    const result = await ServiceJobsRepository.summary(overdueBefore, monthStart, nextMonthStart, scope);
    const counts = Object.fromEntries(result.groups.map((group) => [group.status, group._count._all]));
    return {
      open: result.groups.reduce((sum, group) => sum + group._count._all, 0),
      atSupplier: counts.SENT_TO_COMPANY ?? 0,
      waitingForPart: counts.WAITING_FOR_PART ?? 0,
      awaitingCustomer: counts.WAITING_CUSTOMER_APPROVAL ?? 0,
      readyForPickup: counts.READY_FOR_PICKUP ?? 0,
      overdue: result.overdue,
      deliveredThisMonth: result.deliveredThisMonth,
    };
  }
}

function createData(input: CreateServiceJobInput, createdById: string, jobNumber: string): Omit<Prisma.ServiceJobUncheckedCreateInput, 'branchId'> {
  return {
    jobNumber, customerId: input.customerId, productId: input.productId ?? null,
    manualProductName: input.manualProductName ?? null, manualProductModel: input.manualProductModel ?? null,
    manualProductBrand: input.manualProductBrand ?? null, manualProductNotes: input.manualProductNotes ?? null,
    quantity: input.quantity ?? 1, serialNumber: input.serialNumber ?? null, accessoriesReceived: input.accessoriesReceived ?? null,
    idempotencyKey: input.idempotencyKey ?? null,
    requestType: input.requestType, issueDescription: input.issueDescription,
    requestedPartName: input.requestedPartName ?? null, routingDecision: input.routingDecision ?? null,
    companyName: input.companyName ?? null, sentToCompanyDate: dateOrDb(input.sentToCompanyDate),
    receivedFromCompanyDate: dateOrDb(input.receivedFromCompanyDate), warrantyStatus: input.warrantyStatus,
    warrantyNotes: input.warrantyNotes ?? null, warrantyProvider: input.warrantyProvider ?? null,
    warrantyExpiresAt: dateOrDb(input.warrantyExpiresAt), estimatedPrice: moneyOrNull(input.estimatedPrice),
    finalPrice: moneyOrNull(input.finalPrice),
    baseEstimatedPrice: moneyOrNull(input.estimatedPrice), baseFinalPrice: moneyOrNull(input.finalPrice),
    priceNotes: input.priceNotes ?? null,
    serviceCreatedDate: businessDateToPrisma(input.serviceCreatedDate),
    homeVisitScheduledDate: dateOrDb(input.homeVisitScheduledDate),
    returnedToCustomerDate: dateOrDb(input.returnedToCustomerDate), status: input.status,
    notes: input.notes ?? null, createdById,
  };
}

function updateData(input: UpdateServiceJobInput, updatedById: string): Prisma.ServiceJobUncheckedUpdateInput {
  const data: Prisma.ServiceJobUncheckedUpdateInput = { updatedById };
  const plain = ['customerId','productId','manualProductName','manualProductModel','manualProductBrand','manualProductNotes','quantity','serialNumber','accessoriesReceived','requestType','issueDescription','requestedPartName','routingDecision','companyName','repairById','warrantyStatus','warrantyNotes','warrantyProvider','priceNotes','notes'] as const;
  for (const field of plain) if (input[field] !== undefined) (data as Record<string, unknown>)[field] = input[field];
  const dates = ['sentToCompanyDate','receivedFromCompanyDate','warrantyExpiresAt','serviceCreatedDate','homeVisitScheduledDate','returnedToCustomerDate'] as const;
  for (const field of dates) if (input[field] !== undefined) (data as Record<string, unknown>)[field] = dateOrDb(input[field]);
  for (const field of ['estimatedPrice','finalPrice'] as const) {
    if (input[field] === undefined) continue;
    const amount = moneyOrNull(input[field]);
    (data as Record<string, unknown>)[field] = amount;
    (data as Record<string, unknown>)[field === 'estimatedPrice' ? 'baseEstimatedPrice' : 'baseFinalPrice'] = amount;
  }
  return data;
}

function mergedJobValues(existing: ServiceJobRecord, input: UpdateServiceJobInput) {
  const value = <K extends keyof UpdateServiceJobInput>(key: K, fallback: unknown) => input[key] === undefined ? fallback : input[key];
  return {
    customerId: value('customerId', existing.customerId) as string,
    productId: value('productId', existing.productId) as string | null,
    manualProductName: value('manualProductName', existing.manualProductName) as string | null,
    manualProductModel: value('manualProductModel', existing.manualProductModel) as string | null,
    manualProductBrand: value('manualProductBrand', existing.manualProductBrand) as string | null,
    manualProductNotes: value('manualProductNotes', existing.manualProductNotes) as string | null,
    requestType: value('requestType', existing.requestType) as ServiceRequestType,
    requestedPartName: value('requestedPartName', existing.requestedPartName) as string | null,
    routingDecision: value('routingDecision', existing.routingDecision) as ServiceRoutingDecision | null,
    companyName: value('companyName', existing.companyName) as string | null,
    serviceCreatedDate: value('serviceCreatedDate', prismaDateToBusinessDate(existing.serviceCreatedDate)) as string,
    sentToCompanyDate: value('sentToCompanyDate', dateOrNull(existing.sentToCompanyDate)) as string | null,
    receivedFromCompanyDate: value('receivedFromCompanyDate', dateOrNull(existing.receivedFromCompanyDate)) as string | null,
    returnedToCustomerDate: value('returnedToCustomerDate', dateOrNull(existing.returnedToCustomerDate)) as string | null,
    homeVisitScheduledDate: value('homeVisitScheduledDate', dateOrNull(existing.homeVisitScheduledDate)) as string | null,
  };
}

function assertJobBusinessRules(values: ReturnType<typeof mergedJobValues>) {
  const hasProduct = Boolean(values.productId); const hasManual = Boolean(values.manualProductName);
  if (hasProduct === hasManual) throw new ValidationError('Choose one existing product or enter a manual product name');
  if (hasProduct && [values.manualProductModel, values.manualProductBrand, values.manualProductNotes].some(Boolean)) throw new ValidationError('Manual product fields cannot be used with an existing product');
  if (values.requestType === ServiceRequestType.PART_REPLACEMENT && !values.requestedPartName) throw new ValidationError('Requested part is required for part replacement');
  if (values.routingDecision === ServiceRoutingDecision.COMPANY && !values.companyName) throw new ValidationError('Company name is required when routing to a company');
}

function validateInputDates(input: { returnedToCompanyDate?: string | null; serviceCreatedDate: string; sentToCompanyDate?: string | null; receivedFromCompanyDate?: string | null; returnedToCustomerDate?: string | null; homeVisitScheduledDate?: string | null }) {
  assertServiceDateOrder(input);
  // The customer may have been settled before or after, so only the days before the return count.
  const back = input.returnedToCompanyDate;
  if (back && [input.serviceCreatedDate, input.sentToCompanyDate, input.receivedFromCompanyDate].some((day) => day && day > back))
    throw new ValidationError('returnedToCompanyDate cannot be earlier than the other dates of this repair', { field: 'returnedToCompanyDate' });
  const today = todayInBusinessTimezone();
  for (const field of ['serviceCreatedDate','sentToCompanyDate','receivedFromCompanyDate','returnedToCustomerDate','returnedToCompanyDate'] as const) {
    const value = input[field];
    if (value && value > today) throw new ValidationError(`${field} cannot be in the future`, { field });
  }
}

async function assertReferences(customerId: string, productId: string | null | undefined, tx: Prisma.TransactionClient) {
  const customer = await tx.customer.findFirst({ where: { id: customerId, deletedAt: null } });
  if (!customer) throw new NotFoundError('Customer not found');
  if (productId) {
    const product = await tx.product.findFirst({ where: { id: productId, isActive: true } });
    if (!product) throw new NotFoundError('Active product not found');
  }
}

/**
 * v1.8.1: sensitive service-job work is still ADMIN-only, but it is no longer
 * gated behind a re-typed password and a written justification. The name says
 * "role" now because that is all it checks.
 */
function requireSensitiveRole(user: ServiceMutationUser) {
  assertServiceAdmin(user);
}

function actionForFields(fields: string[]): ServiceAuditAction {
  if (fields.some((field) => ['estimatedPrice','finalPrice','priceNotes'].includes(field))) return ServiceAuditAction.CHANGE_PRICE;
  if (fields.some((field) => field.startsWith('warranty'))) return ServiceAuditAction.CHANGE_WARRANTY;
  if (fields.some((field) => ['routingDecision','companyName','repairById'].includes(field))) return ServiceAuditAction.CHANGE_ROUTING;
  if (fields.some((field) => field.endsWith('Date'))) return ServiceAuditAction.CHANGE_DATES;
  return ServiceAuditAction.UPDATE_DETAILS;
}

async function auditTerminal(existing: ServiceJobRecord, updated: ServiceJobRecord, action: ServiceAuditAction, reason: string, userId: string, context: RequestContext, tx: Prisma.TransactionClient) {
  const actor = await loadActor(userId, tx);
  await writeServiceAudit({
    recordType: ServiceAuditRecordType.SERVICE_JOB, recordId: existing.id, serviceJobId: existing.id,
    action, changedById: userId, changedByName: actor.fullName, changedByUsername: actor.username,
    reason, ...statusSnapshots(existing, updated),
    requestId: context.requestId, ipAddress: context.ipAddress,
  }, tx);
}

export function serializeServiceJob(job: ServiceJobRecord) {
  return {
    ...job,
    serviceCreatedDate: prismaDateToBusinessDate(job.serviceCreatedDate),
    sentToCompanyDate: dateOrNull(job.sentToCompanyDate),
    receivedFromCompanyDate: dateOrNull(job.receivedFromCompanyDate),
    warrantyExpiresAt: dateOrNull(job.warrantyExpiresAt),
    homeVisitScheduledDate: dateOrNull(job.homeVisitScheduledDate),
    returnedToCustomerDate: dateOrNull(job.returnedToCustomerDate),
    returnedToCompanyDate: dateOrNull(job.returnedToCompanyDate),
    returnNote: job.returnNote ? { ...job.returnNote, amount: moneyToApiString(job.returnNote.amount, job.returnNote.currency) } : null,
    estimatedPrice: job.estimatedPrice ? moneyToApiString(job.estimatedPrice) : null,
    finalPrice: job.finalPrice ? moneyToApiString(job.finalPrice) : null,
  };
}

function serviceJobSnapshot(job: ServiceJobRecord): Prisma.InputJsonObject {
  const serialized = serializeServiceJob(job);
  const keys = ['jobNumber','customerId','productId','manualProductName','manualProductModel','manualProductBrand','quantity','serialNumber','accessoriesReceived','requestType','issueDescription','requestedPartName','routingDecision','companyName','warrantyStatus','estimatedPrice','finalPrice','serviceCreatedDate','status','notes'];
  return Object.fromEntries(keys.map((key) => [key, (serialized as Record<string, unknown>)[key] ?? null])) as Prisma.InputJsonObject;
}

function changedSnapshot(job: ServiceJobRecord, fields: string[]): Prisma.InputJsonObject {
  const serialized = serializeServiceJob(job) as Record<string, unknown>;
  return Object.fromEntries(fields.map((field) => field === 'repairById' ? ['repairBy', job.repairBy?.fullName ?? null]
    : field === 'returnNoteId' ? ['debitNotePrice', job.returnNote ? moneyToApiString(job.returnNote.amount, job.returnNote.currency) : null] : [field, serialized[field] ?? null])) as Prisma.InputJsonObject;
}

/** The status, and everything else the move changed: a person or supplier by name. */
function statusSnapshots(existing: ServiceJobRecord, updated: ServiceJobRecord) {
  const fields = ['repairById', 'routingDecision', 'companyName', 'warrantyStatus', 'estimatedPrice', 'sentToCompanyDate', 'receivedFromCompanyDate', 'returnedToCustomerDate', 'returnedToCompanyDate', 'returnNoteId'];
  const before = changedSnapshot(existing, fields), after = changedSnapshot(updated, fields);
  const changed = Object.keys(after).filter((key) => after[key] !== before[key]);
  const pick = (values: Prisma.InputJsonObject) => Object.fromEntries(changed.map((key) => [key, values[key]]));
  return {
    beforeValues: { status: existing.status, ...pick(before) } as Prisma.InputJsonObject,
    afterValues: { status: updated.status, ...pick(after) } as Prisma.InputJsonObject,
  };
}

/** Our workshop is run by the admins: only an active one can take a repair. */
async function assertRepairer(id: string, tx: Prisma.TransactionClient) {
  const admin = await tx.user.findFirst({ where: { id, role: Role.ADMIN, isActive: true, deletedAt: null }, select: { id: true } });
  if (!admin) throw new ValidationError('Choose an active admin to take the repair', { field: 'repairById' });
}

/**
 * What a move into a repair records with it: the admin who takes it here, or, at
 * the service centre, the warranty answer with its supplier or its cost. Staff may
 * answer what is still open; changing an answer already given stays with admins.
 */
async function repairDetails(existing: ServiceJobRecord, input: ChangeServiceStatusInput, user: ServiceMutationUser, tx: Prisma.TransactionClient) {
  const data: Prisma.ServiceJobUncheckedUpdateInput = {};
  if (input.repairById) {
    await assertRepairer(input.repairById, tx);
    data.repairById = input.repairById;
    data.routingDecision = ServiceRoutingDecision.WORKSHOP;
  }
  if (input.warrantyStatus && input.warrantyStatus !== existing.warrantyStatus) {
    if (existing.warrantyStatus !== WarrantyStatus.UNKNOWN) requireSensitiveRole(user);
    data.warrantyStatus = input.warrantyStatus;
  }
  if (input.estimatedPrice !== undefined) {
    const amount = parseMoney(input.estimatedPrice);
    if (!existing.estimatedPrice || moneyToApiString(existing.estimatedPrice) !== moneyToApiString(amount)) {
      if (existing.estimatedPrice) requireSensitiveRole(user);
      data.estimatedPrice = amount;
      data.baseEstimatedPrice = amount;
    }
  }
  if (input.supplierId) {
    const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, branchId: existing.branchId, isActive: true }, select: { id: true, name: true } });
    if (!supplier) throw new ValidationError('Choose an active supplier of this branch', { field: 'supplierId' });
    data.supplierId = supplier.id;
    data.companyName = supplier.name;
    data.routingDecision = ServiceRoutingDecision.COMPANY;
  } else if (input.companyName) {
    data.supplierId = null;
    data.companyName = input.companyName;
    data.routingDecision = ServiceRoutingDecision.COMPANY;
  }
  return data;
}

/**
 * The product goes back to the company for credit: a debit note in that supplier's account,
 * in the same transaction as the status. A note still standing is kept, never doubled; one
 * removed from the supplier account makes room for a new one.
 */
async function returnToCompany(existing: ServiceJobRecord, input: ChangeServiceStatusInput, user: ServiceMutationUser, context: RequestContext, tx: Prisma.TransactionClient) {
  const data = { returnedToCompanyDate: dateOrDb(input.returnedToCompanyDate) };
  if (existing.returnNote?.status === 'ACTIVE') {
    if (input.returnAmount || (input.supplierId && input.supplierId !== existing.returnNote.supplierId))
      throw new AppError('This repair already has a debit note. Correct it in the supplier account.', 409, 'RETURN_NOTE_EXISTS');
    return data;
  }
  const supplierId = input.supplierId ?? existing.supplierId;
  if (!supplierId) throw new ValidationError('Choose the supplier the product is returned to', { field: 'supplierId' });
  if (!input.returnAmount) throw new ValidationError('Enter the amount of the debit note', { field: 'returnAmount' });
  const product = existing.product ?? { name: existing.manualProductName, model: existing.manualProductModel };
  const note = await SupplierTransactionsService.createIn(tx, supplierId, {
    type: 'SUPPLIER_CREDIT', amount: input.returnAmount, currency: 'USD', transactionDate: input.returnedToCompanyDate!,
    description: `Debit note: returned ${existing.quantity} × ${[product.name, product.model].filter(Boolean).join(' ')}`.slice(0, 500),
    reference: existing.jobNumber, notes: existing.serialNumber ? `Serial number: ${existing.serialNumber}` : null,
  }, user, context, { mode: 'single', branchIds: [existing.branchId] });
  return { ...data, returnNoteId: note.id };
}

async function loadActor(userId: string, tx: Prisma.TransactionClient) {
  const actor = await tx.user.findUnique({ where: { id: userId }, select: { fullName: true, username: true } });
  if (!actor) throw new NotFoundError('User not found'); return actor;
}

function dateOrDb(value?: string | null) { return value == null ? null : businessDateToPrisma(value); }
function dateOrNull(value?: Date | null) { return value ? prismaDateToBusinessDate(value) : null; }
function moneyOrNull(value?: string | null) { return value == null ? null : parseMoney(value); }
/**
 * A create sent again with the same idempotency key (a phone action retried after
 * a lost answer) returns the job it made the first time. The key belongs to its
 * creator and its customer: anything else reusing it is a conflict.
 */
async function repeatedCreate(input: CreateServiceJobInput, user: ServiceMutationUser) {
  if (!input.idempotencyKey) return null;
  const existing = await ServiceJobsRepository.findByIdempotencyKey(input.idempotencyKey);
  if (!existing) return null;
  if (existing.createdById !== user.userId || existing.customerId !== input.customerId) {
    throw new AppError('This idempotency key was already used for a different service job', 409, 'IDEMPOTENCY_CONFLICT');
  }
  return serializeServiceJob(existing);
}
function isIdempotencyCollision(error: unknown) { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && String(error.meta?.target).includes('idempotencyKey'); }
function isJobNumberCollision(error: unknown) { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && String(error.meta?.target).includes('jobNumber'); }
