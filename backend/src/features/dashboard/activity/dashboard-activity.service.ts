import { type BranchScope } from '../../branches/branch-scope';
import { moneyToApiString } from '../../financial';
import { DashboardActivityRepository, type DashboardActivityRecords } from './dashboard-activity.repository';
import { customerOwesTitle, customerPaidTitle, customerRoute } from '../../notifications/payment-words';
import type { ActivityKind, DashboardActivityData, DashboardActivityItem } from './dashboard-activity.types';

interface LegacyActivityRow {
  id: string;
  branchId?: string | null;
  branch?: {name:string} | null;
  entityType: string;
  entityId: string;
  action: string;
  createdAt: Date;
  user?: { fullName: string } | null;
  details?: unknown;
}

export class DashboardActivityService {
  static async get(limit = 15, role: string, scope: BranchScope, kind?: ActivityKind): Promise<DashboardActivityData> {
    return this.aggregate(await DashboardActivityRepository.load(limit, role, scope, kind), limit);
  }

  static aggregate(records: DashboardActivityRecords, limit = 15): DashboardActivityData {
    const items: DashboardActivityItem[] = [
      ...(records.legacy as LegacyActivityRow[]).map((row) => ({ id: `legacy:${row.id}`, branchId: row.branchId ?? null, branchName: row.branch?.name ?? null, module: moduleForEntity(row.entityType), kind: 'other' as const, action: row.action, entityId: row.entityId, title: legacyTitle(row.action, row.entityType), occurredAt: row.createdAt.toISOString(), actor: row.user?.fullName ?? 'System', route: legacyRoute(row) })),
      ...records.payments.map((row) => ({ id: `payment:${row.id}`, branchId: row.branchId, branchName: row.branch?.name ?? null, module: 'payments' as const, kind: 'customer_payment' as const, action: 'PAYMENT_RECORDED', entityId: row.id, title: customerPaidTitle({ customerName: row.customer?.name, amount: row.totalAmount, currency: row.currency, branchName: row.branch?.name }), amount: moneyToApiString(row.totalAmount, row.currency), currency: row.currency, occurredAt: row.createdAt.toISOString(), actor: row.createdBy.fullName, route: row.customerId ? customerRoute(row.customerId) : '/ledger?view=payments' })),
      ...records.debts.map((row) => ({ id: `debt:${row.id}`, branchId: row.branchId, branchName: row.branch?.name ?? null, module: 'debts' as const, kind: 'customer_debt' as const, action: 'DEBT_CREATED', entityId: row.id, title: customerOwesTitle({ customerName: row.customer.name, amount: row.originalAmount, currency: row.currency, branchName: row.branch?.name }), amount: moneyToApiString(row.originalAmount), currency: row.currency, occurredAt: row.createdAt.toISOString(), actor: row.createdBy.fullName, route: customerRoute(row.customerId) })),
      ...records.plans.map((row) => ({ id: `plan:${row.id}`, branchId: row.branchId, branchName: row.branch?.name ?? null, module: 'debts' as const, kind: 'customer_debt' as const, action: 'PLAN_CREATED', entityId: row.id, title: customerOwesTitle({ customerName: row.customer.name, amount: row.totalAmount, currency: row.currency, branchName: row.branch?.name, plan: true }), amount: moneyToApiString(row.totalAmount), currency: row.currency, occurredAt: row.createdAt.toISOString(), actor: row.createdBy.fullName, route: customerRoute(row.customerId) })),
      ...records.supplierTransactions.map((row) => ({ id: `supplier:${row.id}`, branchId: row.branchId, branchName: row.branch?.name ?? null, module: 'suppliers' as const, kind: row.type === 'SUPPLIER_PAYMENT' ? 'supplier_payment' as const : 'supplier_debt' as const, action: 'SUPPLIER_TRANSACTION_ADDED', entityId: row.id, title: supplierTitle(row.type, row.supplier.name), amount: moneyToApiString(row.amount), currency: row.currency, occurredAt: row.createdAt.toISOString(), actor: row.createdBy.fullName, route: `/suppliers/${row.supplierId}` })),
      ...records.serviceJobs.map((row) => ({ id: `service:${row.id}`, branchId: row.branchId, branchName: row.branch?.name ?? null, module: 'service' as const, kind: 'service' as const, action: 'SERVICE_JOB_CREATED', entityId: row.id, title: `Service job ${row.jobNumber} created for ${row.customer.name}`, occurredAt: row.createdAt.toISOString(), actor: row.createdBy.fullName, route: `/service/${row.id}` })),
      ...records.serviceAudits.map((row) => ({ id: `service-audit:${row.id}`, branchId: row.serviceJob?.branchId ?? null, branchName: row.serviceJob?.branch?.name ?? null, module: 'service' as const, kind: 'service' as const, action: row.action, entityId: row.serviceJobId!, title: `Service job ${row.serviceJob?.jobNumber ?? ''} updated`, occurredAt: row.changedAt.toISOString(), actor: row.changedByName, route: `/service/${row.serviceJobId}` })),
      ...records.products.map((row) => ({ id: `product:${row.id}`, branchId: null, branchName: null, module: 'products' as const, kind: 'other' as const, action: 'PRODUCT_ADDED', entityId: row.id, title: `Product ${row.name} added`, occurredAt: row.createdAt.toISOString(), actor: row.createdBy.fullName, route: `/products/${row.id}` })),
      ...records.presets.map((row) => ({ id: `pricing:${row.id}`, branchId: null, branchName: null, module: 'pricing' as const, kind: 'other' as const, action: 'PRICING_PRESET_UPDATED', entityId: row.id, title: `Pricing preset ${row.name} updated`, occurredAt: row.updatedAt.toISOString(), actor: row.updatedBy?.fullName ?? row.createdBy.fullName, route: `/pricing-presets/${row.id}` })),
    ];
    return { items: items.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id)).slice(0, limit) };
  }
}

function moduleForEntity(entityType: string): DashboardActivityItem['module'] {
  const value = entityType.toLowerCase();
  if (value.includes('supplier')) return 'suppliers';
  if (value.includes('service')) return 'service';
  if (value.includes('product')) return 'products';
  if (value.includes('pricing')) return 'pricing';
  if (value.includes('payment')) return 'payments';
  if (value.includes('debt') || value.includes('installment')) return 'debts';
  return 'customers';
}

function legacyTitle(action: string, entityType: string): string {
  return `${entityType.replaceAll('_', ' ')} ${action.replaceAll('_', ' ').toLowerCase()}`;
}

/** A payment or debt log row that names its customer opens that customer's profile. */
function legacyRoute(row: LegacyActivityRow): string {
  const module = moduleForEntity(row.entityType);
  const customerId = (row.details as { customerId?: unknown } | null | undefined)?.customerId;
  if ((module === 'payments' || module === 'debts' || module === 'customers') && typeof customerId === 'string' && customerId) return customerRoute(customerId);
  return routeFor(module, row.entityId);
}

function routeFor(module: DashboardActivityItem['module'], id: string): string {
  if (module === 'service') return `/service/${id}`;
  if (module === 'products') return `/products/${id}`;
  if (module === 'suppliers') return `/suppliers/${id}`;
  return '/ledger';
}

function supplierTitle(type: string, supplier: string): string {
  if (type === 'SUPPLIER_PAYMENT') return `Payment to ${supplier}`;
  if (type === 'SUPPLIER_DEBT') return `Debt to ${supplier}`;
  if (type === 'SUPPLIER_CREDIT') return `Credit from ${supplier}`;
  return `Supplier balance adjusted for ${supplier}`;
}
