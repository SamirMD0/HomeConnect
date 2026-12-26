import type { Prisma } from '@prisma/client';
import { AppError, NotFoundError } from '../../../lib/errors';

/**
 * A branch total stays the authority. Only warehouse quantities are stored; the
 * shop floor is whatever is left of the total.
 */
type Db = Prisma.TransactionClient;
export interface WarehouseQuantity { id: string; name: string; quantity: number }

export async function warehouseQuantities(db: Db, productId: string, branchId: string): Promise<WarehouseQuantity[]> {
  const rows = await db.warehouseStock.findMany({
    where: { productId, branchId, quantity: { gt: 0 } },
    select: { quantity: true, warehouse: { select: { id: true, name: true } } },
    orderBy: { warehouse: { name: 'asc' } },
  });
  return rows.map((row) => ({ id: row.warehouse.id, name: row.warehouse.name, quantity: row.quantity }));
}

export const shopFloorOf = (total: number, warehouses: WarehouseQuantity[]) => total - warehouses.reduce((sum, row) => sum + row.quantity, 0);

export function describePlaces(total: number, warehouses: WarehouseQuantity[]) {
  const floor = shopFloorOf(total, warehouses);
  return {
    en: [`Shop floor: ${floor}`, ...warehouses.map((row) => `${row.name}: ${row.quantity}`)].join(', '),
    ar: [`أرض المحل: ${floor}`, ...warehouses.map((row) => `${row.name}: ${row.quantity}`)].join('، '),
  };
}

/** A warehouse the caller may use in this branch now. Another branch's warehouse is simply not found. */
export async function assertWarehouse(db: Db, warehouseId: string, branchId: string | null) {
  const warehouse = await db.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true, name: true, branchId: true, isActive: true } });
  if (!warehouse || warehouse.branchId !== branchId) throw new NotFoundError('Warehouse not found in this branch / المستودع غير موجود في هذا الفرع');
  if (!warehouse.isActive) throw new AppError(`${warehouse.name} is not active. / المستودع ${warehouse.name} غير مفعّل.`, 409, 'WAREHOUSE_INACTIVE');
  return warehouse;
}

/** A place chosen earlier. A warehouse switched off since then takes nothing back: null is the shop floor. */
export async function activePlace(db: Db, warehouseId: string | null) {
  if (!warehouseId) return null;
  return (await db.warehouse.findUnique({ where: { id: warehouseId }, select: { isActive: true } }))?.isActive === false ? null : warehouseId;
}

/** A whole-branch count below what its warehouses hold: the shop floor would be under zero. */
export function countBelowWarehouses(counted: number, total: number, warehouses: WarehouseQuantity[]) {
  const places = describePlaces(total, warehouses);
  const stored = warehouses.reduce((sum, row) => sum + row.quantity, 0);
  return new AppError(
    `The warehouses of this branch hold ${stored}, so the whole branch cannot be ${counted}. ${places.en}. Count the warehouse itself first, then the whole branch. / `
      + `مستودعات هذا الفرع فيها ${stored}، فلا يمكن أن يكون الفرع كله ${counted}. ${places.ar}. اجرد المستودع نفسه أولًا ثم الفرع كله.`,
    409,
    'INSUFFICIENT_PLACE_STOCK',
  );
}

export function placeShortage(name: string | null, have: number, total: number, warehouses: WarehouseQuantity[]) {
  const places = describePlaces(total, warehouses);
  return new AppError(
    `Only ${have} ${name === null ? 'on the shop floor' : `in ${name}`}. ${places.en}. Choose a place that holds enough, or move stock out of a warehouse first. / `
      + `المتوفر ${name === null ? 'على أرض المحل' : `في ${name}`} ${have} فقط. ${places.ar}. اختر مكانًا فيه ما يكفي أو انقل البضاعة من المستودع أولًا.`,
    409,
    'INSUFFICIENT_PLACE_STOCK',
  );
}
