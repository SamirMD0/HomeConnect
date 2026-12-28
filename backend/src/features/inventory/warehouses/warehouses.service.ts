import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { matchesSearch } from '../../../../../shared/search-fold';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import type { BranchScope } from '../../branches/branch-scope';
import { assertIdempotentReplay, createIdempotencyFingerprint } from '../../financial/infrastructure/idempotency';
import { isRetryableTransactionError, runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { BranchStockService } from '../branch-stock.service';
import { StockReadService } from '../stock-read.service';
import { assertWarehouse, placeShortage, shopFloorOf, warehouseQuantities } from './warehouse-places';
import type { CreateWarehouseInput, MoveHistoryInput, MoveStockBatchInput, MoveStockInput, PlacesInput, UpdateWarehouseInput, WarehouseProductsInput } from './warehouses.validator';

type User = { userId: string; role: string };
const SHOP_FLOOR = 'Shop floor';
const adminOnly = (userId: string, recordId?: string) => requireCurrentAdmin(userId, { action: 'MANAGE_WAREHOUSE', recordType: 'WAREHOUSE', recordId, domainLabel: 'warehouse changes' });
const duplicateName = (error: unknown): never => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new AppError('This branch already has a warehouse with that name. / يوجد مستودع بهذا الاسم في هذا الفرع.', 409, 'WAREHOUSE_NAME_TAKEN');
  throw error;
};
/** A repeat that arrived while the first was still saving: run it again and it finds the saved one. */
const sameRequestRace = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError
  && (error.code === 'P2002' || (error.code === 'P2010' && String(error.meta?.code) === '23505'));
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

  /** Several products between the same two places in one transaction: all move or
   * none does. Every read and write is for all lines at once, never one per line. */
  static async moveMany(input: MoveStockBatchInput, user: User, scope: BranchScope) {
    const branchId = BranchStockService.writeBranch(scope);
    const from = input.fromWarehouseId, to = input.toWarehouseId;
    if (from === to) throw new ValidationError('Choose two different places / اختر مكانين مختلفين');
    // One order for every request: rows are locked in it, and a repeat sent in another order is the same request.
    const lines = [...input.lines].sort((left, right) => left.productId.localeCompare(right.productId));
    const ids = lines.map((line) => line.productId);
    if (new Set(ids).size !== ids.length) throw new ValidationError('List each product only once / اذكر كل منتج مرة واحدة');
    const fingerprint = createIdempotencyFingerprint({ userId: user.userId, payload: { branchId, from, to, lines: lines.map((line) => [line.productId, line.quantity]) } });
    // Each saved row needs its own key: made from the request's, so no schema change is needed.
    const prefix = `moves:${createIdempotencyFingerprint(input.idempotencyKey)}:`;
    const keys = lines.map((_, index) => `${prefix}${index}`);
    const result = (rows: Array<{ id: string; productId: string; quantity: number }>) => ({
      moves: [...rows].sort((left, right) => left.productId.localeCompare(right.productId)).map(({ id, productId, quantity }) => ({ id, productId, quantity })),
      pieces: rows.reduce((sum, row) => sum + row.quantity, 0),
    });
    return runFinancialTransaction(async (tx) => {
      await BranchStockService.assertAccess(tx, user.userId, branchId);
      // The first row carries the whole request's fingerprint, so any other body under this key is refused.
      const previous = await tx.warehouseMove.findUnique({ where: { idempotencyKey: `${prefix}0` }, select: { fingerprint: true } });
      if (previous) {
        assertIdempotentReplay({ existingFingerprint: previous.fingerprint, incomingFingerprint: fingerprint });
        return result(await tx.warehouseMove.findMany({ where: { idempotencyKey: { in: keys } }, select: { id: true, productId: true, quantity: true } }));
      }
      const source = from ? await assertWarehouse(tx, from, branchId) : null;
      if (to) await assertWarehouse(tx, to, branchId);
      await tx.$queryRaw`SELECT "productId" FROM "product_branch_stock" WHERE "branchId" = ${branchId}::uuid AND "productId" = ANY(${ids}::uuid[]) ORDER BY "productId" FOR UPDATE`;
      const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      const names = new Map(products.map((row) => [row.id, row.name]));
      const unknown = ids.filter((productId) => !names.has(productId));
      if (unknown.length) throw new AppError('A product was not found. Nothing was moved. / لم يتم العثور على منتج. لم يُنقل شيء.', 404, 'NOT_FOUND', { lines: unknown.map((productId) => ({ productId, available: 0 })) });
      const totals = new Map((await tx.productBranchStock.findMany({ where: { branchId, productId: { in: ids } }, select: { productId: true, quantity: true } })).map((row) => [row.productId, row.quantity]));
      const held = await tx.warehouseStock.findMany({ where: { branchId, productId: { in: ids }, quantity: { gt: 0 } }, select: { warehouseId: true, productId: true, quantity: true } });
      const atSource = new Map<string, number>();
      for (const row of held) {
        if (from ? row.warehouseId === from : true) atSource.set(row.productId, (atSource.get(row.productId) ?? 0) + row.quantity);
      }
      // Off the shop floor, what there is is the total less everything the warehouses hold.
      const available = (productId: string) => from ? atSource.get(productId) ?? 0 : (totals.get(productId) ?? 0) - (atSource.get(productId) ?? 0);
      const short = lines.filter((line) => line.quantity > available(line.productId));
      if (short.length) {
        const list = short.map((line) => `${names.get(line.productId)} (${available(line.productId)})`).join(', ');
        throw new AppError(
          `Not enough ${source ? `in ${source.name}` : 'on the shop floor'}: ${list}. Nothing was moved. / `
            + `الكمية غير كافية ${source ? `في ${source.name}` : 'على أرض المحل'}: ${list}. لم يُنقل شيء.`,
          409, 'INSUFFICIENT_PLACE_STOCK', { lines: short.map((line) => ({ productId: line.productId, available: available(line.productId) })) },
        );
      }
      // Rewriting the branch rows holds them against a concurrent sale, and sends
      // the products to the phones again.
      await tx.productBranchStock.updateMany({ where: { branchId, productId: { in: ids } }, data: { quantity: { increment: 0 } } });
      const quantities = lines.map((line) => line.quantity);
      if (from) {
        await tx.$executeRaw`UPDATE "warehouse_stock" AS s SET "quantity" = s."quantity" - v.quantity
          FROM unnest(${ids}::uuid[], ${quantities}::int[]) AS v(product_id, quantity)
          WHERE s."warehouseId" = ${from}::uuid AND s."productId" = v.product_id`;
      }
      if (to) {
        await tx.$executeRaw`INSERT INTO "warehouse_stock" ("id", "warehouseId", "branchId", "productId", "quantity")
          SELECT v.id, ${to}::uuid, ${branchId}::uuid, v.product_id, v.quantity
          FROM unnest(${lines.map(() => randomUUID())}::uuid[], ${ids}::uuid[], ${quantities}::int[]) AS v(id, product_id, quantity)
          ON CONFLICT ("warehouseId", "productId") DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity"`;
      }
      const rows = lines.map((line, index) => ({
        id: randomUUID(), idempotencyKey: keys[index], fingerprint, branchId, productId: line.productId, quantity: line.quantity,
        fromWarehouseId: from, toWarehouseId: to, createdById: user.userId,
      }));
      await tx.warehouseMove.createMany({ data: rows });
      return result(rows);
    }, { isRetryable: (error) => sameRequestRace(error) || isRetryableTransactionError(error) });
  }

  /** What every place holds of each listed product, for one branch, in one read. No cost. */
  static async places(input: PlacesInput, user: User, scope: BranchScope) {
    const branchId = BranchStockService.writeBranch(scope);
    await StockReadService.policy(user, scope);
    const [products, totals, held] = await Promise.all([
      prisma.product.findMany({ where: { id: { in: input.productIds } }, select: {
        id: true, name: true, model: true, sku: true, imageUrl: true, image: { select: { mimeType: true, byteSize: true, updatedAt: true } },
      } }),
      prisma.productBranchStock.findMany({ where: { branchId, productId: { in: input.productIds } }, select: { productId: true, quantity: true } }),
      prisma.warehouseStock.findMany({ where: { branchId, productId: { in: input.productIds }, quantity: { gt: 0 } }, select: { warehouseId: true, productId: true, quantity: true } }),
    ]);
    const byProduct = new Map(totals.map((row) => [row.productId, row.quantity]));
    const stored = new Map<string, Array<{ id: string; quantity: number }>>();
    for (const row of held) stored.set(row.productId, [...stored.get(row.productId) ?? [], { id: row.warehouseId, quantity: row.quantity }]);
    return {
      items: products.map((row) => {
        const warehouses = stored.get(row.id) ?? [];
        const total = byProduct.get(row.id) ?? 0;
        return {
          productId: row.id, name: row.name, model: row.model, sku: row.sku,
          image: row.imageUrl ? { source: 'URL' as const, url: row.imageUrl }
            : row.image ? { source: 'UPLOAD' as const, mimeType: row.image.mimeType, byteSize: row.image.byteSize, updatedAt: row.image.updatedAt.toISOString() } : null,
          total, shopFloor: total - warehouses.reduce((sum, place) => sum + place.quantity, 0), warehouses,
        };
      }),
    };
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
