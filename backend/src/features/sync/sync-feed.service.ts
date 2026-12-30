import { Prisma, type SyncChange } from '@prisma/client';
import { deviceRole } from './device-role';
import { prisma } from '../../lib/prisma';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { CustomersService } from '../../services/customers.service';
import type { BranchScope } from '../branches/branch-scope';
import { branchSelect } from '../branches/branches.repository';
import { assertRecordInScope } from '../branches/parent-branch';
import { CategoriesService } from '../categories/categories.service';
import { documentBranch } from '../documents/document-branch';
import { customerDeposits } from '../treasury/deposits/deposit-list';
import { ProductsService } from '../service/products/products.service';
import { SalesOrdersService } from '../sales/sales-orders/sales-orders.service';
import { SuppliersService } from '../suppliers/suppliers/suppliers.service';
import { SupplierPurchasesService } from '../suppliers/purchases/supplier-purchases.service';
import { supplierPurchaseListSchema } from '../suppliers/purchases/supplier-purchases.validator';
import { SupplierTransactionsService } from '../suppliers/transactions/supplier-transactions.service';
import { supplierTransactionListQuerySchema } from '../suppliers/transactions/supplier-transactions.validator';
import { getUnlinkedBill } from '../suppliers/receipts/receipts.service';
import { CustomerFinancialSummaryService } from '../financial/customer-summary/customer-financial-summary.service';
import { customerFinancialSummaryQuerySchema } from '../financial/customer-summary/customer-financial-summary.validator';
import { InventoryService } from '../inventory/inventory.service';
import { isUserScopedEntity } from '../../../../shared/user-scoped-records';
import { loadCheque, loadExpenseCategory, loadTreasuryBox, loadTreasuryVoucher } from './treasury-records';
import { ServiceJobsRepository } from '../service/service-jobs/service-jobs.repository';
import { loadServiceJob } from './service-job-records';
import { loadStockTransfer } from './stock-transfer-records';
import { loadPrintJob } from './print-job-records';
import { loadStockException } from './stock-exception-records';
import { loadCardStatus } from './card-status';
import { loadWarehouse, loadWarehouseMove, loadWarehouseStock } from './warehouse-records';
import { isProductCostMissing } from '../../../../shared/product-cost-missing';
import { loadReturnRequest, loadSalesReturn } from './sales-return-records';
import { NotificationsService } from '../notifications/notifications.service';
import { ACTIVITY_SOURCE_ENTITIES, loadActivityFeed } from './activity-feed-records';

/** `userId`: a user-scoped record, for that user's phones only (see shared/user-scoped-records). */
export type SyncRecord =
  | { entity: string; id: string; branchId: string | null; minRole?: 'ADMIN' | null; userId?: string; op: 'delete' }
  | { entity: string; id: string; branchId: string | null; minRole?: 'ADMIN' | null; userId?: string; op: 'upsert'; data: unknown };
/**
 * Who may receive user-scoped records from this read: 'all' for the worker
 * (the relay sends each to its owner), one user id for a phone on the shop
 * Wi-Fi, or none (an older relay that cannot keep them apart).
 */
export type UserRecords = 'all' | { userId: string } | undefined;

