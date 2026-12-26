import { Prisma } from '@prisma/client';
import { matchesSearch } from '../../../../../shared/search-fold';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import type { BranchScope } from '../../branches/branch-scope';
import { assertIdempotentReplay, createIdempotencyFingerprint } from '../../financial/infrastructure/idempotency';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { BranchStockService } from '../branch-stock.service';
import { StockReadService } from '../stock-read.service';
import { assertWarehouse, placeShortage, shopFloorOf, warehouseQuantities } from './warehouse-places';
import type { CreateWarehouseInput, MoveHistoryInput, MoveStockInput, UpdateWarehouseInput, WarehouseProductsInput } from './warehouses.validator';

type User = { userId: string; role: string };
const SHOP_FLOOR = 'Shop floor';
const adminOnly = (userId: string, recordId?: string) => requireCurrentAdmin(userId, { action: 'MANAGE_WAREHOUSE', recordType: 'WAREHOUSE', recordId, domainLabel: 'warehouse changes' });
const duplicateName = (error: unknown): never => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new AppError('This branch already has a warehouse with that name. / يوجد مستودع بهذا الاسم في هذا الفرع.', 409, 'WAREHOUSE_NAME_TAKEN');
  throw error;
};
const serialize = (row: Prisma.WarehouseGetPayload<object>) => ({
  id: row.id, branchId: row.branchId, name: row.name, contact: row.contact, phone: row.phone,
  capacity: row.capacity, isActive: row.isActive, createdAt: row.createdAt,
});

/** The warehouse if the viewer may see its branch; otherwise it does not exist for them. */
async function visibleWarehouse(warehouseId: string, user: User, scope: BranchScope) {
  const policy = await StockReadService.policy(user, scope);
  const warehouse = await prisma.warehouse.findUnique({ where: { id: warehouseId } });
  if (!warehouse || !policy.branchIds.includes(warehouse.branchId)) throw new NotFoundError('Warehouse not found / المستودع غير موجود');
  return warehouse;
}

