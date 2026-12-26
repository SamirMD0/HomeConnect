import { z } from 'zod';
import { databaseUuidSchema } from '../../../validators/database-uuid';

// Older imported products carry ids a strict UUID check refuses.
const id = databaseUuidSchema();
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const capacity = z.number().int().positive().max(2_147_483_647).nullable().optional();
const name = z.string().trim().min(1, 'A warehouse needs a name').max(120);
const paging = { page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().positive().max(100).default(25) };

export const createWarehouseSchema = z.object({ name, contact: text(120), phone: text(40), capacity, isActive: z.boolean().optional() }).strict();
export const updateWarehouseSchema = z.object({ name: name.optional(), contact: text(120), phone: text(40), capacity, isActive: z.boolean().optional() }).strict();
/** A null place is the shop floor. */
export const moveStockSchema = z.object({
  productId: id,
  quantity: z.number().int().positive().max(2_147_483_647),
  fromWarehouseId: id.nullable(),
  toWarehouseId: id.nullable(),
  idempotencyKey: z.string().trim().min(8).max(128),
}).strict();
export const warehouseProductsSchema = z.object({ search: z.string().trim().max(200).optional(), ...paging }).strict();
export const moveHistorySchema = z.object({ productId: id.optional(), warehouseId: id.optional(), ...paging }).strict();

export type CreateWarehouseInput = z.input<typeof createWarehouseSchema>;
export type UpdateWarehouseInput = z.input<typeof updateWarehouseSchema>;
export type MoveStockInput = z.infer<typeof moveStockSchema>;
export type WarehouseProductsInput = Partial<z.infer<typeof warehouseProductsSchema>>;
export type MoveHistoryInput = Partial<z.infer<typeof moveHistorySchema>>;
