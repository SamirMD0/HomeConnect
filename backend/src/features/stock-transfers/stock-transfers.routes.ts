import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { validate } from '../../middleware/validate.middleware';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { parseBusinessDate } from '../financial/domain/business-date';
import { StockReadService } from '../inventory/stock-read.service';
import { StockTransfersService, TRANSFER_STATUSES } from './stock-transfers.service';
import { AUTO_NOTE, noteSchema } from '../../lib/automatic-notes';

const uuid = databaseUuidSchema();
const quantity = z.number().int().min(0).max(100_000);
const create = z.object({ fromBranchId: uuid, toBranchId: uuid, idempotencyKey: z.string().min(8).max(128), notes: z.string().trim().max(2000).optional().nullable(), items: z.array(z.object({ productId: uuid, quantity: quantity.min(1) }).strict()).min(1).max(100) }).strict();
const receive = z.object({ items: z.array(z.object({ lineId: uuid, receivedQuantity: quantity, shortQuantity: quantity, warehouseId: uuid.optional().nullable() }).strict()).min(1).max(100), shortReason: z.string().trim().max(1000).optional().nullable() }).strict();
/** Older screens send no body at all. */
/** A place names its line, or (from a phone that queued create and send together) the line's product. */
const place = z.union([z.object({ lineId: uuid, warehouseId: uuid }).strict(), z.object({ productId: uuid, warehouseId: uuid }).strict()]);
const send = z.object({ places: z.array(place).max(100).optional() }).strict().prefault({});
export const transferCancelSchema = z.object({ reason: noteSchema(AUTO_NOTE.transferCancelled) }).strict().prefault({});
const params = z.object({ transferId: uuid });
const pagination = z.object({ page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });
const businessDate = z.string().refine((value) => { try { parseBusinessDate(value); return true; } catch { return false; } }, 'Use a real date as YYYY-MM-DD');
const listQuery = pagination.extend({ status: z.enum(TRANSFER_STATUSES).optional(), dateFrom: businessDate.optional(), dateTo: businessDate.optional() });
const action = (work: (req: Request<{ transferId: string }>) => Promise<unknown>, status = 200) => async (req: Request<{ transferId: string }>, res: Response, next: NextFunction) => {
  try { res.status(status).json({ success: true, data: await work(req) }); } catch (error) { next(error); }
};
export const stockTransfersRoutes = Router();
stockTransfersRoutes.get('/branches', async (req, res, next) => {
  try {
    const policy = await StockReadService.policy(req.user!, req.branchScope!);
    res.json({ success: true, data: { destinations: await prisma.branch.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }), sources: policy.branches.filter((branch) => branch.isActive) } });
  } catch (error) { next(error); }
});
stockTransfersRoutes.get('/', validate(listQuery, 'query'), async (req, res, next) => {
  try {
    const { page, pageSize, ...filters } = req.query as unknown as z.infer<typeof listQuery>;
    const result = await StockTransfersService.list(req.user!, req.branchScope!, page, pageSize, filters);
    res.json({ success: true, data: result.items, meta: { pagination: { page: result.page, pageSize: result.pageSize, totalItems: result.total, totalPages: Math.ceil(result.total / result.pageSize) } } });
  } catch (error) { next(error); }
});
stockTransfersRoutes.post('/', validate(create), action((req) => StockTransfersService.create(req.body, req.user!, req.branchScope!), 201));
stockTransfersRoutes.get('/:transferId', validate(params, 'params'), action((req) => StockTransfersService.get(req.params.transferId, req.user!, req.branchScope!)));
stockTransfersRoutes.post('/:transferId/send', validate(params, 'params'), validate(send), action((req) => StockTransfersService.send(req.params.transferId, req.user!, req.branchScope!, req.body)));
stockTransfersRoutes.post('/:transferId/receive', validate(params, 'params'), validate(receive), action((req) => StockTransfersService.receive(req.params.transferId, req.body, req.user!, req.branchScope!)));
stockTransfersRoutes.post('/:transferId/cancel', validate(params, 'params'), validate(transferCancelSchema), action((req) => StockTransfersService.cancel(req.params.transferId, req.body, req.user!, req.branchScope!)));
