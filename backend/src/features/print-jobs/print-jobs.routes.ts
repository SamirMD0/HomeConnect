import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.middleware';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { PrintJobsService } from './print-jobs.service';

const uuid = databaseUuidSchema();
const create = z.object({
  kind: z.enum(['PRICING_CARD', 'LABEL']), productIds: z.array(uuid).min(1).max(100), copies: z.number().int().min(1).max(20).default(1),
  templateId: uuid.nullable().optional(), note: z.string().trim().max(500).nullable().optional(),
  idempotencyKey: z.string().min(8).max(128),
}).strict();
const params = z.object({ jobId: uuid });
const dismiss = z.object({ reason: z.string().trim().max(500).nullable().optional() }).strict();
const listQuery = z.object({
  status: z.enum(['WAITING', 'PRINTED', 'DISMISSED', 'ALL']).default('WAITING'),
  page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
}).strict();
const handle = (work: (req: Request<{ jobId: string }>, res: Response) => Promise<unknown>) => async (req: Request<{ jobId: string }>, res: Response, next: NextFunction) => {
  try { await work(req, res); } catch (error) { next(error); }
};

export const printJobsRoutes = Router();
// The phone's request (the sync worker calls this with the action id as the repeat key).
printJobsRoutes.post('/', validate(create), handle(async (req, res) => {
  const { job, replayed } = await PrintJobsService.create(req.body, req.user!, req.branchScope!);
  res.status(replayed ? 200 : 201).json({ success: true, data: job });
}));
// The desktop's "Phone print requests" inbox.
printJobsRoutes.get('/summary', handle(async (req, res) => { res.json({ success: true, data: await PrintJobsService.summary(req.branchScope!) }); }));
printJobsRoutes.get('/', validate(listQuery, 'query'), handle(async (req, res) => {
  const result = await PrintJobsService.list(req.branchScope!, req.query as unknown as z.infer<typeof listQuery>);
  res.json({ success: true, data: result.items, meta: { pagination: { page: result.page, pageSize: result.pageSize, totalItems: result.total, totalPages: Math.ceil(result.total / result.pageSize) } } });
}));
printJobsRoutes.get('/:jobId', validate(params, 'params'), handle(async (req, res) => {
  res.json({ success: true, data: await PrintJobsService.get(req.params.jobId, req.branchScope!) });
}));
printJobsRoutes.post('/:jobId/printed', validate(params, 'params'), handle(async (req, res) => {
  res.json({ success: true, data: await PrintJobsService.markPrinted(req.params.jobId, req.user!, req.branchScope!) });
}));
printJobsRoutes.post('/:jobId/dismiss', validate(params, 'params'), validate(dismiss), handle(async (req, res) => {
  res.json({ success: true, data: await PrintJobsService.dismiss(req.params.jobId, req.body, req.user!, req.branchScope!) });
}));
