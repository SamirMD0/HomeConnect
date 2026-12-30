import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { customerBranch } from '../../branches/parent-branch';
import { Prisma, Role, ServiceJobStatus } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { findSearchMatchIds } from '../../../lib/search-query';
import { OPEN_SERVICE_STATUSES, TERMINAL_SERVICE_STATUSES } from '../domain/service-status';
import { nextServiceJobNumber } from '../domain/job-number';
import { ServiceJobListQueryInput } from './service-jobs.validator';

export const serviceJobInclude = {
  customer: { select: { id: true, name: true, phone: true, isActive: true } },
  product: { select: { id: true, name: true, model: true, brand: true, barcode: true, isActive: true } },
  createdBy: { select: { id: true, fullName: true, username: true } },
  updatedBy: { select: { id: true, fullName: true, username: true } },
  cancelledBy: { select: { id: true, fullName: true, username: true } },
  repairBy: { select: { id: true, fullName: true, username: true } },
  supplier: { select: { id: true, name: true } },
  returnNote: { select: { id: true, supplierId: true, amount: true, currency: true, status: true } },
} satisfies Prisma.ServiceJobInclude;

export type ServiceJobRecord = Prisma.ServiceJobGetPayload<{ include: typeof serviceJobInclude }>;

export const ACTIVE_ADMIN = { role: Role.ADMIN, isActive: true, deletedAt: null } as const;

export class ServiceJobsRepository {
  static findById(id: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).serviceJob.findUnique({ where: { id }, include: serviceJobInclude });
  }

  static findByIdempotencyKey(idempotencyKey: string) {
    return prisma.serviceJob.findUnique({ where: { idempotencyKey }, include: serviceJobInclude });
  }

  /** The admins who may take a repair, by name. */
  static repairers() {
    return prisma.user.findMany({ where: ACTIVE_ADMIN, select: { id: true, fullName: true }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }] });
  }

  /** One of them, or null once they no longer may. */
  static repairer(id: string) {
    return prisma.user.findFirst({ where: { id, ...ACTIVE_ADMIN }, select: { id: true, fullName: true } });
  }

  /** Suppliers of the job's own branch: names only, never what the shop owes them. */
  static async suppliers(branchId: string, search?: string) {
    const ids = await findSearchMatchIds('supplier', search, undefined, { mode: 'single', branchIds: [branchId] });
    return prisma.supplier.findMany({
      where: { branchId, isActive: true, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, name: true, companyName: true, phone: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 20,
    });
  }

  static async nextJobNumber(year: number, tx: Prisma.TransactionClient) {
    const latest = await tx.serviceJob.findFirst({
      where: { jobNumber: { startsWith: `SV-${year}-` } },
      orderBy: { jobNumber: 'desc' },
      select: { jobNumber: true },
    });
    return nextServiceJobNumber(year, latest?.jobNumber);
  }

  static async create(data: Omit<Prisma.ServiceJobUncheckedCreateInput, 'branchId'>, tx: Prisma.TransactionClient) {
    return tx.serviceJob.create({ data: { ...data, branchId: await customerBranch(data.customerId, tx) }, include: serviceJobInclude });
  }

  static update(id: string, data: Prisma.ServiceJobUncheckedUpdateInput, tx: Prisma.TransactionClient) {
    return tx.serviceJob.update({ where: { id }, data, include: serviceJobInclude });
  }

  static async list(query: ServiceJobListQueryInput, scope: BranchScope) {
    const where = { ...buildWhere(query), ...scopeWhere(scope) };
    const orderBy = buildOrder(query.sort);
    const [items, total] = await Promise.all([
      prisma.serviceJob.findMany({
        where,
        include: serviceJobInclude,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.serviceJob.count({ where }),
    ]);
    return { items, total };
  }

  static async summary(overdueBefore: Date, monthStart: Date, nextMonthStart: Date, scope: BranchScope) {
    const [groups, overdue, deliveredThisMonth] = await Promise.all([
      prisma.serviceJob.groupBy({
        by: ['status'],
        where: { ...scopeWhere(scope), status: { in: [...OPEN_SERVICE_STATUSES] } },
        _count: { _all: true },
      }),
      prisma.serviceJob.count({
        where: { ...scopeWhere(scope), status: { in: [...OPEN_SERVICE_STATUSES] }, serviceCreatedDate: { lte: overdueBefore } },
      }),
      prisma.serviceJob.count({
        where: { ...scopeWhere(scope),
          status: ServiceJobStatus.DELIVERED_TO_CUSTOMER,
          returnedToCustomerDate: { gte: monthStart, lt: nextMonthStart },
        },
      }),
    ]);
    return { groups, overdue, deliveredThisMonth };
  }
}

function buildWhere(query: ServiceJobListQueryInput): Prisma.ServiceJobWhereInput {
  const statuses = new Set(expandStatuses(query.status) ?? OPEN_SERVICE_STATUSES);
  if (query.includeDelivered) statuses.add(ServiceJobStatus.DELIVERED_TO_CUSTOMER);
  return {
    status: { in: [...statuses] },
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.productId ? { productId: query.productId } : {}),
    ...(query.requestType ? { requestType: { in: query.requestType } } : {}),
    ...(query.routingDecision ? { routingDecision: { in: query.routingDecision } } : {}),
    ...(query.warrantyStatus ? { warrantyStatus: { in: query.warrantyStatus } } : {}),
    ...(query.dateFrom || query.dateTo ? { serviceCreatedDate: {
      ...(query.dateFrom ? { gte: new Date(`${query.dateFrom}T00:00:00.000Z`) } : {}),
      ...(query.dateTo ? { lte: new Date(`${query.dateTo}T00:00:00.000Z`) } : {}),
    } } : {}),
    ...(query.search ? { OR: [
      { jobNumber: { contains: query.search, mode: 'insensitive' } },
      { customer: { name: { contains: query.search, mode: 'insensitive' } } },
      { customer: { phone: { contains: query.search, mode: 'insensitive' } } },
      { product: { is: { name: { contains: query.search, mode: 'insensitive' } } } },
      { product: { is: { model: { contains: query.search, mode: 'insensitive' } } } },
      { manualProductName: { contains: query.search, mode: 'insensitive' } },
      { manualProductModel: { contains: query.search, mode: 'insensitive' } },
      { serialNumber: { contains: query.search, mode: 'insensitive' } },
    ] } : {}),
  };
}

function expandStatuses(values?: string[]): ServiceJobStatus[] | undefined {
  if (!values?.length) return undefined;
  const expanded = new Set<ServiceJobStatus>();
  for (const value of values) {
    if (value === 'OPEN') OPEN_SERVICE_STATUSES.forEach((status) => expanded.add(status));
    else if (value === 'CLOSED') TERMINAL_SERVICE_STATUSES.forEach((status) => expanded.add(status));
    else expanded.add(value as ServiceJobStatus);
  }
  return [...expanded];
}

function buildOrder(sort: ServiceJobListQueryInput['sort']): Prisma.ServiceJobOrderByWithRelationInput[] {
  if (sort === 'createdAsc') return [{ serviceCreatedDate: 'asc' }, { createdAt: 'asc' }];
  if (sort === 'statusAsc') return [{ status: 'asc' }, { serviceCreatedDate: 'desc' }];
  if (sort === 'customerAsc') return [{ customer: { name: 'asc' } }, { serviceCreatedDate: 'desc' }];
  return [{ serviceCreatedDate: 'desc' }, { createdAt: 'desc' }];
}