async function loadRecord(change: Pick<SyncChange, 'entity' | 'entityId'>, scope: BranchScope): Promise<unknown | null> {
  const id = change.entityId;
  switch (change.entity) {
    case 'product': {
      const product = await ProductsService.getCatalogRecord(id);
      const balances = await prisma.product.findUniqueOrThrow({ where: { id }, select: {
        averageCostUsd: true, inventoryValueUsd: true, valuedQuantity: true, costBasis: true, costPrice: true,
        unassignedQuantity: true, lowStockThreshold: true,
        branchStock: { include: { branch: { select: { name: true } } } },
      } });
      const transit = await prisma.stockTransferLine.aggregate({ where: { productId: id, transfer: { status: 'SENT' } }, _sum: { quantity: true } });
      return { ...product, lowStockThreshold: balances.lowStockThreshold, unassignedQuantity: balances.unassignedQuantity,
        averageCostUsd: balances.averageCostUsd?.toFixed(6) ?? null, inventoryValueUsd: balances.inventoryValueUsd.toFixed(6),
        valuedQuantity: balances.valuedQuantity, costBasis: balances.costBasis,
        // Admin-only (a hidden cost field): lets an admin phone filter products without a cost.
        costMissing: isProductCostMissing(balances),
        inTransitQuantity: transit._sum.quantity ?? 0,
        branchQuantities: balances.branchStock.map(row => ({ branchId: row.branchId, name: row.branch.name, quantity: row.quantity, openedAt: row.openedAt?.toISOString() ?? null })),
        inventory: await InventoryService.getProductInventory(id),
        // Where the product stands on its price card (M6); the PC decides, the phone shows.
        cardStatus: await loadCardStatus(product) };

    }
    case 'customer': {
      const customer = await CustomersService.getCustomerWithFinancial(id, scope);
      return { ...customer, deposits: await customerDeposits(prisma, customer), financialSummary: await CustomerFinancialSummaryService.getCustomerFinancialSummary(id, customerFinancialSummaryQuerySchema.parse({
        includeCancelled: 'false', includePayments: 'false', debtLimit: 100, planLimit: 100,
      })) };
    }
    case 'sales_order': {
      await assertRecordInScope('salesOrder', id, scope);
      const order = await SalesOrdersService.get(id);
      return {
        ...order,
        // Phones resolve current stock/prices through product records. Keep the
        // PC's sale amounts and fulfillment facts, plus convenient product names.
        items: order.items.map(({ inventory, product, ...item }) => ({
          ...item,
          product: product ? {
            id: product.id, name: product.name, model: product.model,
            sku: product.sku, barcode: product.barcode, isActive: product.isActive,
          } : null,
        })),
        ...await documentBranch('salesOrder', id),
      };
    }
    case 'supplier': {
      // Recent purchases and payments ride on the supplier record, so a phone
      // away from the shop can link a bill to one. Every purchase, payment or
      // receiving already re-sends its supplier (sync_capture_supplier_*).
      const [supplier, purchases, transactions] = await Promise.all([
        SuppliersService.get(id, scope),
        SupplierPurchasesService.listForSupplier(id, supplierPurchaseListSchema.parse({ page: 1, pageSize: RECENT_SUPPLIER_ENTRIES }), scope),
        SupplierTransactionsService.listForSupplier(id, supplierTransactionListQuerySchema.parse({ page: 1, pageSize: 100 }), scope),
      ]);
      return {
        ...supplier,
        recentPurchases: purchases.items,
        recentPayments: transactions.items
          .filter((row: { type: string; status: string }) => row.type === 'SUPPLIER_PAYMENT' && row.status === 'ACTIVE')
          .slice(0, RECENT_SUPPLIER_ENTRIES),
      };
    }
    case 'supplier_bill':
      return getUnlinkedBill(id, scope);
    case 'branch':
      return prisma.branch.findFirst({
        where: { id: { equals: id, in: scope.branchIds } }, select: branchSelect,
      });
    case 'category':
      return CategoriesService.get(id);
    case 'treasury_box':
      return loadTreasuryBox(id, scope);
    case 'expense_category':
      return loadExpenseCategory(id);
    case 'cheque':
      return loadCheque(id, scope);
    case 'service_job':
      return loadServiceJob(id, scope);
    // One transfer reaches both branches as one record per side: the relay scopes a record to one branch.
    case 'stock_transfer_out':
      return loadStockTransfer(id, 'from', scope);
    case 'stock_transfer_in':
      return loadStockTransfer(id, 'to', scope);
    // Branch names for the transfer destination picker, like GET /inventory/transfers/branches.
    case 'sales_return':
      return loadSalesReturn(id, scope);
    // The same request, once for its requester (user-scoped) and once for every administrator.
    case 'sales_return_request':
    case 'sales_return_request_all':
      return loadReturnRequest(id, scope);
    // One branch's recent activity (M8); its id is the branch id.
    case 'activity_feed':
      if (!scope.branchIds.includes(id)) return null;
      return (await loadActivityFeed(id)) ?? null;
    // A Missing or Not sellable entry (M9): an ordinary branch record, without cost.
    case 'stock_exception':
      return loadStockException(id, scope);
    case 'warehouse':
      return loadWarehouse(id, scope);
    case 'warehouse_stock':
      return loadWarehouseStock(id, scope);
    case 'warehouse_move':
      return loadWarehouseMove(id, scope);
    // The day's USD to LBP rate (M10): the phone checks a split payment with it; the PC converts again.
    case 'exchange_rate':
      return prisma.exchangeRate.findUnique({ where: { id }, select: { id: true, fromCurrency: true, toCurrency: true, rate: true, effectiveFrom: true } })
        .then((rate) => rate && { ...rate, rate: rate.rate.toFixed(6), effectiveFrom: rate.effectiveFrom.toISOString() });
    case 'transfer_branch':
      return prisma.branch.findUnique({ where: { id }, select: { id: true, name: true, isActive: true } });
    // The admins who may take a workshop repair: names only, for every phone (the user record itself is admin-only).
    case 'repairer':
      return ServiceJobsRepository.repairer(id);
    case 'user':
      return prisma.user.findUnique({
        where: { id, deletedAt: null },
        select: { id: true, username: true, fullName: true, role: true, isActive: true },
      }).then((user) => user && { ...user, role: deviceRole(user.role) });
    default:
      throw new Error(`Unsupported sync entity ${change.entity}`);
  }
}

