import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { AppError, AuthorizationError } from '../../lib/errors';
import { validate } from '../../middleware/validate.middleware';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { BranchStockService } from './branch-stock.service';
import { StockReadService } from './stock-read.service';
import { AUTO_NOTE, noteSchema } from '../../lib/automatic-notes';

export const unassignedStockSchema = z.object({ productId: databaseUuidSchema(), quantity: z.number().int().min(1).max(100_000), reason: noteSchema(AUTO_NOTE.unassignedStock), idempotencyKey: z.string().min(8).max(128) }).strict();
export const unassignedStockRoutes = Router();
unassignedStockRoutes.get('/', async (req, res, next) => {
  try {
    const policy = await StockReadService.policy(req.user!, req.branchScope!);
    if (!policy.admin) throw new AuthorizationError('Only administrators can place unassigned stock');
    const products = await prisma.product.findMany({ where: { unassignedQuantity: { gt: 0 } }, select: { id: true, sku: true, name: true, model: true, trackStock: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    const views = await StockReadService.getMany(products.map((product) => product.id), req.user!, req.branchScope!);
    res.json({ success: true, data: products.map((product) => ({ ...product, stock: views.get(product.id)! })) });
  } catch (error) { next(error); }
});
const mutate = (place: boolean) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const branchId = BranchStockService.writeBranch(req.branchScope);
    const body = req.body as z.infer<typeof unassignedStockSchema>;
    const result = await runFinancialTransaction<unknown>((tx) => place
      ? BranchStockService.place(tx, { ...body, branchId, userId: req.user!.userId })
      : BranchStockService.writeOff(tx, { ...body, userId: req.user!.userId }));
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
};
unassignedStockRoutes.post('/place', validate(unassignedStockSchema.extend({ warehouseId: databaseUuidSchema().optional() })), mutate(true));
const placement = z.object({
  idempotencyKey: z.string().min(8).max(80),
  warehouseId: databaseUuidSchema().optional(),
  items: z.array(z.object({ productId: databaseUuidSchema(), quantity: z.number().int().positive() }).strict()).min(1),
}).strict();
unassignedStockRoutes.post('/place-all', validate(placement), async (req, res, next) => {
  try {
    const branchId = BranchStockService.writeBranch(req.branchScope);
    const { userId } = req.user!;
    const { idempotencyKey, items, warehouseId } = req.body as z.infer<typeof placement>;
    const policy = await StockReadService.policy(req.user!, req.branchScope!);
    if (!policy.admin) throw new AuthorizationError('Only administrators can place unassigned stock');
    const result = await runFinancialTransaction(async (tx) => {
      const selected = new Map(items.map(item => [item.productId, item.quantity]));
      const products = await tx.product.findMany({ where: { id: { in: [...selected.keys()] } }, select: { id: true, unassignedQuantity: true, trackStock: true }, orderBy: { id: 'asc' } });
      if (products.length !== items.length || products.some(p => selected.get(p.id) !== p.unassignedQuantity)) {
        throw new AppError('Unassigned quantities changed. Review the products again.', 409, 'PLACEMENT_CHANGED');
      }
      for (const product of products) {
        if (!product.trackStock) await tx.product.update({ where: { id: product.id }, data: { trackStock: true } });
        await BranchStockService.place(tx, { productId: product.id, branchId, warehouseId, quantity: product.unassignedQuantity, userId, reason: 'Selected old stock placed in this branch', idempotencyKey: `${idempotencyKey}:${product.id}` });
      }
      return { products: products.length, units: products.reduce((total, product) => total + product.unassignedQuantity, 0) };
    }, { timeoutMs: 120_000 });
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
});
unassignedStockRoutes.post('/write-off', validate(unassignedStockSchema), mutate(false));
