import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { buildSyncRecord } from '../sync-feed.service';
import type { BranchScope } from '../../branches/branch-scope';
import { chequeSnapshotWhere, voucherCutoff } from '../treasury-records';
import { ACTIVE_ADMIN } from '../../service/service-jobs/service-jobs.repository';
import { serviceJobSnapshotWhere } from '../service-job-records';
import { stockTransferSnapshotWhere } from '../stock-transfer-records';
import { printJobSnapshotWhere } from '../print-job-records';
import { stockExceptionSnapshotWhere } from '../stock-exception-records';
import { returnRequestSnapshotWhere, salesReturnSnapshotWhere } from '../sales-return-records';
import { warehouseMoveSnapshotWhere } from '../warehouse-records';
import { isUserScopedEntity } from '../../../../../shared/user-scoped-records';
import { notificationCutoff } from '../../notifications/notifications.service';

export const snapshotEntities = ['product', 'customer', 'supplier', 'supplier_bill', 'branch', 'category', 'user', 'sales_order',
  'treasury_box', 'expense_category', 'treasury_voucher', 'cheque', 'service_job',
  'transfer_branch', 'stock_transfer_out', 'stock_transfer_in',
  'sales_return', 'sales_return_request', 'sales_return_request_all', 'print_job',
  // M8, last so a snapshot already in progress keeps its place.
  'notification', 'activity_feed',
  // M9, after M8 for the same reason.
  'stock_exception',
  // M10: the last 60 days of USD to LBP rates, for the phone's New sale.
  'exchange_rate',
  // B04C1, after M10 for the same reason.
  'warehouse', 'warehouse_stock', 'warehouse_move',
  // The admins who may take a repair; last for the same reason.
  'repairer'] as const;
/** User-scoped records (vouchers, a user's own return requests) go only to a relay that keeps them to their user. */
export const snapshotEntitiesFor = (userRecords: boolean) =>
  snapshotEntities.filter(entity => userRecords || !isUserScopedEntity(entity));