/** Records only administrators' phones receive (tombstones included). */
const ADMIN_ENTITIES = new Set(['user', 'cheque', 'sales_return_request_all']);

/** Per supplier, on the phone: enough to link a bill, small enough for the free relay. */
const RECENT_SUPPLIER_ENTRIES = 30;

// Snapshot and delta deliberately share the PC's existing read projections.
export async function buildSyncRecord(change: Pick<SyncChange, 'entity' | 'entityId' | 'branchId'>, scope: BranchScope): Promise<SyncRecord | null> {
  try {
    if (change.entity === 'treasury_voucher') {
      const voucher = await loadTreasuryVoucher(change.entityId, scope);
      return voucher && { entity: change.entity, id: change.entityId, branchId: voucher.data.branchId, minRole: null, userId: voucher.userId, op: 'upsert', data: voucher.data };
    }
    if (change.entity === 'print_job') {
      const job = await loadPrintJob(change.entityId, scope);
      return job && { entity: change.entity, id: change.entityId, branchId: job.branchId, minRole: null, userId: job.requestedById, op: 'upsert', data: job };
    }
    if (change.entity === 'notification') {
      const notification = await NotificationsService.loadForSync(change.entityId);
      return notification && { entity: change.entity, id: change.entityId, branchId: null, minRole: null, userId: notification.userId, op: 'upsert', data: notification };
    }
    if (change.entity === 'sales_return_request') {
      const request = await loadReturnRequest(change.entityId, scope);
      return request && { entity: change.entity, id: change.entityId, branchId: request.branchId, minRole: null, userId: request.requestedById, op: 'upsert', data: request };
    }
    const data = await loadRecord(change, scope);
    if (data === null) return null;
    const ownBranch = (data as { branchId?: string }).branchId;
    const branchId = ['product', 'category', 'user', 'expense_category', 'transfer_branch', 'exchange_rate', 'repairer'].includes(change.entity) ? null :
      change.entity === 'branch' || change.entity === 'activity_feed' ? change.entityId : ownBranch ?? change.branchId;
    // Owner withdrawals and capital are admin-only categories. The PC shows its
    // cheque register (amounts, parties, banks) to administrators only.
    const adminOnly = ADMIN_ENTITIES.has(change.entity) || (change.entity === 'expense_category' && (data as { kind: string }).kind !== 'EXPENSE');
    return { entity: change.entity, id: change.entityId, branchId, minRole: adminOnly ? 'ADMIN' : null, op: 'upsert', data };
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

export async function readChanges(afterSeq: bigint | number, limit = 500, scope: BranchScope, options: { deadline?: number; system?: boolean; userRecords?: UserRecords } = {}) {
  if (typeof afterSeq === 'number' && !Number.isSafeInteger(afterSeq)) {
    throw new ValidationError('after must be a safe integer or bigint');
  }
  const after = BigInt(afterSeq);
  if (after < 0n || after > 9223372036854775807n || !Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new ValidationError('Invalid sync cursor or limit');
  }
  const batch = await prisma.$transaction(async tx => {
    // Shared producer locks are held through commit. Waiting exclusively here
    // prevents advancing beyond an earlier sequence from an unfinished writer.
    await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(74103, 1)`;
    const changes = await tx.syncChange.findMany({
      where: { seq: { gt: after } }, orderBy: { seq: 'asc' }, take: limit,
    });
    const next = changes.at(-1)?.seq ?? after;
    const hasMore = changes.length === limit && Boolean(await tx.syncChange.findFirst({
      where: { seq: { gt: next } }, select: { seq: true }, orderBy: { seq: 'asc' },
    }));
    return { changes, next, hasMore };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 30000 }).catch((error: unknown) => {
    if (isLockTimeout(error)) return null;
    throw error;
  });
  if (batch === null) {
    return { records: [], nextSeq: after.toString(), hasMore: false, busy: true as const };
  }
  const { changes, next, hasMore } = batch;
  if (options.system) {
    // A branch can be created after the worker initially resolves its scope.
    // Include ownership observed in this committed batch before projecting it.
    scope = { mode: 'all', branchIds: [...new Set([...scope.branchIds, ...changes.flatMap(row => row.branchId ? [row.branchId] : [])])] };
  }
  const latest = new Map<string, { change: SyncChange; wasInScope: boolean }>();
  for (const change of changes) {
    if (isUserScopedEntity(change.entity) && !options.userRecords) continue;
    const key = `${change.entity}:${change.entityId}`;
    const wasInScope = Boolean(latest.get(key)?.wasInScope) ||
      change.branchId === null || scope.branchIds.includes(change.branchId);
    latest.delete(key);
    latest.set(key, { change, wasInScope });
  }
  const records: SyncRecord[] = [];
  for (const { change, wasInScope } of latest.values()) {
    if (options.deadline !== undefined && Date.now() >= options.deadline) {
      return { records: [], nextSeq: after.toString(), hasMore: false, busy: true as const };
    }
    const tombstone = { entity: change.entity, id: change.entityId, branchId: change.branchId, minRole: ADMIN_ENTITIES.has(change.entity) ? 'ADMIN' as const : null, op: 'delete' as const };
    if (change.op === 'delete') {
      if (wasInScope) records.push(tombstone);
      continue;
    }
    try {
      const built = await buildSyncRecord(change, scope);
      // On the shop Wi-Fi a phone reads only its own user's records; another
      // user's record reads as gone, without its data.
      const record = built?.userId && typeof options.userRecords === 'object' && built.userId !== options.userRecords.userId ? null : built;
      if (record !== null) {
        records.push(record);
      } else if (wasInScope) {
        records.push(tombstone);
      }
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      if (wasInScope) records.push(tombstone);
    }
  }
  // A payment, debt or repair changed: re-send the recent activity of the branches it touched (M8).
  // At most one small record per branch per batch, and only with a source change in it.
  const touched = new Set<string>();
  for (const { change } of latest.values()) {
    if (!ACTIVITY_SOURCE_ENTITIES.has(change.entity)) continue;
    for (const branchId of change.branchId ? [change.branchId] : scope.branchIds) if (scope.branchIds.includes(branchId)) touched.add(branchId);
  }
  for (const branchId of [...touched].sort()) {
    if (options.deadline !== undefined && Date.now() >= options.deadline) {
      return { records: [], nextSeq: after.toString(), hasMore: false, busy: true as const };
    }
    const feed = await buildSyncRecord({ entity: 'activity_feed', entityId: branchId, branchId }, scope);
    if (feed) records.push(feed);
  }
  // Decimal strings preserve PostgreSQL BIGSERIAL cursors in JSON and JS clients.
  return { records, nextSeq: next.toString(), hasMore };
}

function isLockTimeout(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const postgresError = error as { code?: string; meta?: { code?: string } };
  return postgresError.code === '55P03' ||
    (postgresError.code === 'P2010' && postgresError.meta?.code === '55P03');
}
