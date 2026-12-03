import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { AuthorizationError } from '../../lib/errors';
import { validate } from '../../middleware/validate.middleware';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { BranchStockService } from './branch-stock.service';
import { StockReadService } from './stock-read.service';

const input = z.object({ productId: databaseUuidSchema(), quantity: z.number().int().min(1).max(100_000), reason: z.string().trim().min(1).max(1000), idempotencyKey: z.string().min(8).max(128) }).strict();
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
    const body = req.body as z.infer<typeof input>;
    const result = await runFinancialTransaction<unknown>((tx) => place
      ? BranchStockService.place(tx, { ...body, branchId, userId: req.user!.userId })
      : BranchStockService.writeOff(tx, { ...body, userId: req.user!.userId }));
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
};
unassignedStockRoutes.post('/place', validate(input), mutate(true));
unassignedStockRoutes.post('/write-off', validate(input), mutate(false));
