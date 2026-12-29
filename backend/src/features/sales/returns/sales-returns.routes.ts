import { SalesReturnRefundMethod, SalesReturnRequestStatus, SalesReturnReviewStatus } from '@prisma/client';
import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { ignoredAccountPassword } from '../../../validators/ignored-account-password';
import { validate } from '../../../middleware/validate.middleware';
import { databaseUuidSchema } from '../../../validators/database-uuid';
import { userTextSchema } from '../../../validators/user-text';
import { documentBranch } from '../../documents/document-branch';
import { requireSalesAdmin } from '../authorization/sales-policy';
import { SalesReturnRequestsService } from './sales-return-requests.service';
import { returnsWaitingForAdmin } from './sales-return-counts';
import { SalesReturnReversalsService } from './sales-return-reversals.service';
import { SalesReturnsService } from './sales-returns.service';
import { DamagedReturnRecoveryService } from './damaged-return-recovery.service';
import { AUTO_NOTE, noteSchema, optionalNote } from '../../../lib/automatic-notes';

const paramsSchema = z.object({ salesReturnId: databaseUuidSchema() });
const itemParamsSchema = paramsSchema.extend({itemId: databaseUuidSchema()});
const requestParamsSchema = z.object({ requestId: databaseUuidSchema() });
const typedReason = userTextSchema({ field: 'Reason', max: 1000 });
const accountPassword = ignoredAccountPassword;
const requestListSchema = z.object({ status: z.nativeEnum(SalesReturnRequestStatus).optional() });
export const returnApproveSchema = z.object({
  treasuryBoxId: databaseUuidSchema().optional(),
  accountPassword,
  reason: optionalNote(typedReason),
  overrideReturnWindow: z.boolean().optional(),
  windowOverrideReason: optionalNote(typedReason),
  refundMethod: z.nativeEnum(SalesReturnRefundMethod).optional(),
}).strict();
const reviewListSchema = z.object({ status: z.nativeEnum(SalesReturnReviewStatus).optional() });
export const returnReverseSchema = z.object({
  accountPassword,
  reason: noteSchema(AUTO_NOTE.returnReversed, typedReason),
  cashRefundRecovered: z.boolean().optional(),
  cashRefundNote: optionalNote(userTextSchema({ field: 'Cash note', max: 1000 })),
}).strict();
export const returnRejectSchema = z.object({ accountPassword, reason: noteSchema(AUTO_NOTE.returnRejected, typedReason) }).strict();
export const damagedRecoverSchema = z.object({ reason: noteSchema(AUTO_NOTE.damagedRecovered, typedReason), warehouseId: databaseUuidSchema().optional().nullable() }).strict();

type Params = z.infer<typeof paramsSchema>;
type RequestParams = z.infer<typeof requestParamsSchema>;

const context = (req: { headers: Request['headers']; ip?: string }) => ({
  requestId: typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : null,
  ipAddress: req.ip ?? null,
});

export const salesReturnsRoutes = Router();

salesReturnsRoutes.get('/requests', validate(requestListSchema, 'query'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { status } = req.query as z.infer<typeof requestListSchema>;
    res.json({ success: true, data: await SalesReturnRequestsService.list(status, req.user!, req.branchScope!) });
  } catch (error) { next(error); }
});
salesReturnsRoutes.post('/requests/:requestId/approve', requireSalesAdmin, validate(requestParamsSchema, 'params'), validate(returnApproveSchema), async (
  req: Request<RequestParams, unknown, z.infer<typeof returnApproveSchema>>, res: Response, next: NextFunction
) => {
  try {
    res.json({ success: true, data: await SalesReturnRequestsService.approve(req.params.requestId, req.body, req.user!, context(req), req.branchScope!) });
  } catch (error) { next(error); }
});
salesReturnsRoutes.post('/requests/:requestId/reject', requireSalesAdmin, validate(requestParamsSchema, 'params'), validate(returnRejectSchema), async (
  req: Request<RequestParams, unknown, z.infer<typeof returnRejectSchema>>, res: Response, next: NextFunction
) => {
  try {
    res.json({ success: true, data: await SalesReturnRequestsService.reject(req.params.requestId, req.body, req.user!, context(req), req.branchScope!) });
  } catch (error) { next(error); }
});

salesReturnsRoutes.get('/counts', requireSalesAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: await returnsWaitingForAdmin(req.branchScope!) });
  } catch (error) { next(error); }
});
salesReturnsRoutes.get('/review', requireSalesAdmin, validate(reviewListSchema, 'query'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { status } = req.query as z.infer<typeof reviewListSchema>;
    res.json({ success: true, data: await SalesReturnReversalsService.reviewList(status, req.branchScope!) });
  } catch (error) { next(error); }
});
salesReturnsRoutes.post('/:salesReturnId/review', requireSalesAdmin, validate(paramsSchema, 'params'), async (
  req: Request<Params>, res: Response, next: NextFunction
) => {
  try {
    res.json({ success: true, data: await SalesReturnReversalsService.markReviewed(req.params.salesReturnId, req.user!, req.branchScope!) });
  } catch (error) { next(error); }
});
salesReturnsRoutes.post('/:salesReturnId/reverse', requireSalesAdmin, validate(paramsSchema, 'params'), validate(returnReverseSchema), async (
  req: Request<Params, unknown, z.infer<typeof returnReverseSchema>>, res: Response, next: NextFunction
) => {
  try {
    res.status(201).json({ success: true, data: await SalesReturnReversalsService.reverse(req.params.salesReturnId, req.body, req.user!, context(req), req.branchScope!) });
  } catch (error) { next(error); }
});

salesReturnsRoutes.get('/:salesReturnId', validate(paramsSchema, 'params'), async (
  req: Request<Params>, res: Response, next: NextFunction
) => {
  try {
    res.json({ success: true, data: { ...await SalesReturnsService.get(req.params.salesReturnId), ...await documentBranch('salesReturn', req.params.salesReturnId) } });
  } catch (error) {
    next(error);
  }
});

salesReturnsRoutes.post('/:salesReturnId/items/:itemId/return-to-stock', requireSalesAdmin,
  validate(itemParamsSchema, 'params'), validate(damagedRecoverSchema), async (req: Request<z.infer<typeof itemParamsSchema>>, res: Response, next: NextFunction) => {
    try {
      res.status(201).json({success: true, data: await DamagedReturnRecoveryService.recover(req.params.salesReturnId,
        req.params.itemId, req.body.reason, req.user!, context(req), req.branchScope!, req.body.warehouseId)});
    } catch (error) { next(error); }
  });
