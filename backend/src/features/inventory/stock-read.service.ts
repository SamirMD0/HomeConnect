import { DEFAULT_LOW_STOCK_LIMIT } from '../../../../shared/low-stock';
import { Prisma, Role } from '@prisma/client';
import { receivingMovementRelation, serializeMovement } from './inventory.repository';
import { prisma } from '../../lib/prisma';
import { deriveProductStockStatus } from '../service/products/product-stock';
import { AppError, AuthorizationError, NotFoundError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { escapeLikePattern } from '../../lib/search-normalize';
import { stockPageSql, stockSelectionSql } from './stock-selection.sql';

export interface StockView {
  counted: boolean;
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
    const policy = await this.policy(viewer, scope);
    return { stockQuery: stockSelectionSql(policy.branchIds, policy.admin && scope.mode === 'all') };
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
        counted: product.branchStock.some(row => policy.branchIds.includes(row.branchId) && !!row.openedAt),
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
      prisma.stockMovement.findMany({ where, include: { warehouse: { select: { id: true, name: true } }, branch: { select: { id: true, name: true } }, product: { select: { id: true, sku: true, name: true } }, createdBy: { select: { id: true, fullName: true, username: true } }, supplierReceivingItem: receivingMovementRelation, supplierReceivingItemReversal: receivingMovementRelation, salesFulfillmentMovement: { select: { salesOrder: { select: { id: true, orderNumber: true } } } }, salesFulfillmentReversalMovement: { select: { salesOrder: { select: { id: true, orderNumber: true } } } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      prisma.stockMovement.count({ where }),
    ]);
    return { items: items.map(serializeMovement), total, page, pageSize };
  }

  static async products(input: { search?: string; page?: number; pageSize?: number }, viewer: Viewer, scope: BranchScope, lowOnly = false, onboardingOnly = false) {
    const policy = await this.policy(viewer, scope);
    const selection = stockSelectionSql(policy.branchIds, policy.admin && scope.mode === 'all');
    const conditions = [Prisma.sql`p."isActive"`];
    if (input.search) {
      const pattern = '%' + escapeLikePattern(input.search) + '%';
      conditions.push(Prisma.sql`p.name ILIKE ${pattern} OR p.model ILIKE ${pattern} OR p.sku ILIKE ${pattern} OR p.barcode ILIKE ${pattern}`);
    }
    if (onboardingOnly && scope.mode !== 'single') throw new AppError('Choose one branch for onboarding.', 400, 'BRANCH_REQUIRED');
    if (lowOnly) conditions.push(Prisma.sql`p."trackStock" AND ((${selection.quantity}=0 AND ${selection.opened} IS NOT NULL) OR (${selection.quantity}>0 AND ${selection.quantity}<=COALESCE(p."lowStockThreshold", ${DEFAULT_LOW_STOCK_LIMIT})))`);
    if (onboardingOnly && scope.mode === 'single') conditions.push(Prisma.sql`${selection.opened} IS NULL`);
    const page = input.page ?? 1, pageSize = input.pageSize ?? 25;
    const selected = await stockPageSql(selection, conditions, Prisma.sql`p.name ASC, p.id ASC`, (page-1)*pageSize, pageSize);
    const rows = await prisma.product.findMany({ where: { id: { in: selected.ids } }, select: { id: true, sku: true, name: true, model: true, brand: true, barcode: true, trackStock: true, lowStockThreshold: true } });
    const byId = new Map(rows.map(row => [row.id, row]));
    const products = selected.ids.map(id => byId.get(id)!);
    const views = await this.getMany(products.map((product) => product.id), viewer, scope);
    const items = products.map((product) => {
      const stock = views.get(product.id)!;
      const opened = scope.mode === 'single' && stock.branches.find((row) => row.branchId === scope.branchIds[0])?.openedAt;
      return { ...product, productId: product.id, stockQuantity: stock.quantity, stock, stockStatus: deriveProductStockStatus({ ...product, stockQuantity: stock.quantity, counted: stock.counted }), status: opened ? 'ONBOARDED' : !product.trackStock && stock.quantity === 0 ? 'NOT_IN_INVENTORY' : 'PENDING_ONBOARDING' };
    });
    return { items, total: selected.total, page, pageSize };
  }

  static async summary(viewer: Viewer, scope: BranchScope) {
    const policy = await this.policy(viewer, scope);
    const selection = stockSelectionSql(policy.branchIds, policy.admin && scope.mode === 'all');
    const [result] = await prisma.$queryRaw<Array<{ trackedProducts: number; lowStockProducts: number; outOfStockProducts: number; totalUnits: bigint }>>(Prisma.sql`
      SELECT COUNT(*) FILTER (WHERE p."trackStock")::integer AS "trackedProducts",
      COUNT(*) FILTER (WHERE p."trackStock" AND ${selection.quantity}>0 AND ${selection.quantity}<=COALESCE(p."lowStockThreshold", ${DEFAULT_LOW_STOCK_LIMIT}))::integer AS "lowStockProducts",
      COUNT(*) FILTER (WHERE p."trackStock" AND ${selection.quantity}=0 AND ${selection.opened} IS NOT NULL)::integer AS "outOfStockProducts",
      COALESCE(SUM(${selection.quantity}) FILTER (WHERE p."trackStock"),0)::bigint AS "totalUnits"
      FROM products p ${selection.join} WHERE p."isActive"`);
    return { ...result, totalUnits: Number(result.totalUnits) };
  }
}
