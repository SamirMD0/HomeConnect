import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRole } from '../../../middleware/role.middleware';
import { validate } from '../../../middleware/validate.middleware';
import { CollectionsService } from './collections.service';
import { createFollowUpSchema } from './collections.validator';

export const collectionsRoutes = Router();
const customerParams = z.object({ id: z.string().uuid() });
function handle(action: (req: Request) => Promise<unknown>): RequestHandler {
  return async (req, res, next) => { try { res.json({ success: true, data: await action(req) }); } catch (error) { next(error); } };
}
collectionsRoutes.post('/follow-ups', requireRole(['ADMIN', 'ACCOUNTANT']), validate(createFollowUpSchema), handle(req => CollectionsService.log(req.body, req.user!.userId, req.branchScope!)));
collectionsRoutes.get('/customers/:id', validate(customerParams, 'params'), handle(req => CollectionsService.customer(String(req.params.id), req.branchScope!)));
collectionsRoutes.post('/follow-ups/:id/void', requireRole(['ADMIN']), validate(customerParams, 'params'), handle(req => CollectionsService.void(String(req.params.id), req.user!.userId, req.branchScope!)));
