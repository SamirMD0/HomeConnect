import { Prisma, Role } from '@prisma/client';
import { receivingMovementRelation, serializeMovement } from './inventory.repository';
import { prisma } from '../../lib/prisma';
import { AuthorizationError, NotFoundError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';

export interface StockView {
  quantity: number;
  total: number;
  unassigned?: number;
  inTransit?: number;
  branches: Array<{ branchId: string; name: string; isActive: boolean; quantity: number; openedAt: string | null }>;
}
type Viewer = { userId: string; role: string };

/** Re-reads roles and grants; no JWT, query parameter or guessed ID authorizes a
 * balance. Staff's total is the sum of their permitted locations only. */
export class StockReadService {
  static async catalogSelection(viewer: Viewer, scope: BranchScope, status?: string, sortStock = false) {
    if (!status && !sortStock) return {};
    const products = await prisma.product.findMany({ select: { id: true, trackStock: true, lowStockThreshold: true, _count: { select: { stockMovements: true } } } });
    const views = await this.getMany(products.map((product) => product.id), viewer, scope);
    const ids = products.filter((product) => {
      const quantity = views.get(product.id)!.quantity;
      if (!status) return true;
      if (status === 'NOT_IN_INVENTORY') return !product.trackStock && quantity === 0 && product._count.stockMovements === 0;
      const derived = !product.trackStock ? 'NOT_TRACKED' : quantity === 0 ? 'OUT_OF_STOCK' : product.lowStockThreshold !== null && quantity <= product.lowStockThreshold ? 'LOW_STOCK' : 'IN_STOCK';
      return derived === status;
    }).map((product) => product.id);
    return { ...(status ? { stockIds: ids } : {}), ...(sortStock ? { stockQuantities: Object.fromEntries([...views].map(([id, view]) => [id, view.quantity])) } : {}) };
  }
  static async policy(viewer: Viewer, scope: BranchScope) {
    const user = await prisma.user.findUnique({ where: { id: viewer.userId }, select: { isActive: true, deletedAt: true, role: true } });
    if (!user?.isActive || user.deletedAt) throw new AuthorizationError('No stock access');
    const admin = user.role === Role.ADMIN;
    const branches = await prisma.branch.findMany({
      where: admin ? {} : { isActive: true, userAccess: { some: { userId: viewer.userId } } },
      select: { id: true, name: true, isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const allowedIds = branches.map((branch) => branch.id);
    if (!admin && !allowedIds.length) throw new AuthorizationError('No branch access');
    if (scope.mode === 'single' && (scope.branchIds.length !== 1 || !allowedIds.includes(scope.branchIds[0]))) throw new NotFoundError('Branch not found or no access');
    return { admin, branches, branchIds: scope.mode === 'single' ? scope.branchIds : allowedIds };
  }

  static async get(productId: string, viewer: Viewer, scope: BranchScope): Promise<StockView> {
    const views = await this.getMany([productId], viewer, scope);
    const view = views.get(productId);
    if (!view) throw new NotFoundError('Product not found');
    return view;
  }

  static async getMany(productIds: string[], viewer: Viewer, scope: BranchScope): Promise<Map<string, StockView>> {
    const policy = await this.policy(viewer, scope);
    if (!productIds.length) return new Map();
    const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: {
      id: true, stockQuantity: true, unassignedQuantity: true,
      branchStock: { where: { branchId: { in: policy.branches.map((branch) => branch.id) } }, select: { branchId: true, quantity: true, openedAt: true } },
    } });
    const transit = policy.admin ? await prisma.stockTransferLine.groupBy({ by: ['productId'], where: { productId: { in: productIds }, transfer: { status: 'SENT' } }, _sum: { quantity: true } }) : [];
    const transitByProduct = new Map(transit.map((row) => [row.productId, row._sum.quantity ?? 0]));
    return new Map(products.map((product) => {
      const rows = new Map(product.branchStock.map((row) => [row.branchId, row]));
      const permittedTotal = product.branchStock.reduce((sum, row) => sum + row.quantity, 0);
      const quantity = scope.mode === 'single' ? rows.get(policy.branchIds[0])?.quantity ?? 0 : policy.admin ? product.stockQuantity : permittedTotal;
      return [product.id, {
        quantity, total: policy.admin ? product.stockQuantity : permittedTotal,
        ...(policy.admin ? { unassigned: product.unassignedQuantity, inTransit: transitByProduct.get(product.id) ?? 0 } : {}),
        branches: policy.branches.map((branch) => ({
          branchId: branch.id, name: branch.name, isActive: branch.isActive, quantity: rows.get(branch.id)?.quantity ?? 0, openedAt: rows.get(branch.id)?.openedAt?.toISOString() ?? null,
        })),
      }];
    }));
  }

  static async movements(input: { productId?: string; branchId?: string; movementType?: string; createdById?: string; from?: Date; to?: Date; page?: number; pageSize?: number }, viewer: Viewer, scope: BranchScope) {
    const policy = await this.policy(viewer, scope);
    const filter = input.branchId;
    if (filter && filter !== 'unassigned' && !policy.branchIds.includes(filter)) throw new NotFoundError('Branch not found or no access');
    if (filter === 'unassigned' && (!policy.admin || scope.mode !== 'all')) throw new NotFoundError('Stock location not found');
    const where: Prisma.StockMovementWhereInput = {
      ...(policy.admin && scope.mode === 'all' && !filter ? {} : { branchId: filter === 'unassigned' ? null : filter ? filter : { in: policy.branchIds } }),
      ...(input.productId ? { productId: input.productId } : {}),
      ...(input.movementType ? { movementType: input.movementType as Prisma.EnumStockMovementTypeFilter } : {}),
      ...(input.createdById ? { createdById: input.createdById } : {}),
      ...(input.from || input.to ? { createdAt: { ...(input.from ? { gte: input.from } : {}), ...(input.to ? { lte: input.to } : {}) } } : {}),
    };
    const page = input.page ?? 1, pageSize = input.pageSize ?? 25;
    const [items, total] = await Promise.all([
      prisma.stockMovement.findMany({ where, include: { branch: { select: { id: true, name: true } }, product: { select: { id: true, sku: true, name: true } }, createdBy: { select: { id: true, fullName: true, username: true } }, supplierReceivingItem: receivingMovementRelation, supplierReceivingItemReversal: receivingMovementRelation, salesFulfillmentMovement: { select: { salesOrder: { select: { id: true, orderNumber: true } } } }, salesFulfillmentReversalMovement: { select: { salesOrder: { select: { id: true, orderNumber: true } } } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      prisma.stockMovement.count({ where }),
    ]);
    return { items: items.map(serializeMovement), total, page, pageSize };
  }

  static async products(input: { search?: string; page?: number; pageSize?: number }, viewer: Viewer, scope: BranchScope, lowOnly = false, onboardingOnly = false) {
    const products = await prisma.product.findMany({ where: { isActive: true, ...(input.search ? { OR: ['name','model','sku','barcode'].map((field) => ({ [field]: { contains: input.search, mode: 'insensitive' } })) } : {}) }, select: { id: true, sku: true, name: true, model: true, brand: true, barcode: true, trackStock: true, lowStockThreshold: true } });
    const views = await this.getMany(products.map((product) => product.id), viewer, scope);
    const items = products.map((product) => {
      const stock = views.get(product.id)!;
      const opened = scope.mode === 'single' && stock.branches.find((row) => row.branchId === scope.branchIds[0])?.openedAt;
      return { ...product, productId: product.id, stockQuantity: stock.quantity, stock, stockStatus: !product.trackStock ? 'NOT_TRACKED' : stock.quantity === 0 ? 'OUT_OF_STOCK' : product.lowStockThreshold !== null && stock.quantity <= product.lowStockThreshold ? 'LOW_STOCK' : 'IN_STOCK', status: opened ? 'ONBOARDED' : !product.trackStock && stock.quantity === 0 ? 'NOT_IN_INVENTORY' : 'PENDING_ONBOARDING' };
    }).filter((product) => (!lowOnly || product.trackStock && (product.stockQuantity === 0 || product.lowStockThreshold !== null && product.stockQuantity <= product.lowStockThreshold)) && (!onboardingOnly || product.status !== 'ONBOARDED'));
    const page = input.page ?? 1, pageSize = input.pageSize ?? 25;
    return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
  }
}
