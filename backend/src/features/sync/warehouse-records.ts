import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import type { BranchScope } from '../branches/branch-scope';

/**
 * Warehouses for the phones (B04C1). Their own branch-scoped entities, so a
 * relay or phone that knows nothing about them just keeps them unread and no
 * branch ever receives another's quantities. No cost field is selected.
 */
export const WAREHOUSE_MOVE_DAYS = 90;
export const warehouseMoveSnapshotWhere = (now = new Date()): Prisma.WarehouseMoveWhereInput => ({ createdAt: { gte: new Date(now.getTime() - WAREHOUSE_MOVE_DAYS * 86400000) } });

export async function loadWarehouse(id: string, scope: BranchScope) {
  const row = await prisma.warehouse.findFirst({ where: { id, branchId: { in: scope.branchIds } },
    select: { id: true, branchId: true, name: true, contact: true, phone: true, capacity: true, isActive: true, createdAt: true } });
  return row && { ...row, createdAt: row.createdAt.toISOString() };
}

/** One product in one warehouse. An emptied row reads as gone, so phones drop it. */
export async function loadWarehouseStock(id: string, scope: BranchScope) {
  return prisma.warehouseStock.findFirst({ where: { id, branchId: { in: scope.branchIds }, quantity: { gt: 0 } },
    select: { id: true, warehouseId: true, branchId: true, productId: true, quantity: true } });
}

export async function loadWarehouseMove(id: string, scope: BranchScope) {
  const row = await prisma.warehouseMove.findFirst({ where: { id, branchId: { in: scope.branchIds }, ...warehouseMoveSnapshotWhere() }, select: {
    id: true, branchId: true, productId: true, quantity: true, fromWarehouseId: true, toWarehouseId: true, createdById: true, createdAt: true,
    product: { select: { name: true, model: true } }, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } }, createdBy: { select: { fullName: true } },
  } });
  if (!row) return null;
  return {
    id: row.id, branchId: row.branchId, productId: row.productId, name: row.product.name, model: row.product.model, quantity: row.quantity,
    fromWarehouseId: row.fromWarehouseId, toWarehouseId: row.toWarehouseId, fromName: row.fromWarehouse?.name ?? null, toName: row.toWarehouse?.name ?? null,
    createdById: row.createdById, createdByName: row.createdBy.fullName, createdAt: row.createdAt.toISOString(),
  };
}