export class WarehousesService {
  static async create(input: CreateWarehouseInput, user: User, scope: BranchScope) {
    const branchId = BranchStockService.writeBranch(scope);
    await adminOnly(user.userId);
    const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { isActive: true } });
    if (!branch?.isActive) throw new NotFoundError('Branch not found or inactive');
    const row = await prisma.warehouse.create({ data: {
      branchId, name: input.name, contact: input.contact ?? null, phone: input.phone ?? null,
      capacity: input.capacity ?? null, isActive: input.isActive ?? true, createdById: user.userId,
    } }).catch(duplicateName);
    return serialize(row);
  }

  static async update(warehouseId: string, input: UpdateWarehouseInput, user: User, scope: BranchScope) {
    await adminOnly(user.userId, warehouseId);
    await visibleWarehouse(warehouseId, user, scope);
    return runFinancialTransaction(async (tx) => {
      if (input.isActive === false && await tx.warehouseStock.findFirst({ where: { warehouseId, quantity: { gt: 0 } }, select: { id: true } })) {
        throw new AppError('This warehouse still holds stock. Move it out first. / لا يزال في هذا المستودع بضاعة. انقلها أولًا.', 409, 'WAREHOUSE_HAS_STOCK');
      }
      return serialize(await tx.warehouse.update({ where: { id: warehouseId }, data: {
        name: input.name, contact: input.contact, phone: input.phone, capacity: input.capacity, isActive: input.isActive,
      } }));
    }).catch(duplicateName);
  }

  /** Used pieces and utilization are worked out here, never stored. Capacity is
   * information only: nothing is refused for going over it. */
  static async list(user: User, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const [rows, used] = await Promise.all([
      prisma.warehouse.findMany({ where: { branchId: { in: policy.branchIds } }, include: { branch: { select: { name: true } } }, orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }] }),
      prisma.warehouseStock.groupBy({ by: ['warehouseId'], where: { branchId: { in: policy.branchIds }, quantity: { gt: 0 } }, _sum: { quantity: true }, _count: { _all: true } }),
    ]);
    const byId = new Map(used.map((row) => [row.warehouseId, row]));
    return rows.map((row) => {
      const pieces = byId.get(row.id)?._sum.quantity ?? 0;
      return {
        ...serialize(row), branchName: row.branch.name, used: pieces, products: byId.get(row.id)?._count._all ?? 0,
        utilization: row.capacity ? Math.round((pieces / row.capacity) * 1000) / 10 : null,
      };
    });
  }

  static async products(warehouseId: string, input: WarehouseProductsInput, user: User, scope: BranchScope) {
    await visibleWarehouse(warehouseId, user, scope);
    const page = input.page ?? 1, pageSize = input.pageSize ?? 25;
    const here: Prisma.WarehouseStockWhereInput = { warehouseId, quantity: { gt: 0 } };
    let where = here;
    if (input.search?.trim()) {
      // The same Arabic-tolerant match as the phone's own copy, over what this one warehouse holds.
      const held = await prisma.warehouseStock.findMany({
        where: here, select: { id: true, branchStock: { select: { product: { select: { name: true, model: true, sku: true, barcode: true } } } } },
      });
      where = { id: { in: held.filter(({ branchStock: { product } }) => matchesSearch(input.search!, {
        name: product.name, code: [product.model, product.sku, product.barcode].filter(Boolean).join(' '),
      })).map((row) => row.id) } };
    }
    const [rows, total] = await Promise.all([
      prisma.warehouseStock.findMany({
        where, skip: (page - 1) * pageSize, take: pageSize,
        orderBy: [{ branchStock: { product: { name: 'asc' } } }, { id: 'asc' }],
        select: { productId: true, quantity: true, branchStock: { select: { quantity: true, product: { select: { name: true, model: true, sku: true, barcode: true } } } } },
      }),
      prisma.warehouseStock.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({ productId: row.productId, ...row.branchStock.product, quantity: row.quantity, branchTotal: row.branchStock.quantity })),
      total, page, pageSize,
    };
  }

  static async productPlaces(productId: string, user: User, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) throw new NotFoundError('Product not found');
    const branches = await Promise.all(policy.branches.filter((branch) => policy.branchIds.includes(branch.id)).map(async (branch) => {
      const [stock, warehouses, held] = await Promise.all([
        prisma.productBranchStock.findUnique({ where: { productId_branchId: { productId, branchId: branch.id } }, select: { quantity: true } }),
        prisma.warehouse.findMany({ where: { branchId: branch.id }, select: { id: true, name: true, isActive: true }, orderBy: { name: 'asc' } }),
        warehouseQuantities(prisma, productId, branch.id),
      ]);
      const total = stock?.quantity ?? 0;
      return {
        branchId: branch.id, branchName: branch.name, total, shopFloor: shopFloorOf(total, held),
        warehouses: warehouses.filter((row) => row.isActive).map((row) => ({ id: row.id, name: row.name, quantity: held.find((item) => item.id === row.id)?.quantity ?? 0 })),
      };
    }));
    return { productId, branches };
  }

  /** Changes where the pieces stand and nothing else: no stock movement, cost or
   * accounting. The record of who moved what is the WarehouseMove row. */
  static async move(input: MoveStockInput, user: User, scope: BranchScope) {
    const branchId = BranchStockService.writeBranch(scope);
    const { productId, quantity, idempotencyKey } = input;
    const from = input.fromWarehouseId ?? null, to = input.toWarehouseId ?? null;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new ValidationError('Quantity must be a whole number greater than zero');
    if (from === to) throw new ValidationError('Choose two different places / اختر مكانين مختلفين');
    const fingerprint = createIdempotencyFingerprint({ userId: user.userId, payload: { branchId, productId, quantity, from, to } });
    return runFinancialTransaction(async (tx) => {
      await BranchStockService.assertAccess(tx, user.userId, branchId);
      const previous = await tx.warehouseMove.findUnique({ where: { idempotencyKey } });
      if (previous) {
        assertIdempotentReplay({ existingFingerprint: previous.fingerprint, incomingFingerprint: fingerprint });
        return previous;
      }
      const source = from ? await assertWarehouse(tx, from, branchId) : null;
      if (to) await assertWarehouse(tx, to, branchId);
      const branch = await tx.productBranchStock.findUnique({ where: { productId_branchId: { productId, branchId } } });
      const total = branch?.quantity ?? 0;
      const held = await warehouseQuantities(tx, productId, branchId);
      const have = source ? held.find((row) => row.id === source.id)?.quantity ?? 0 : shopFloorOf(total, held);
      if (quantity > have) throw placeShortage(source?.name ?? null, have, total, held);
      // Rewriting the branch row holds it against a concurrent sale, and sends
      // the product to the phones again.
      await tx.productBranchStock.updateMany({ where: { productId, branchId, quantity: total }, data: { quantity: total } });
      if (from) await tx.warehouseStock.update({ where: { warehouseId_productId: { warehouseId: from, productId } }, data: { quantity: { decrement: quantity } } });
      if (to) {
        await tx.warehouseStock.upsert({
          where: { warehouseId_productId: { warehouseId: to, productId } },
          create: { warehouseId: to, branchId, productId, quantity },
          update: { quantity: { increment: quantity } },
        });
      }
      return tx.warehouseMove.create({ data: { idempotencyKey, fingerprint, branchId, productId, quantity, fromWarehouseId: from, toWarehouseId: to, createdById: user.userId } });
    });
  }

  static async moves(input: MoveHistoryInput, user: User, scope: BranchScope) {
    const policy = await StockReadService.policy(user, scope);
    const page = input.page ?? 1, pageSize = input.pageSize ?? 25;
    const where: Prisma.WarehouseMoveWhereInput = {
      branchId: { in: policy.branchIds },
      productId: input.productId,
      ...(input.warehouseId ? { OR: [{ fromWarehouseId: input.warehouseId }, { toWarehouseId: input.warehouseId }] } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.warehouseMove.findMany({
        where, skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { product: { select: { name: true } }, fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } }, createdBy: { select: { fullName: true } } },
      }),
      prisma.warehouseMove.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id, branchId: row.branchId, productId: row.productId, productName: row.product.name, quantity: row.quantity,
        fromWarehouseId: row.fromWarehouseId, toWarehouseId: row.toWarehouseId,
        from: row.fromWarehouse?.name ?? SHOP_FLOOR, to: row.toWarehouse?.name ?? SHOP_FLOOR,
        byName: row.createdBy.fullName, createdAt: row.createdAt,
      })),
      total, page, pageSize,
    };
  }
}
