import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { validate } from '../../../middleware/validate.middleware';
import { databaseUuidSchema } from '../../../validators/database-uuid';
import { StockExceptionsService } from './stock-exceptions.service';
import { CLOSE_REASONS, NOT_SELLABLE_OPEN, NOT_SELLABLE_STATUSES } from './stock-exception-rules';
import { AUTO_NOTE, noteOr, optionalNote } from '../../../lib/automatic-notes';

const uuid = databaseUuidSchema();
const text = (max: number) => z.string().trim().max(max);
export const reportStockExceptionSchema = z.object({
  productId: uuid,
  warehouseId: uuid.optional().nullable(),
  kind: z.enum(['MISSING', 'NOT_SELLABLE']),
  quantity: z.number().int().min(1).max(100_000),
  reason: optionalNote(text(1000)),
  notes: text(2000).optional().nullable(),
  status: z.enum(NOT_SELLABLE_OPEN).optional(),
  idempotencyKey: z.string().min(8).max(128).optional().nullable(),
}).strict().transform((report) => ({ ...report, reason: noteOr(report.reason, report.kind === 'MISSING' ? AUTO_NOTE.reportedMissing : AUTO_NOTE.reportedNotSellable) }));
export const stockExceptionStatusSchema = z.object({ status: z.enum(NOT_SELLABLE_STATUSES), note: text(2000).optional().nullable() }).strict();
export const closeMissingSchema = z.object({ reason: z.enum(CLOSE_REASONS), note: text(2000).optional().nullable(), salesOrderId: uuid.optional().nullable() }).strict();
const listSchema = z.object({
  kind: z.enum(['MISSING', 'NOT_SELLABLE']).optional(),
  status: z.string().trim().max(40).optional(),
  branchId: uuid.optional(),
  productId: uuid.optional(),
  olderThanDays: z.coerce.number().int().min(1).max(3650).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const params = z.object({ exceptionId: uuid });
const productParams = z.object({ productId: uuid });

const context = (req: Request) => ({ ipAddress: req.ip ?? null, requestId: (req as Request & { requestId?: string }).requestId });
const action = (work: (req: Request<any>) => Promise<unknown>, status = 200) => async (req: Request<any>, res: Response, next: NextFunction) => {
  try { res.status(status).json({ success: true, data: await work(req) }); } catch (error) { next(error); }
};

/** Mounted at /inventory/stock-exceptions (behind the inventory branch scope). */
export const stockExceptionsRoutes = Router();
stockExceptionsRoutes.get('/', validate(listSchema, 'query'), async (req, res, next) => {
  try {
    const query = req.query as unknown as z.infer<typeof listSchema>;
    const result = await StockExceptionsService.list(query, req.user!, req.branchScope!);
    res.json({ success: true, data: result.items, meta: { pagination: { page: result.page, pageSize: result.pageSize, totalItems: result.total, totalPages: Math.ceil(result.total / result.pageSize) } } });
  } catch (error) { next(error); }
});
stockExceptionsRoutes.get('/summary', action((req) => StockExceptionsService.summary(req.user!, req.branchScope!)));
stockExceptionsRoutes.get('/products/:productId', validate(productParams, 'params'), action((req) => StockExceptionsService.heldForProduct(req.params.productId, req.user!, req.branchScope!)));
stockExceptionsRoutes.post('/', validate(reportStockExceptionSchema), action((req) => StockExceptionsService.report(req.body, req.user!, req.branchScope, context(req)), 201));
stockExceptionsRoutes.get('/:exceptionId/sale-candidates', validate(params, 'params'), action((req) => StockExceptionsService.saleCandidates(req.params.exceptionId, req.user!, req.branchScope!)));
stockExceptionsRoutes.get('/:exceptionId', validate(params, 'params'), action((req) => StockExceptionsService.get(req.params.exceptionId, req.user!, req.branchScope!)));
stockExceptionsRoutes.post('/:exceptionId/status', validate(params, 'params'), validate(stockExceptionStatusSchema), action((req) => StockExceptionsService.changeStatus(req.params.exceptionId, req.body, req.user!, req.branchScope, context(req))));
stockExceptionsRoutes.post('/:exceptionId/close', validate(params, 'params'), validate(closeMissingSchema), action((req) => StockExceptionsService.closeMissing(req.params.exceptionId, req.body, req.user!, req.branchScope, context(req))));
