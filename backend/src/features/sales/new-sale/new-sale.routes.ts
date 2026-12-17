import { Router, type NextFunction, type Request, type Response } from 'express';
import { validate } from '../../../middleware/validate.middleware';
import { NewSaleService } from './new-sale.service';
import { newSaleBoxesQuerySchema, newSaleSchema, newSaleStockQuerySchema, type NewSaleInput } from './new-sale.validator';
import type { z } from 'zod';

const contextFrom = (req: Request) => ({
  branchScope: req.branchScope,
  requestId: typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : null,
  ipAddress: req.ip ?? null,
});

/** M10 New sale, mounted under /sales-orders/new-sale. */
export const newSaleRoutes = Router();

newSaleRoutes.post('/', validate(newSaleSchema), async (req: Request<unknown, unknown, NewSaleInput>, res: Response, next: NextFunction) => {
  try { res.status(201).json({ success: true, data: await NewSaleService.checkout(req.body, req.user!, contextFrom(req as Request), req.branchScope!) }); } catch (error) { next(error); }
});
newSaleRoutes.get('/boxes', validate(newSaleBoxesQuerySchema, 'query'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = req.query as unknown as z.infer<typeof newSaleBoxesQuerySchema>;
    res.json({ success: true, data: await NewSaleService.boxes(req.user!.userId, req.branchScope!, query.currency, query.method) });
  } catch (error) { next(error); }
});
newSaleRoutes.get('/rate', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orderDate = typeof req.query.orderDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.orderDate) ? req.query.orderDate : undefined;
    res.json({ success: true, data: await NewSaleService.rate(orderDate) });
  } catch (error) { next(error); }
});
newSaleRoutes.get('/stock', validate(newSaleStockQuerySchema, 'query'), async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await NewSaleService.stock((req.query as unknown as { productIds: string[] }).productIds) }); } catch (error) { next(error); }
});
