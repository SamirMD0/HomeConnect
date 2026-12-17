import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { DebtKind, SupplierTransactionType } from '@prisma/client';
import type { ActivityKind } from './dashboard-activity.types';
import { activityLogModel, prisma } from '../../../lib/prisma';

export class DashboardActivityRepository {
  /** `kind` loads only the tables behind that filter; no kind loads every source (the dashboard). */
  static async load(limit: number, role: string, scope: BranchScope, kind?: ActivityKind) {
    const actor = { select: { fullName: true } } as const;
    const take = Math.min(limit, 50);
    const wants = (...kinds: ActivityKind[]) => !kind || kinds.includes(kind);
    const none = <T>() => Promise.resolve([] as T[]);
    const supplierTypes = kind === 'supplier_payment' ? [SupplierTransactionType.SUPPLIER_PAYMENT]
      : kind === 'supplier_debt' ? [SupplierTransactionType.SUPPLIER_DEBT, SupplierTransactionType.SUPPLIER_CREDIT, SupplierTransactionType.SUPPLIER_ADJUSTMENT] : undefined;
    const [legacy, payments, debts, plans, supplierTransactions, serviceJobs, serviceAudits, products, presets] = await Promise.all([
      !kind ? activityLogModel.findMany({ where: { OR: [scopeWhere(scope), ...(role === 'ADMIN' ? [{branchId:null}] : [])] }, take, orderBy: { createdAt: 'desc' }, include: { user: actor, branch: {select:{name:true}} } }) : none<never>(),
      wants('customer_payment') ? prisma.payment.findMany({ where: scopeWhere(scope),  take, orderBy: { createdAt: 'desc' }, include: { branch: {select:{name:true}}, customer: { select: { name: true } }, createdBy: actor } }) : none<never>(),
      wants('customer_debt') ? prisma.debt.findMany({ where: { ...scopeWhere(scope),  kind: DebtKind.STANDARD }, take, orderBy: { createdAt: 'desc' }, include: { branch: {select:{name:true}}, customer: { select: { name: true } }, createdBy: actor } }) : none<never>(),
      wants('customer_debt') ? prisma.installmentPlan.findMany({ where: scopeWhere(scope),  take, orderBy: { createdAt: 'desc' }, include: { branch: {select:{name:true}}, customer: { select: { name: true } }, createdBy: actor } }) : none<never>(),
      wants('supplier_payment', 'supplier_debt') ? prisma.supplierTransaction.findMany({ where: { ...scopeWhere(scope), ...(supplierTypes ? { type: { in: supplierTypes } } : {}) },  take, orderBy: { createdAt: 'desc' }, include: { branch: {select:{name:true}}, supplier: { select: { name: true } }, createdBy: actor } }) : none<never>(),
      wants('service') ? prisma.serviceJob.findMany({ where: scopeWhere(scope),  take, orderBy: { createdAt: 'desc' }, include: { branch: {select:{name:true}}, customer: { select: { name: true } }, createdBy: actor } }) : none<never>(),
      wants('service') ? prisma.serviceAudit.findMany({ where: { serviceJobId: { not: null }, serviceJob: scopeWhere(scope) }, take, orderBy: { changedAt: 'desc' }, include: { serviceJob: { select: { jobNumber: true, branchId: true, branch: {select:{name:true}} } } } }) : none<never>(),
      !kind && role === 'ADMIN' ? prisma.product.findMany({ take, orderBy: { createdAt: 'desc' }, include: { createdBy: actor } }) : none<never>(),
      !kind && role === 'ADMIN' ? prisma.pricingPreset.findMany({ take, orderBy: { updatedAt: 'desc' }, include: { updatedBy: actor, createdBy: actor } }) : none<never>(),
    ]);
    return { legacy, payments, debts, plans, supplierTransactions, serviceJobs, serviceAudits, products, presets };
  }
}

export type DashboardActivityRecords = Awaited<ReturnType<typeof DashboardActivityRepository.load>>;