export async function snapshotCursor(): Promise<string | null> {
  try {
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74103, 1)`;
      return ((await tx.syncChange.aggregate({ _max: { seq: true } }))._max.seq ?? 0n).toString();
    });
  } catch (error) {
    const e = error as { code?: string; meta?: { code?: string } };
    if (e.code === '55P03' || e.meta?.code === '55P03') return null;
    throw error;
  }
}
export async function systemScope(): Promise<BranchScope> {
  return { mode: 'all', branchIds: (await prisma.branch.findMany({ select: { id: true } })).map(branch => branch.id) };
}

export async function sourcePage(entity: string, after: string, cutoff: string, scope: BranchScope, deadline = Infinity) {
  const base = { where: { id: { gt: after || undefined } }, orderBy: { id: 'asc' as const }, take: 200 };
  const selected = { id: true, branchId: true } as const;
  let rows: { id: string; branchId?: string | null; billGroupId?: string | null }[];
  switch (entity) {
    case 'product': rows = await prisma.product.findMany({ ...base, select: { id: true } }); break;
    case 'customer': rows = await prisma.customer.findMany({ ...base, where: { ...base.where, deletedAt: null }, select: selected }); break;
    case 'supplier': rows = await prisma.supplier.findMany({ ...base, select: selected }); break;
    case 'supplier_bill': rows = await prisma.supplierReceivingReceipt.findMany({ ...base,
      where: { ...base.where, deletedAt: null, replacedAt: null, supplierReceivingId: null, supplierTransactionId: null },
      select: { ...selected, billGroupId: true } }); break;
    case 'branch': rows = await prisma.branch.findMany({ ...base, select: { id: true } }); break;
    case 'category': rows = await prisma.category.findMany({ ...base, select: { id: true } }); break;
    case 'user': rows = await prisma.user.findMany({ ...base, where: { ...base.where, isActive: true, deletedAt: null }, select: { id: true } }); break;
    case 'treasury_box': rows = await prisma.cashBox.findMany({ ...base, select: selected }); break;
    case 'expense_category': rows = await prisma.expenseCategory.findMany({ ...base, select: { id: true } }); break;
    case 'treasury_voucher': rows = await prisma.treasuryVoucher.findMany({ ...base,
      where: { ...base.where, createdAt: { gte: voucherCutoff() } }, select: selected }); break;
    case 'cheque': rows = await prisma.cheque.findMany({ ...base, where: { ...base.where, ...chequeSnapshotWhere() }, select: selected }); break;
    case 'service_job': rows = await prisma.serviceJob.findMany({ ...base, where: { ...base.where, ...serviceJobSnapshotWhere() }, select: selected }); break;
    case 'sales_order': rows = await prisma.salesOrder.findMany({ ...base, where: { ...base.where, orderDate: { gte: new Date(cutoff) } }, select: selected }); break;
    case 'transfer_branch': rows = await prisma.branch.findMany({ ...base, select: { id: true } }); break;
    case 'stock_transfer_out': rows = (await prisma.stockTransfer.findMany({ ...base, where: { ...base.where, ...stockTransferSnapshotWhere() },
      select: { id: true, fromBranchId: true } })).map(row => ({ id: row.id, branchId: row.fromBranchId })); break;
    case 'stock_transfer_in': rows = (await prisma.stockTransfer.findMany({ ...base, where: { ...base.where, ...stockTransferSnapshotWhere() },
      select: { id: true, toBranchId: true } })).map(row => ({ id: row.id, branchId: row.toBranchId })); break;
    case 'sales_return': rows = await prisma.salesReturn.findMany({ ...base, where: { ...base.where, ...salesReturnSnapshotWhere() }, select: selected }); break;
    case 'sales_return_request': case 'sales_return_request_all':
      rows = (await prisma.salesReturnRequest.findMany({ ...base, where: { ...base.where, ...returnRequestSnapshotWhere() },
        select: { id: true, salesOrder: { select: { branchId: true } } } })).map(row => ({ id: row.id, branchId: row.salesOrder.branchId })); break;
    case 'print_job': rows = await prisma.printJob.findMany({ ...base, where: { ...base.where, ...printJobSnapshotWhere() }, select: { id: true, branchId: true } }); break;
    case 'notification': rows = await prisma.userNotification.findMany({ ...base, where: { ...base.where, createdAt: { gte: notificationCutoff() } }, select: { id: true } }); break;
    case 'activity_feed': rows = (await prisma.branch.findMany({ ...base, where: { ...base.where, isActive: true }, select: { id: true } })).map(row => ({ id: row.id, branchId: row.id })); break;
    case 'stock_exception': rows = await prisma.stockException.findMany({ ...base, where: { ...base.where, ...stockExceptionSnapshotWhere() }, select: selected }); break;
    case 'warehouse': rows = await prisma.warehouse.findMany({ ...base, select: selected }); break;
    case 'warehouse_stock': rows = await prisma.warehouseStock.findMany({ ...base, where: { ...base.where, quantity: { gt: 0 } }, select: selected }); break;
    case 'warehouse_move': rows = await prisma.warehouseMove.findMany({ ...base, where: { ...base.where, ...warehouseMoveSnapshotWhere() }, select: selected }); break;
    case 'exchange_rate': {
      // Recent rates, plus the one in force today however old it is.
      const current = await prisma.exchangeRate.findFirst({ where: { fromCurrency: 'USD', toCurrency: 'LBP', effectiveFrom: { lte: new Date() } },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }], select: { id: true } });
      rows = await prisma.exchangeRate.findMany({ ...base, where: { ...base.where,
        OR: [{ effectiveFrom: { gte: new Date(Date.now() - 60 * 86400000) } }, ...(current ? [{ id: current.id }] : [])] }, select: { id: true } });
      break;
    }
    case 'repairer': rows = await prisma.user.findMany({ ...base, where: { ...base.where, ...ACTIVE_ADMIN }, select: { id: true } }); break;
    default: throw new Error('Unsupported snapshot entity');
  }
  const records = [];
  const seen = new Set<string>();
  let processed = 0;
  let lastId = after;
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    processed++; lastId = row.id;
    const id = entity === 'supplier_bill' ? row.billGroupId ?? row.id : row.id;
    if (seen.has(id)) continue;
    seen.add(id);
    const owner = entity === 'branch' ? id : row.branchId;
    const rowScope = owner && !scope.branchIds.includes(owner)
      ? { mode: 'all' as const, branchIds: [...scope.branchIds, owner] } : scope;
    const record = await buildSyncRecord({ entity, entityId: id, branchId: row.branchId ?? null }, rowScope);
    if (record) records.push(record);
  }
  return { records, after: lastId, done: processed === rows.length && rows.length < 200 };
}

export const saveProgress = async (data: Prisma.SyncWorkerStateUpdateInput) => prisma.syncWorkerState.update({ where: { id: 1 }, data });
